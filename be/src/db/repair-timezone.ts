// ===========================================
// One-time repair: timestamps the database stamped in its local zone
// ===========================================
//
// Until the pool forced every session to UTC, MySQL filled DEFAULT CURRENT_TIMESTAMP in the server's
// own zone (e.g. WIB, +7) while the app wrote UTC. Rows stamped by the database therefore sit hours
// "in the future": internal notes jumped to the bottom of the chat, SLA durations went wrong.
//
// Runs at startup, before workers and the HTTP server, exactly once (marker in platform_settings).
// When the database server already runs on UTC the offset is 0 and nothing changes.
// Only rows with a clear signature are moved:
//   • internal notes — every code path relied on the default; a note is never written before the
//     customer's first message, so a note that would land before it was stamped by the app (seed)
//   • activity logs — no code path ever set the time itself
//   • conversations whose start is exactly one offset after their first message (created by the
//     default in the same instant the app stamped that message)

import { pool } from '../config/database';

const MARKER = 'timezone_repair_v1';

export async function repairLocalTimestamps(): Promise<void> {
  let conn: any;
  try {
    conn = await pool.getConnection();
    const [done]: any = await conn.query('SELECT 1 FROM platform_settings WHERE `key` = ? LIMIT 1', [MARKER]);
    if (done?.length) return;

    // Offset of the zone the server used for DEFAULT CURRENT_TIMESTAMP
    await conn.query('SET time_zone = @@global.time_zone');
    const [[row]]: any = await conn.query('SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) AS off');
    await conn.query("SET time_zone = '+00:00'");
    const off = Math.round(Number(row?.off || 0) / 60) * 60; // whole minutes

    const result = { offsetSeconds: off, notes: 0, logs: 0, conversations: 0, at: new Date().toISOString() };

    if (off !== 0) {
      await conn.beginTransaction();
      try {
        const [notes]: any = await conn.query(
          `UPDATE messages m
             LEFT JOIN (
               SELECT conversation_id, MIN(created_at) AS first_in
               FROM messages WHERE direction = 'INBOUND' GROUP BY conversation_id
             ) fi ON fi.conversation_id = m.conversation_id
           SET m.created_at = m.created_at - INTERVAL ? SECOND
           WHERE m.is_internal_note = 1
             AND (fi.first_in IS NULL OR m.created_at - INTERVAL ? SECOND >= fi.first_in - INTERVAL 60 SECOND)`,
          [off, off]
        );
        const [logs]: any = await conn.query(
          'UPDATE activity_logs SET created_at = created_at - INTERVAL ? SECOND',
          [off]
        );
        const [convs]: any = await conn.query(
          `UPDATE conversations c
             JOIN (
               SELECT conversation_id, MIN(created_at) AS first_msg
               FROM messages WHERE is_internal_note = 0 GROUP BY conversation_id
             ) f ON f.conversation_id = c.id
           SET c.created_at = c.created_at - INTERVAL ? SECOND
           WHERE ABS(TIMESTAMPDIFF(SECOND, f.first_msg, c.created_at) - ?) <= 300`,
          [off, off]
        );
        result.notes = notes?.affectedRows || 0;
        result.logs = logs?.affectedRows || 0;
        result.conversations = convs?.affectedRows || 0;

        await conn.query(
          'INSERT INTO platform_settings (`key`, `value`, `description`) VALUES (?, ?, ?)',
          [MARKER, JSON.stringify(result), 'Perbaikan sekali jalan: waktu yang dulu dicatat database dalam zona lokal']
        );
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      }
      console.log(
        `🕒 Perbaikan zona waktu (selisih ${off / 3600} jam): ${result.notes} catatan internal, ` +
          `${result.logs} log aktivitas, ${result.conversations} percakapan disesuaikan ke UTC.`
      );
    } else {
      await conn.query(
        'INSERT IGNORE INTO platform_settings (`key`, `value`, `description`) VALUES (?, ?, ?)',
        [MARKER, JSON.stringify(result), 'Perbaikan sekali jalan: server database sudah UTC, tidak ada yang diubah']
      );
    }
  } catch (err: any) {
    console.warn('⚠️  Perbaikan zona waktu dilewati:', err?.message || err);
  } finally {
    conn?.release();
  }
}
