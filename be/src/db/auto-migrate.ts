// ===========================================
// Database Schema Auto-Migrator & Sync Helper
import { messageSenderTypeEnum } from './schema/messages';
// ===========================================

import { db } from '../config/database';
import { sql } from 'drizzle-orm';

const rowsOf = (res: any): any[] => (Array.isArray(res) && Array.isArray(res[0]) ? res[0] : Array.isArray(res) ? res : []);

/**
 * broadcast_campaigns.template_id used to be NOT NULL with a RESTRICT foreign key, so a template
 * that had ever been broadcast could not be deleted ("Failed query: delete from message_templates").
 * Make it nullable + ON DELETE SET NULL and store a template_name snapshot for history.
 */
async function migrateCampaignTemplateLink() {
  const cols = rowsOf(
    await db.execute(sql`
      SELECT COLUMN_NAME, IS_NULLABLE FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'broadcast_campaigns'
        AND COLUMN_NAME IN ('template_id', 'template_name')
    `)
  );
  if (!cols.some((c) => c.COLUMN_NAME === 'template_id')) return; // table not created yet

  if (!cols.some((c) => c.COLUMN_NAME === 'template_name')) {
    await db.execute(sql`ALTER TABLE broadcast_campaigns ADD COLUMN template_name VARCHAR(255) NULL`);
    console.log('🧩 broadcast_campaigns.template_name ditambahkan.');
  }
  await db.execute(sql`
    UPDATE broadcast_campaigns bc JOIN message_templates mt ON mt.id = bc.template_id
    SET bc.template_name = mt.name
    WHERE bc.template_name IS NULL
  `);

  const fks = rowsOf(
    await db.execute(sql`
      SELECT CONSTRAINT_NAME, DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'broadcast_campaigns'
        AND REFERENCED_TABLE_NAME = 'message_templates'
    `)
  );
  const templateIdCol = cols.find((c) => c.COLUMN_NAME === 'template_id');
  const fk = fks[0];
  if (fk && fk.DELETE_RULE === 'SET NULL' && templateIdCol?.IS_NULLABLE === 'YES') return;

  const fkName = fk && /^[A-Za-z0-9_]+$/.test(fk.CONSTRAINT_NAME) ? fk.CONSTRAINT_NAME : 'broadcast_campaigns_template_id_message_templates_id_fk';
  if (fk) await db.execute(sql.raw(`ALTER TABLE broadcast_campaigns DROP FOREIGN KEY \`${fkName}\``));
  await db.execute(sql`ALTER TABLE broadcast_campaigns MODIFY template_id VARCHAR(36) NULL`);
  await db.execute(
    sql.raw(
      `ALTER TABLE broadcast_campaigns ADD CONSTRAINT \`${fkName}\` FOREIGN KEY (template_id) REFERENCES message_templates(id) ON DELETE SET NULL`
    )
  );
  console.log('🧩 broadcast_campaigns.template_id kini ON DELETE SET NULL (template bisa dihapus, riwayat broadcast tetap ada).');
}

/**
 * Make an existing foreign key use ON DELETE SET NULL (databases created before the schema said so).
 * Idempotent; the column is made nullable first.
 */
async function ensureFkSetNull(table: string, column: string, refTable: string, columnType: string) {
  const fks = rowsOf(
    await db.execute(sql`
      SELECT rc.CONSTRAINT_NAME AS name, rc.DELETE_RULE AS rule
      FROM information_schema.REFERENTIAL_CONSTRAINTS rc
      JOIN information_schema.KEY_COLUMN_USAGE k
        ON k.CONSTRAINT_NAME = rc.CONSTRAINT_NAME AND k.TABLE_SCHEMA = rc.CONSTRAINT_SCHEMA
      WHERE rc.CONSTRAINT_SCHEMA = DATABASE() AND k.TABLE_NAME = ${table} AND k.COLUMN_NAME = ${column}
        AND k.REFERENCED_TABLE_NAME = ${refTable}
    `)
  );
  const fk = fks[0];
  if (!fk || fk.rule === 'SET NULL' || !/^[A-Za-z0-9_]+$/.test(fk.name)) return;
  await db.execute(sql.raw(`ALTER TABLE \`${table}\` DROP FOREIGN KEY \`${fk.name}\``));
  await db.execute(sql.raw(`ALTER TABLE \`${table}\` MODIFY \`${column}\` ${columnType} NULL`));
  await db.execute(
    sql.raw(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${fk.name}\` FOREIGN KEY (\`${column}\`) REFERENCES \`${refTable}\`(id) ON DELETE SET NULL`)
  );
  console.log(`🧩 ${table}.${column} kini ON DELETE SET NULL.`);
}

