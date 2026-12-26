// ===========================================
// Template Service & Backend Routes
// ===========================================

import { Elysia, t } from 'elysia';
import { eq, and, desc, inArray, isNull, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { env } from '../../config/env';
import { db } from '../../config/database';
import { messageTemplates, organizations, contacts, conversations, messages, phoneNumbers, broadcastCampaigns } from '../../db/schema';
import { authPlugin } from '../../middleware/auth';
import { rbacPlugin } from '../../middleware/rbac';
import { MetaApiService } from '../../services/meta-api.service';
import type { TemplateCategory, TemplateStatus } from '../../db/schema/message-templates';
import { getActivePhone } from '../../services/phone-number.service';
import { orgMetaToken, platformPhoneNumberId, platformWabaId } from '../../services/meta-credentials';
import {
  MEDIA_HEADER_FORMATS,
  TemplateError,
  assertEditableHere,
  buildMetaComponents,
  isLocalDraft,
  mapMetaStatus,
} from '../../services/template-builder';
import { downloadMetaSample, readUploadedSample, uploadSampleToMeta } from '../../services/template-media';

/** Thrown when a template cannot be deleted because an active broadcast still uses it. */
export class TemplateInUseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateInUseError';
  }
}

export class TemplateService {
  static async list(orgId: string) {
    return await db
      .select()
      .from(messageTemplates)
      .where(eq(messageTemplates.organizationId, orgId))
      .orderBy(desc(messageTemplates.createdAt));
  }

  static async syncFromMeta(orgId: string) {
    const [org] = await db
      .select({
        wabaId: organizations.wabaId,
        accessToken: organizations.accessToken,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const activeToken = org?.accessToken && !org.accessToken.startsWith('EAAGm0PX4ZCBO')
      ? org.accessToken
      : orgMetaToken(null);

    let activeWabaId = org?.wabaId && org.wabaId.length > 8
      ? org.wabaId
      : platformWabaId();

    // Fallback: Resolve WABA ID from Phone Number ID if token is available
    if (activeToken && !activeWabaId && platformPhoneNumberId()) {
      try {
        const resolvedWaba = await MetaApiService.fetchWabaIdFromPhoneNumberId(platformPhoneNumberId(), activeToken);
        if (resolvedWaba) {
          activeWabaId = resolvedWaba;
          if (orgId) {
            await db
              .update(organizations)
              .set({ wabaId: resolvedWaba })
              .where(eq(organizations.id, orgId));
          }
        }
      } catch (_) {}
    }

    if (!activeWabaId || !activeToken) {
      return { success: false, error: 'WABA ID atau Access Token belum terpasang di Pengaturan / .env' };
    }

    try {
      const apiVersion = env.META_API_VERSION || 'v20.0';
      const base = `https://graph.facebook.com/${apiVersion}/${activeWabaId}/message_templates?limit=100`;
      // Read every page: templates missing from this list are removed locally below
      const data: any = { data: [] };
      let after = '';
      for (let page = 0; ; page++) {
        if (page >= 100) throw new Error('Daftar template di Meta terlalu panjang untuk disinkronkan.');
        const res = await fetch(after ? `${base}&after=${encodeURIComponent(after)}` : base, {
          headers: { Authorization: `Bearer ${activeToken}` },
          signal: AbortSignal.timeout(30_000),
        });
        const part: any = await res.json();
        if (part?.error) {
          data.error = part.error;
          break;
        }
        if (!Array.isArray(part?.data)) throw new Error('Jawaban Meta tidak lengkap. Coba sinkronkan lagi.');
        data.data.push(...part.data);
        after = part.paging?.next ? part.paging?.cursors?.after || '' : '';
        if (!after) break;
      }

      if (data?.error) {
        console.error('Meta Template Sync Error:', data.error);
        return {
          success: false,
          error: `Meta API Error: ${data.error.message} (${data.error.type || 'Error'})`,
        };
      }

      if (data?.data && Array.isArray(data.data)) {
        const activeMetaNames = new Set(data.data.map((t: any) => t.name));

        // 1. Upsert templates from Meta
        for (const metaTpl of data.data) {
          const existing = await db
            .select()
            .from(messageTemplates)
            .where(
              and(
                eq(messageTemplates.organizationId, orgId),
                eq(messageTemplates.name, metaTpl.name)
              )
            )
            .limit(1);

          if (existing.length > 0) {
            await db
              .update(messageTemplates)
              .set({
                metaTemplateId: metaTpl.id,
                category: (metaTpl.category as TemplateCategory) || existing[0].category,
                language: metaTpl.language || existing[0].language,
                status: mapMetaStatus(metaTpl.status),
                components: metaTpl.components || existing[0].components,
              })
              .where(eq(messageTemplates.id, existing[0].id));
          } else {
            await db.insert(messageTemplates).values({
              id: nanoid(),
              organizationId: orgId,
              name: metaTpl.name,
              category: (metaTpl.category as TemplateCategory) || 'UTILITY',
              language: metaTpl.language || 'id',
              status: mapMetaStatus(metaTpl.status),
              components: metaTpl.components || [],
              metaTemplateId: metaTpl.id,
            });
          }
        }

        // 2. Prune / Delete local templates that were removed on Meta
        const currentLocal = await db
          .select({
            id: messageTemplates.id,
            name: messageTemplates.name,
            metaTemplateId: messageTemplates.metaTemplateId,
            status: messageTemplates.status,
          })
          .from(messageTemplates)
          .where(eq(messageTemplates.organizationId, orgId));

        for (const localTpl of currentLocal) {
          if (!activeMetaNames.has(localTpl.name)) {
            // Never reached Meta: keep it as a draft, but it must not look approved
            if (isLocalDraft(localTpl.metaTemplateId)) {
              if (localTpl.status !== 'PENDING') {
                await db.update(messageTemplates).set({ status: 'PENDING' }).where(eq(messageTemplates.id, localTpl.id));
              }
              continue;
            }
            console.log(`🗑️ Menghapus template lokal "${localTpl.name}" karena sudah dihapus di Meta.`);
            try {
              await db
                .update(broadcastCampaigns)
                .set({ templateName: localTpl.name })
                .where(and(eq(broadcastCampaigns.templateId, localTpl.id), isNull(broadcastCampaigns.templateName)));
              await db
                .delete(messageTemplates)
                .where(
                  and(
                    eq(messageTemplates.id, localTpl.id),
                    eq(messageTemplates.organizationId, orgId)
                  )
                );
            } catch (err: any) {
              console.warn(`⚠️ Template lokal "${localTpl.name}" tidak bisa dihapus:`, err?.message || err);
            }
          }
        }
      }
      return { success: true, count: data?.data?.length || 0 };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /** Credentials to manage templates at Meta; throws when the organization has none. */
  private static async metaAccess(orgId: string): Promise<{ token: string; wabaId: string }> {
    const [org] = await db
      .select({ wabaId: organizations.wabaId, accessToken: organizations.accessToken })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const token = orgMetaToken(org?.accessToken);
    let wabaId = org?.wabaId && org.wabaId.length > 8 ? org.wabaId : platformWabaId();
    if (token && !wabaId && platformPhoneNumberId()) {
      wabaId = (await MetaApiService.fetchWabaIdFromPhoneNumberId(platformPhoneNumberId(), token).catch(() => null)) || '';
    }
    if (!token || !wabaId) {
      throw new TemplateError('WhatsApp Business belum terhubung. Hubungkan dulu di Pengaturan, lalu ajukan template lagi.');
    }
    return { token, wabaId };
  }

  /** Call Meta; any failure is thrown so a template is never stored as if Meta had accepted it. */
  private static async metaCall(path: string, token: string, body?: Record<string, unknown>): Promise<any> {
    let res: Response;
    let data: any;
    try {
      res = await fetch(`https://graph.facebook.com/${env.META_API_VERSION}/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
      data = await res.json();
    } catch (err: any) {
      console.warn('Meta template request failed:', err?.message || err);
      throw new TemplateError('Meta tidak merespons. Klik "Sinkronkan dari Meta" untuk melihat status terakhir sebelum mencoba lagi.');
    }
    if (!res.ok || data?.error) {
      const e = data?.error || {};
      console.warn('Meta template error:', e);
      const detail = [e.error_user_title, e.error_user_msg].filter(Boolean).join(': ') || e.message || `HTTP ${res.status}`;
      throw new TemplateError(`Ditolak Meta: ${detail}`);
    }
    return data;
  }

  /** The template as Meta stores it now (OTP text, sample files and status are filled in by Meta). */
  private static async fetchLive(metaId: string, token: string) {
    return await TemplateService.metaCall(`${metaId}?fields=status,category,language,components`, token);
  }

  /** Upload the sample file of a media header. Without a new file, reuse the one already at Meta. */
  private static async withHeaderHandle(components: any[], token: string, live?: any[]) {
    return await Promise.all(
      components.map(async (c) => {
        if (c.type !== 'HEADER' || !MEDIA_HEADER_FORMATS.includes(c.format)) return c;
        const current = live?.find((l: any) => l.type === 'HEADER' && l.format === c.format)?.example?.header_handle?.[0];
        if (!c.mediaUrl && !current) throw new TemplateError('Pilih file contoh untuk header terlebih dahulu.');
        const file = c.mediaUrl ? await readUploadedSample(c.mediaUrl, c.format) : await downloadMetaSample(current, c.format);
        return { type: 'HEADER', format: c.format, example: { header_handle: [await uploadSampleToMeta(file, token)] } };
      })
    );
  }

  /** Send a new template to Meta and return the columns to store. */
  private static async submitNew(
    orgId: string,
    tpl: { name: string; category: TemplateCategory; language: string; components: any[] }
  ) {
    const built = buildMetaComponents(tpl.category, tpl.components);
    const { token, wabaId } = await TemplateService.metaAccess(orgId);
    const components = await TemplateService.withHeaderHandle(built, token);
    const created = await TemplateService.metaCall(`${wabaId}/message_templates`, token, { ...tpl, components });
    if (!created?.id) throw new TemplateError('Meta tidak mengembalikan ID template. Klik "Sinkronkan dari Meta" untuk memeriksa.');
    const live = await TemplateService.fetchLive(created.id, token).catch(() => null);
    return {
      metaTemplateId: String(created.id),
      status: mapMetaStatus(live?.status || created.status),
      // Meta may move a template to another category
      category: ((live?.category || created.category || tpl.category) as TemplateCategory),
      language: tpl.language,
      components: (live?.components || components) as Record<string, unknown>[],
    };
  }

  static async create(orgId: string, body: {
    name: string;
    category: TemplateCategory;
    language?: string;
    components: Record<string, unknown>[];
  }) {
    // Meta requires template names to be lowercase alphanumeric + underscores only
    const name = body.name.toLowerCase().trim().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_');

    const [duplicate] = await db
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(and(eq(messageTemplates.organizationId, orgId), eq(messageTemplates.name, name)))
      .limit(1);
    if (duplicate) throw new TemplateError(`Nama "${name}" sudah dipakai. Ubah template itu atau pakai nama lain.`);

    const stored = await TemplateService.submitNew(orgId, {
      name,
      category: body.category,
      language: body.language || 'id',
      components: body.components,
    });
    const id = nanoid();
    await db.insert(messageTemplates).values({ id, organizationId: orgId, name, ...stored });
    return { id, name, status: stored.status, metaTemplateId: stored.metaTemplateId };
  }

  static async update(orgId: string, id: string, body: {
    category?: TemplateCategory;
    language?: string;
    components: Record<string, unknown>[];
  }) {
    const where = and(eq(messageTemplates.id, id), eq(messageTemplates.organizationId, orgId));
    const [existing] = await db.select().from(messageTemplates).where(where).limit(1);
    if (!existing) throw new TemplateError('Template tidak ditemukan');

    // Draft that never reached Meta → submit it as a new template
    if (isLocalDraft(existing.metaTemplateId)) {
      const stored = await TemplateService.submitNew(orgId, {
        name: existing.name,
        category: body.category || existing.category,
        language: body.language || existing.language,
        components: body.components,
      });
      await db.update(messageTemplates).set(stored).where(where);
      return { id, success: true, status: stored.status };
    }

    if (body.language && body.language !== existing.language) {
      throw new TemplateError('Bahasa template tidak bisa diubah. Buat template baru untuk bahasa lain.');
    }
    const [activeCampaign] = await db
      .select({ name: broadcastCampaigns.name })
      .from(broadcastCampaigns)
      .where(and(eq(broadcastCampaigns.templateId, id), inArray(broadcastCampaigns.status, ['SCHEDULED', 'PROCESSING'])))
      .limit(1);
    if (activeCampaign) {
      throw new TemplateError(`Template sedang dipakai broadcast "${activeCampaign.name}". Tunggu sampai selesai, lalu ubah lagi.`);
    }

    const { token } = await TemplateService.metaAccess(orgId);
    const metaId = existing.metaTemplateId as string;
    const live = await TemplateService.fetchLive(metaId, token);
    const liveStatus = mapMetaStatus(live.status);
    const liveCategory = (live.category || existing.category) as TemplateCategory;
    const category = body.category || liveCategory;
    if (liveStatus === 'PENDING') {
      throw new TemplateError('Template masih ditinjau Meta. Template bisa diubah setelah disetujui atau ditolak.');
    }
    if (category !== liveCategory && liveStatus === 'APPROVED') {
      throw new TemplateError('Kategori template yang sudah disetujui tidak bisa diubah. Buat template baru.');
    }
    assertEditableHere(liveCategory, live.components);

    const components = await TemplateService.withHeaderHandle(
      buildMetaComponents(category, body.components),
      token,
      live.components
    );
    await TemplateService.metaCall(metaId, token, {
      components,
      ...(category !== liveCategory ? { category } : {}),
    });

    const saved = await TemplateService.fetchLive(metaId, token).catch(() => null);
    const status = saved ? mapMetaStatus(saved.status) : 'PENDING';
    await db
      .update(messageTemplates)
      .set({
        category: (saved?.category as TemplateCategory) || category,
        components: saved?.components || components,
        status,
      })
      .where(where);

    return { id, success: true, status };
  }

  static async seedSamples(orgId: string) {
    const samples: Array<{
      name: string;
      category: TemplateCategory;
      language: string;
      components: Record<string, unknown>[];
    }> = [
      {
        name: 'konfirmasi_pesanan_v1',
        category: 'UTILITY',
        language: 'id',
        components: [
          { type: 'HEADER', format: 'TEXT', text: 'Konfirmasi Pesanan' },
          {
            type: 'BODY',
            text: 'Halo {{1}}, terima kasih telah berbelanja. Pesanan Anda #{{2}} telah kami konfirmasi dengan total Rp {{3}}. Paket akan segera diproses pengirimannya.',
          },
          { type: 'FOOTER', text: 'Layanan WhatsApp Resmi' },
        ],
      },
      {
        name: 'pengingat_jadwal_v1',
        category: 'UTILITY',
        language: 'id',
        components: [
          { type: 'HEADER', format: 'TEXT', text: 'Pengingat Janji Temu' },
          {
            type: 'BODY',
            text: 'Halo Bapak/Ibu {{1}}, kami mengingatkan jadwal janji temu Anda pada hari {{2}} pukul {{3}} WIB di {{4}}. Mohon konfirmasi jika ada perubahan jadwal.',
          },
          { type: 'FOOTER', text: 'Customer Service' },
        ],
      },
      {
        name: 'notifikasi_tagihan_v1',
        category: 'UTILITY',
        language: 'id',
        components: [
          { type: 'HEADER', format: 'TEXT', text: 'Pemberitahuan Tagihan' },
          {
            type: 'BODY',
            text: 'Yth. {{1}}, tagihan layanan Anda untuk periode {{2}} sebesar Rp {{3}} telah terbit dan jatuh tempo pada {{4}}. Segera lakukan pembayaran untuk menjaga kelancaran layanan.',
          },
          { type: 'FOOTER', text: 'Divisi Billing & Keuangan' },
        ],
      },
      {
        name: 'promo_spesial_member_v1',
        category: 'MARKETING',
        language: 'id',
        components: [
          { type: 'HEADER', format: 'TEXT', text: '🎉 Promo Spesial Eksklusif!' },
          {
            type: 'BODY',
            text: 'Hai {{1}}! Dapatkan penawaran istimewa diskon {{2}}% untuk semua produk pilihan kami dengan kode promo {{3}}. Promo berlaku s/d {{4}}. Klaim sekarang!',
          },
          { type: 'FOOTER', text: 'Syarat & Ketentuan berlaku' },
        ],
      },
      {
        name: 'verifikasi_otp_v1',
        category: 'AUTHENTICATION',
        language: 'id',
        components: [
          {
            type: 'BODY',
            text: 'Kode verifikasi (OTP) keamanan Anda adalah: {{1}}. Jangan bagikan kode ini kepada siapa pun termasuk pihak kami demi keamanan akun Anda. Berlaku {{2}} menit.',
          },
          { type: 'FOOTER', text: 'Keamanan Akun' },
        ],
      },
    ];

    let createdCount = 0;
    for (const sample of samples) {
      const [existing] = await db
        .select()
        .from(messageTemplates)
        .where(
          and(
            eq(messageTemplates.organizationId, orgId),
            eq(messageTemplates.name, sample.name)
          )
        )
        .limit(1);

      if (!existing) {
        await db.insert(messageTemplates).values({
          id: nanoid(),
          organizationId: orgId,
          name: sample.name,
          category: sample.category,
          language: sample.language,
          status: 'PENDING', // draft until it is submitted to Meta
          components: sample.components,
          metaTemplateId: `meta_sample_${nanoid(6)}`,
        });
        createdCount++;
      }
    }

    return { success: true, count: createdCount };
  }

  static async delete(orgId: string, id: string) {
    const [existing] = await db
      .select()
      .from(messageTemplates)
      .where(
        and(
          eq(messageTemplates.id, id),
          eq(messageTemplates.organizationId, orgId)
        )
      )
      .limit(1);

    if (existing) {
      // A running / scheduled broadcast still needs this template → refuse (before touching Meta)
      const [activeCampaign] = await db
        .select({ name: broadcastCampaigns.name, status: broadcastCampaigns.status })
        .from(broadcastCampaigns)
        .where(
          and(
            eq(broadcastCampaigns.templateId, id),
            inArray(broadcastCampaigns.status, ['SCHEDULED', 'PROCESSING'])
          )
        )
        .limit(1);
      if (activeCampaign) {
        throw new TemplateInUseError(
          `Template "${existing.name}" sedang dipakai broadcast "${activeCampaign.name}" yang masih ${activeCampaign.status === 'SCHEDULED' ? 'terjadwal' : 'berjalan'}. Tunggu sampai selesai, lalu hapus lagi.`
        );
      }

      // Keep the template name on past campaigns (history stays readable after deletion)
      await db
        .update(broadcastCampaigns)
        .set({ templateName: existing.name })
        .where(and(eq(broadcastCampaigns.templateId, id), isNull(broadcastCampaigns.templateName)));

      const [org] = await db
        .select({
          wabaId: organizations.wabaId,
          accessToken: organizations.accessToken,
        })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);

      const activeToken = org?.accessToken && !org.accessToken.startsWith('EAAGm0PX4ZCBO')
        ? org.accessToken
        : orgMetaToken(null);

      let activeWabaId = org?.wabaId && org.wabaId.length > 8
        ? org.wabaId
        : platformWabaId();

      // Fallback: Resolve WABA ID from Phone Number ID if token is available
      if (activeToken && !activeWabaId && platformPhoneNumberId()) {
        try {
          const resolvedWaba = await MetaApiService.fetchWabaIdFromPhoneNumberId(platformPhoneNumberId(), activeToken);
          if (resolvedWaba) {
            activeWabaId = resolvedWaba;
          }
        } catch (_) {}
      }

      // A draft is not at Meta; deleting by name there could remove someone else's template
      if (activeWabaId && activeToken && !isLocalDraft(existing.metaTemplateId)) {
        let metaRes: any;
        try {
          const apiVersion = env.META_API_VERSION || 'v20.0';
          let deleteUrl = `https://graph.facebook.com/${apiVersion}/${activeWabaId}/message_templates?name=${encodeURIComponent(existing.name)}`;
          if (existing.metaTemplateId && /^\d+$/.test(existing.metaTemplateId)) {
            deleteUrl += `&hsm_id=${existing.metaTemplateId}`;
          }

          console.log(`🌐 Mengirim DELETE template ke Meta: ${deleteUrl}`);
          const res = await fetch(deleteUrl, {
            method: 'DELETE',
            headers: {
              'Authorization': `Bearer ${activeToken}`,
            },
          });
          metaRes = await res.json();
          console.log(`📡 Respon hapus template Meta:`, metaRes);
        } catch (err: any) {
          console.warn('⚠️ Gagal menghapus template di Meta:', err.message);
          throw new TemplateError('Meta tidak merespons, template belum dihapus. Coba lagi beberapa saat.');
        }
        const metaError = metaRes?.error;
        const reason = metaError ? metaError.error_user_msg || metaError.message || 'Meta menolak permintaan' : '';
        if (metaError && !/not found|does ?n[o']t exist|wasn't found/i.test(`${metaError.message} ${reason}`)) {
          throw new TemplateError(`Template belum dihapus, ditolak Meta: ${reason}`);
        }
      }

      await db
        .delete(messageTemplates)
        .where(
          and(
            eq(messageTemplates.id, id),
            eq(messageTemplates.organizationId, orgId)
          )
        );
    }
    return { success: true };
  }
}

export const templateRoutes = new Elysia({ prefix: '/templates' })
  .use(authPlugin)
  .use(rbacPlugin)

  // ─── GET /templates ────────────────────────
  .get('/', async ({ user, set }) => {
    if (!user) {
      set.status = 401;
      return { success: false, error: 'Unauthorized' };
    }
    const items = await TemplateService.list(user.orgId);
    return { success: true, items };
  })

  // ─── POST /templates/sync (Sync Live Meta Templates) ──
  .post('/sync', async ({ user, set }) => {
    if (!user) {
      set.status = 401;
      return { success: false, error: 'Unauthorized' };
    }
    const result = await TemplateService.syncFromMeta(user.orgId);
    if (!result.success) {
      return { success: false, error: result.error };
    }
    const items = await TemplateService.list(user.orgId);
    return {
      success: true,
      message: `Berhasil menyinkronkan ${result.count} template dari Meta Graph API!`,
      count: result.count,
      items,
    };
  })

  // ─── POST /templates/samples (Seed Standard Samples) ──
  .post('/samples', async ({ user, set }) => {
    if (!user) {
      set.status = 401;
      return { success: false, error: 'Unauthorized' };
    }

    if (user.role === 'AGENT') {
      set.status = 403;
      return { success: false, error: 'Akses ditolak' };
    }

    const result = await TemplateService.seedSamples(user.orgId);
    const items = await TemplateService.list(user.orgId);
    return {
      success: true,
      message: `Berhasil menambahkan ${result.count} contoh template sebagai draf. Buka template lalu ajukan ke Meta sebelum dipakai.`,
      count: result.count,
      items,
    };
  })

  // ─── POST /templates (Admin & Supervisor Only) ─
  .post(
    '/',
    async ({ user, body, set }) => {
      if (!user) {
        set.status = 401;
        return { success: false, error: 'Unauthorized' };
      }

      if (user.role === 'AGENT') {
        set.status = 403;
        return { success: false, error: 'Agen tidak memiliki hak untuk membuat template' };
      }

      try {
        const item = await TemplateService.create(user.orgId, body as any);
        return { success: true, item };
      } catch (err: any) {
        if (err instanceof TemplateError) {
          set.status = 400;
          return { success: false, error: err.message };
        }
        console.error('❌ Gagal menyimpan template:', err?.message || err);
        set.status = 500;
        return { success: false, error: 'Template gagal disimpan di server. Klik "Sinkronkan dari Meta" untuk memeriksa.' };
      }
    },
    {
      body: t.Object({
        name: t.String({ minLength: 2 }),
        category: t.Union([
          t.Literal('MARKETING'),
          t.Literal('UTILITY'),
          t.Literal('AUTHENTICATION'),
        ]),
        language: t.Optional(t.String()),
        components: t.Array(t.Any()),
      }),
    }
  )

  // ─── PUT /templates/:id (Admin & Supervisor Only) ─
  .put(
    '/:id',
    async ({ user, params, body, set }) => {
      if (!user) {
        set.status = 401;
        return { success: false, error: 'Unauthorized' };
      }

      if (user.role === 'AGENT') {
        set.status = 403;
        return { success: false, error: 'Agen tidak memiliki hak untuk mengubah template' };
      }

      try {
        const item = await TemplateService.update(user.orgId, params.id, body as any);
        return { success: true, item };
      } catch (err: any) {
        if (err instanceof TemplateError) {
          set.status = 400;
          return { success: false, error: err.message };
        }
        console.error('❌ Gagal menyimpan template:', err?.message || err);
        set.status = 500;
        return { success: false, error: 'Template gagal disimpan di server. Klik "Sinkronkan dari Meta" untuk memeriksa.' };
      }
    },
    {
      body: t.Object({
        category: t.Optional(
          t.Union([
            t.Literal('MARKETING'),
            t.Literal('UTILITY'),
            t.Literal('AUTHENTICATION'),
          ])
        ),
        language: t.Optional(t.String()),
        components: t.Array(t.Any()),
      }),
    }
  )

  // ─── POST /templates/send-individual (Send Template to 1 Specific Number) ──
  .post(
    '/send-individual',
    async ({ user, body, set }) => {
      if (!user) {
        set.status = 401;
        return { success: false, error: 'Unauthorized' };
      }

      try {
        let targetNumber = (body.recipientWaId || '').replace(/[^0-9]/g, '');
        if (targetNumber.startsWith('08')) {
          targetNumber = '62' + targetNumber.slice(1);
        } else if (targetNumber.startsWith('8')) {
          targetNumber = '62' + targetNumber;
        }

        if (!targetNumber || targetNumber.length < 9) {
          set.status = 400;
          return { success: false, error: 'Nomor WhatsApp tujuan tidak valid' };
        }

        // ── Template + parameters are validated BEFORE anything is created or sent ──
        const [tmpl] = await db
          .select()
          .from(messageTemplates)
          .where(and(eq(messageTemplates.organizationId, user.orgId), eq(messageTemplates.name, body.templateName)))
          .limit(1);
        if (!tmpl) {
          set.status = 404;
          return { success: false, error: `Template "${body.templateName}" tidak ditemukan. Sinkronkan template dari Meta terlebih dahulu.` };
        }
        if (tmpl.status !== 'APPROVED') {
          set.status = 400;
          return { success: false, error: `Template "${tmpl.name}" berstatus ${tmpl.status}. Hanya template APPROVED yang bisa dikirim.` };
        }

        const rawComponents: any[] = Array.isArray(tmpl.components) ? (tmpl.components as any[]) : [];
        const sanitizedComponents: any[] = [];
        const missing: string[] = [];
        const clientComp = (type: string) => body.components?.find((c: any) => (c.type || '').toLowerCase() === type);
        const filled = (v: unknown) => typeof v === 'string' && v.trim().length > 0;

        // Header
        const headerComp = rawComponents.find((c: any) => (c.type || '').toUpperCase() === 'HEADER');
        if (headerComp) {
          const headerFormat = (headerComp.format || '').toUpperCase();
          const clientHeader = clientComp('header');
          if (headerFormat === 'TEXT') {
            const vars = new Set<string>((headerComp.text || '').match(/\{\{\d+\}\}/g) || []);
            if (vars.size > 0) {
              const params = (clientHeader?.parameters || []).slice(0, vars.size);
              if (params.length < vars.size || !params.every((x: any) => filled(x?.text))) missing.push('variabel header');
              else sanitizedComponents.push({ type: 'header', parameters: params.map((x: any) => ({ type: 'text', text: String(x.text).trim() })) });
            }
          } else if (['IMAGE', 'DOCUMENT', 'VIDEO'].includes(headerFormat)) {
            const param = clientHeader?.parameters?.[0];
            const link = param?.[headerFormat.toLowerCase()]?.link;
            if (!filled(link)) missing.push(`URL ${headerFormat.toLowerCase()} untuk header`);
            else sanitizedComponents.push(clientHeader);
          }
        }

        // Body — one non-empty value per distinct {{n}}
        const bodyComp = rawComponents.find((c: any) => (c.type || '').toUpperCase() === 'BODY');
        // Used below to render the sent template text for the Inbox
        const footerComp: any = rawComponents.find((c: any) => (c.type || '').toUpperCase() === 'FOOTER');
        if (bodyComp) {
          const varCount = new Set<string>((bodyComp.text || '').match(/\{\{\d+\}\}/g) || []).size;
          if (varCount > 0) {
            const params = (clientComp('body')?.parameters || []).slice(0, varCount);
            const emptyIdx = Array.from({ length: varCount }, (_, i) => i).filter((i) => !filled(params[i]?.text));
            if (emptyIdx.length) missing.push(`variabel isi ${emptyIdx.map((i) => `{{${i + 1}}}`).join(', ')}`);
            else sanitizedComponents.push({ type: 'body', parameters: params.map((x: any) => ({ type: 'text', text: String(x.text).trim() })) });
          }
        }

        // Buttons — dynamic URL suffix / coupon code come from the sender (or the template's own example code)
        const btnComp = rawComponents.find((c: any) => (c.type || '').toUpperCase() === 'BUTTONS');
        if (btnComp && Array.isArray(btnComp.buttons)) {
          btnComp.buttons.forEach((btn: any, btnIndex: number) => {
            const btnType = (btn.type || '').toUpperCase();
            const client = body.components?.find(
              (c: any) => (c.type || '').toLowerCase() === 'button' && String(c.index) === String(btnIndex)
            );
            const clientValue = client?.parameters?.[0]?.text ?? client?.parameters?.[0]?.coupon_code;
            if (btnType === 'URL' && (btn.url || '').includes('{{')) {
              if (!filled(clientValue)) missing.push(`isian tombol "${btn.text || 'URL'}"`);
              else sanitizedComponents.push({ type: 'button', sub_type: 'url', index: String(btnIndex), parameters: [{ type: 'text', text: String(clientValue).trim() }] });
            } else if (btnType === 'COPY_CODE') {
              const code = filled(clientValue) ? String(clientValue).trim() : Array.isArray(btn.example) ? btn.example[0] : btn.example;
              if (!filled(code)) missing.push(`kode kupon tombol "${btn.text || 'Salin kode'}"`);
              else sanitizedComponents.push({ type: 'button', sub_type: 'copy_code', index: String(btnIndex), parameters: [{ type: 'coupon_code', coupon_code: String(code) }] });
            }
          });
        }

        if (missing.length) {
          set.status = 400;
          return { success: false, error: `Lengkapi dulu: ${missing.join('; ')}.` };
        }

        const phone = await getActivePhone(user.orgId);
        if (!phone?.id) {
          set.status = 400;
          return { success: false, error: 'Nomor WhatsApp organisasi belum terhubung.' };
        }

        // 1. Resolve Contact
        const [existingContact] = await db
          .select()
          .from(contacts)
          .where(
            and(
              eq(contacts.organizationId, user.orgId),
              eq(contacts.waId, targetNumber)
            )
          )
          .limit(1);

        let contactId = existingContact?.id;
        if (!contactId) {
          contactId = nanoid();
          await db.insert(contacts).values({
            id: contactId,
            organizationId: user.orgId,
            name: body.contactName || `Kontak +${targetNumber}`,
            waId: targetNumber,
          });
        }

        // 2. Resolve Active Credentials
        const activePhoneNumberId = phone.phoneNumberId || platformPhoneNumberId();

        const [org] = await db
          .select({ accessToken: organizations.accessToken })
          .from(organizations)
          .where(eq(organizations.id, user.orgId))
          .limit(1);

        const activeAccessToken = orgMetaToken(org?.accessToken);

        // 3. Resolve Conversation
        const [existingConv] = await db
          .select()
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, user.orgId),
              eq(conversations.contactId, contactId)
            )
          )
          // The running session first, else the latest one (reopened below) — never an arbitrary old ticket
          .orderBy(sql`${conversations.status} = 'RESOLVED'`, desc(conversations.createdAt))
          .limit(1);

        let conversationId = existingConv?.id;
        if (!conversationId) {
          conversationId = nanoid();
          await db.insert(conversations).values({
            id: conversationId,
            organizationId: user.orgId,
            phoneNumberId: phone.id,
            contactId,
            status: 'OPEN',
            lastMessagePreview: `Template: ${body.templateName}`,
            lastMessageAt: new Date(),
          });
        }

        // 5. Dispatch Template via Meta Cloud API
        const metaRes = await MetaApiService.sendTemplateMessage(
          {
            phoneNumberId: activePhoneNumberId,
            recipientWaId: targetNumber,
            templateName: body.templateName,
            languageCode: tmpl.language || body.languageCode || 'id',
            components: sanitizedComponents.length > 0 ? sanitizedComponents : undefined,
          },
          activeAccessToken
        );

        const wamid = metaRes.messages?.[0]?.id || `wamid.${nanoid()}`;

        // 6. Reconstruct human-readable rendered template text for Inbox display
        let renderedText = '';
        if (headerComp?.text) {
          let hText = headerComp.text;
          const hMatches = hText.match(/\{\{\d+\}\}/g) || [];
          const clientHeader = sanitizedComponents.find((c: any) => c.type === 'header');
          hMatches.forEach((match: string, idx: number) => {
            const val = clientHeader?.parameters?.[idx]?.text || '';
            if (val) hText = hText.replace(match, val);
          });
          renderedText += `*${hText.trim()}*\n\n`;
        }

        if (bodyComp?.text) {
          let bText = bodyComp.text;
          const bMatches = bText.match(/\{\{\d+\}\}/g) || [];
          const clientBody = sanitizedComponents.find((c: any) => c.type === 'body');
          bMatches.forEach((match: string, idx: number) => {
            const val = clientBody?.parameters?.[idx]?.text || '';
            if (val) bText = bText.replace(match, val);
          });
          renderedText += bText.trim();
        }

        if (footerComp?.text) {
          renderedText += `\n\n_${footerComp.text.trim()}_`;
        }

        if (!renderedText.trim()) {
          renderedText = `[Template: ${body.templateName}]`;
        }

        // 7. Log Message in DB with full body text
        const messageId = nanoid();
        await db.insert(messages).values({
          id: messageId,
          conversationId,
          wamId: wamid,
          senderType: 'AGENT',
          senderId: user.id,
          direction: 'OUTBOUND',
          messageType: 'template',
          body: renderedText,
          status: 'SENT',
          isInternalNote: false,
          createdAt: new Date(),
        });

        // 8. Update Conversation Status & Preview
        await db
          .update(conversations)
          .set({
            lastMessagePreview: renderedText.slice(0, 150),
            lastMessageAt: new Date(),
            status: existingConv?.status === 'RESOLVED' || existingConv?.status === 'EXPIRED' ? 'OPEN' : (existingConv?.status || 'OPEN'),
          })
          .where(eq(conversations.id, conversationId));

        return {
          success: true,
          message: `Pesan template "${body.templateName}" berhasil dikirim ke +${targetNumber}!`,
          messageId,
          wamid,
        };
      } catch (err: any) {
        set.status = 400;
        return { success: false, error: err.message || 'Gagal mengirim pesan template' };
      }
    },
    {
      body: t.Object({
        recipientWaId: t.String({ minLength: 9 }),
        templateName: t.String({ minLength: 2 }),
        languageCode: t.Optional(t.String()),
        components: t.Optional(t.Array(t.Any())),
        contactName: t.Optional(t.String()),
      }),
    }
  )

  // ─── DELETE /templates/:id ─────────────────
  .delete('/:id', async ({ user, params, set }) => {
    if (!user) {
      set.status = 401;
      return { success: false, error: 'Unauthorized' };
    }

    if (user.role === 'AGENT') {
      set.status = 403;
      return { success: false, error: 'Akses ditolak' };
    }

    try {
      await TemplateService.delete(user.orgId, params.id);
      return { success: true };
    } catch (err: any) {
      if (err instanceof TemplateInUseError) {
        set.status = 409;
        return { success: false, error: err.message };
      }
      if (err instanceof TemplateError) {
        set.status = 400;
        return { success: false, error: err.message };
      }
      console.error('❌ Gagal menghapus template:', err?.message || err);
      set.status = 500;
      return { success: false, error: 'Template gagal dihapus. Coba lagi beberapa saat.' };
    }
  });