export async function autoMigrateSchema(): Promise<void> {
  try {
    console.log('🔄 Checking & Auto-Syncing database schema migrations...');

    // 1. Ensure chatbot_config JSON column exists in organizations table
    await db.execute(sql`
      ALTER TABLE organizations 
      ADD COLUMN IF NOT EXISTS chatbot_config JSON NULL;
    `).catch(async () => {
      // Fallback for MySQL versions where IF NOT EXISTS syntax for ADD COLUMN is not enabled
      try {
        await db.execute(sql`ALTER TABLE organizations ADD COLUMN chatbot_config JSON NULL;`);
      } catch (_) {}
    });

    // 2. Hash any API key still stored in plaintext (security hardening, idempotent)
    try {
      const { migratePlaintextApiKeys } = await import('../middleware/api-key-auth');
      const migrated = await migratePlaintextApiKeys();
      if (migrated > 0) console.log(`🔐 ${migrated} API key lama dienkripsi (hash SHA-256).`);
    } catch (err: any) {
      console.warn('⚠️ API key hashing migration notice:', err?.message || err);
    }

    // 4. messages.campaign_id (broadcast delivery / read statistics)
    try {
      const cols = rowsOf(
        await db.execute(sql`
          SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'messages' AND COLUMN_NAME = 'campaign_id'
        `)
      );
      if (cols.length === 0) {
        await db.execute(sql`ALTER TABLE messages ADD COLUMN campaign_id VARCHAR(36) NULL, ADD INDEX idx_msg_campaign (campaign_id)`);
        console.log('🧩 messages.campaign_id ditambahkan (statistik broadcast).');
      }
    } catch (err: any) {
      console.warn('⚠️ messages.campaign_id migration notice:', err?.message || err);
    }

    // 5. A broadcast is sent by an in-process loop: one still PROCESSING at startup was cut off by a restart
    try {
      const res: any = await db.execute(sql`
        UPDATE broadcast_campaigns
        SET status = IF(sent_count > 0, 'COMPLETED', 'FAILED')
        WHERE status = 'PROCESSING'
      `);
      const affected = Number((Array.isArray(res) ? res[0] : res)?.affectedRows || 0);
      if (affected > 0) console.log(`🧹 ${affected} kampanye broadcast yang terputus oleh restart ditandai selesai.`);
    } catch (err: any) {
      console.warn('⚠️ Broadcast recovery notice:', err?.message || err);
    }

    // 8. broadcast_campaigns: audience tag, variables and last error (scheduled broadcasts)
    for (const [col, ddl] of [
      ['audience_tag', sql`ALTER TABLE broadcast_campaigns ADD COLUMN audience_tag VARCHAR(60) NULL`],
      ['variables', sql`ALTER TABLE broadcast_campaigns ADD COLUMN variables JSON NULL`],
      ['last_error', sql`ALTER TABLE broadcast_campaigns ADD COLUMN last_error VARCHAR(500) NULL`],
    ] as const) {
      try {
        const cols = rowsOf(
          await db.execute(sql`
            SELECT COLUMN_NAME FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'broadcast_campaigns' AND COLUMN_NAME = ${col}
          `)
        );
        if (cols.length === 0) {
          await db.execute(ddl);
          console.log(`🧩 broadcast_campaigns.${col} ditambahkan.`);
        }
      } catch (err: any) {
        console.warn(`⚠️ broadcast_campaigns.${col} migration notice:`, err?.message || err);
      }
    }
    // The status enum must contain SCHEDULED (older databases were created without it)
    try {
      const rows = rowsOf(
        await db.execute(sql`
          SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'broadcast_campaigns' AND COLUMN_NAME = 'status'
        `)
      );
      const type = String((rows[0] as any)?.t || (rows[0] as any)?.COLUMN_TYPE || '');
      if (type && !type.includes("'SCHEDULED'")) {
        await db.execute(sql`ALTER TABLE broadcast_campaigns MODIFY COLUMN status ENUM('DRAFT','SCHEDULED','PROCESSING','COMPLETED','FAILED') DEFAULT 'DRAFT'`);
        console.log('🧩 broadcast_campaigns.status kini mendukung SCHEDULED.');
      }
    } catch (err: any) {
      console.warn('⚠️ broadcast_campaigns.status migration notice:', err?.message || err);
    }

    // 7. organizations.quick_replies (team-wide quick replies; were only in each browser)
    try {
      const cols = rowsOf(
        await db.execute(sql`
          SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organizations' AND COLUMN_NAME = 'quick_replies'
        `)
      );
      if (cols.length === 0) {
        await db.execute(sql`ALTER TABLE organizations ADD COLUMN quick_replies JSON NULL`);
        console.log('🧩 organizations.quick_replies ditambahkan.');
      }
    } catch (err: any) {
      console.warn('⚠️ organizations.quick_replies migration notice:', err?.message || err);
    }

    // 8. phone_numbers.coexistence_onboarded_at (WhatsApp Business app Coexistence, 24h sync window)
    try {
      const cols = rowsOf(
        await db.execute(sql`
          SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'phone_numbers' AND COLUMN_NAME = 'coexistence_onboarded_at'
        `)
      );
      if (cols.length === 0) {
        await db.execute(sql`ALTER TABLE phone_numbers ADD COLUMN coexistence_onboarded_at DATETIME NULL`);
        console.log('🧩 phone_numbers.coexistence_onboarded_at ditambahkan.');
      }
    } catch (err: any) {
      console.warn('⚠️ phone_numbers.coexistence_onboarded_at migration notice:', err?.message || err);
    }

    // 9. Chat distribution settings + idle-rule bookkeeping
    for (const [table, column, ddl] of [
      ['organizations', 'assignment_config', sql`ALTER TABLE organizations ADD COLUMN assignment_config JSON NULL`],
      ['conversations', 'assigned_at', sql`ALTER TABLE conversations ADD COLUMN assigned_at DATETIME NULL`],
      ['conversations', 'idle_reassign_count', sql`ALTER TABLE conversations ADD COLUMN idle_reassign_count INT NOT NULL DEFAULT 0`],
    ] as const) {
      try {
        const cols = rowsOf(
          await db.execute(sql`
            SELECT COLUMN_NAME FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${table} AND COLUMN_NAME = ${column}
          `)
        );
        if (cols.length === 0) {
          await db.execute(ddl);
          console.log(`🧩 ${table}.${column} ditambahkan.`);
        }
      } catch (err: any) {
        console.warn(`⚠️ ${table}.${column} migration notice:`, err?.message || err);
      }
    }

    // 6. Deleting a user who created a broadcast failed (FK was NO ACTION in older databases)
    try {
      await ensureFkSetNull('broadcast_campaigns', 'created_by_id', 'users', 'VARCHAR(36)');
    } catch (err: any) {
      console.warn('⚠️ broadcast_campaigns.created_by_id migration notice:', err?.message || err);
    }

    // 3. broadcast_campaigns: keep campaign history when a template is deleted
    try {
      await migrateCampaignTemplateLink();
    } catch (err: any) {
      console.warn('⚠️ Broadcast template-link migration notice:', err?.message || err);
    }

    // 7. Device tokens for mobile push notifications (FCM)
    try {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS push_tokens (
          id VARCHAR(36) NOT NULL PRIMARY KEY,
          user_id VARCHAR(36) NOT NULL,
          organization_id VARCHAR(36) NOT NULL,
          token VARCHAR(512) NOT NULL,
          platform VARCHAR(16) NOT NULL DEFAULT 'android',
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_push_token (token),
          KEY idx_push_user (user_id),
          CONSTRAINT fk_push_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
    } catch (err: any) {
      console.warn('⚠️ push_tokens migration notice:', err?.message || err);
    }

    // 8b. messages.sender_type must accept every sender the code writes (ADMINISTRATOR was added
    //     later; an older table rejects admin replies with "Data truncated for column 'sender_type'")
    try {
      const [col] = rowsOf(
        await db.execute(sql`
          SELECT COLUMN_TYPE FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'messages' AND COLUMN_NAME = 'sender_type'
        `)
      );
      const current: string[] = String(col?.COLUMN_TYPE || '')
        .replace(/^enum\(|\)$/gi, '')
        .split(',')
        .map((v) => v.trim().replace(/^'|'$/g, ''))
        .filter(Boolean);
      const missing = messageSenderTypeEnum.filter((v) => !current.includes(v));
      if (current.length > 0 && missing.length > 0) {
        const all = [...current, ...missing].map((v) => `'${v.replace(/'/g, '')}'`).join(',');
        await db.execute(sql.raw(`ALTER TABLE messages MODIFY sender_type ENUM(${all}) NOT NULL`));
        console.log(`🧩 messages.sender_type ditambah: ${missing.join(', ')}`);
      }
    } catch (err: any) {
      console.warn('⚠️ sender_type migration notice:', err?.message || err);
    }

    // 8a. Quoted-reply link (WhatsApp swipe-to-reply)
    try {
      const col = rowsOf(
        await db.execute(sql`
          SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'messages' AND COLUMN_NAME = 'reply_to_wam_id'
        `)
      );
      if (col.length === 0) {
        await db.execute(sql`ALTER TABLE messages ADD COLUMN reply_to_wam_id VARCHAR(255) NULL AFTER wam_id`);
        console.log('🧩 messages.reply_to_wam_id ditambahkan.');
      }
    } catch (err: any) {
      console.warn('⚠️ reply_to_wam_id migration notice:', err?.message || err);
    }

    // 8. Old inbound "unsupported" messages: replace the raw error label with a plain explanation
    try {
      const OLD = '[Jenis pesan ini belum didukung WhatsApp Cloud API]';
      const NEW =
        '📱 Pelanggan mengirim jenis pesan yang tidak diteruskan WhatsApp ke CRM (mis. polling, pesan sekali lihat, atau pesan yang diedit) — lihat di HP atau minta pelanggan mengirim ulang sebagai teks';
      await db.execute(sql`UPDATE messages SET body = ${NEW} WHERE message_type = 'unsupported' AND body = ${OLD}`);
      await db.execute(sql`UPDATE conversations SET last_message_preview = ${NEW} WHERE last_message_preview = ${OLD}`);
    } catch (err: any) {
      console.warn('⚠️ unsupported-label migration notice:', err?.message || err);
    }

    console.log('✅ Database schema auto-migration check complete!');
  } catch (err: any) {
    console.warn('⚠️ Auto-migration check notice:', err?.message || err);
  }
}
