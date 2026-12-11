// ===========================================
// Chatbot Service — automatic replies for inbound WhatsApp messages
// ===========================================
//
// Flow for every inbound customer message (called from the webhook):
//   1. Skip when a human owns the conversation, it is resolved, the customer
//      already asked for a human (status PENDING), or a human replied recently —
//      from the CRM or from the WhatsApp Business app on the phone (Coexistence).
//   2. Respect the master switch and "only outside working hours".
//   3. bot-engine decides: keyword rule / greeting menu / AI / fixed message / silent.
//   4. Send through the organization's own WhatsApp channel and store the message.

import { nanoid } from 'nanoid';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../config/database';
import { messages, conversations, phoneNumbers, organizations } from '../db/schema';
import type { AiAgentConfig, ChatbotConfig, OperatingHoursConfig } from '../db/schema/organizations';
import { MetaApiService } from './meta-api.service';
import { AiAgentService } from './ai-agent.service';
import { decideBotReply, normalizeBotSettings, fillTemplate, DEFAULT_STATIC_MESSAGE } from './bot-engine';
import { getActivePhone, PHONE_STATUS_ARCHIVED } from './phone-number.service';
import { env } from '../config/env';
import { orgMetaToken } from './meta-credentials';

export type BotHandledBy = 'GREETING' | 'RULE' | 'AI' | 'STATIC' | 'HUMAN_HANDOFF' | 'NONE';

const parseJson = <T>(v: unknown): T | null => {
  if (!v) return null;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return v as T;
};

/**
 * After a person replies (agent in the CRM, or the owner in the WhatsApp Business app) the bot stays
 * quiet for this many hours — set per organization in Chatbot & AI. 0 = until the conversation is resolved.
 */
export const DEFAULT_HUMAN_QUIET_HOURS = 12;
export const HUMAN_QUIET_HOUR_OPTIONS = [0, 1, 3, 6, 12, 24, 48] as const;

export function humanQuietHours(cfg?: Pick<ChatbotConfig, 'humanQuietHours'> | null): number {
  const raw = cfg?.humanQuietHours as unknown;
  if (raw === null || raw === undefined || raw === '') return DEFAULT_HUMAN_QUIET_HOURS;
  const h = Number(raw);
  return (HUMAN_QUIET_HOUR_OPTIONS as readonly number[]).includes(h) ? h : DEFAULT_HUMAN_QUIET_HOURS;
}
const HUMAN_SENDERS = ['AGENT', 'SUPERVISOR', 'ADMINISTRATOR'] as const;

/** Don't repeat the same fixed auto-reply to one customer more often than this. */
const STATIC_REPEAT_WINDOW_MS = 6 * 60 * 60 * 1000;

export function buildAiSystemPrompt(orgName: string, customPrompt?: string) {
  const base = `Anda adalah asisten customer service WhatsApp resmi dari ${orgName}.
- Jawab dalam Bahasa Indonesia yang ramah, sopan, dan ringkas (maksimal 2-3 paragraf pendek).
- Gunakan format WhatsApp sederhana (*tebal*, daftar bernomor) bila membantu; jangan gunakan Markdown lain.
- Jangan mengarang harga, stok, status pesanan, atau kebijakan yang tidak ada di panduan perusahaan.
- Jika tidak tahu jawabannya, atau pelanggan meminta berbicara dengan manusia, sampaikan bahwa pesan akan diteruskan ke tim customer service.`;
  const custom = customPrompt?.trim();
  return custom ? `${base}\n\n[PANDUAN PERUSAHAAN]\n${custom}` : base;
}

export class ChatbotService {
  /**
   * Did a person reply to this contact recently? With a time window it looks across the contact's
   * conversations, because a reply from the phone may sit in an older (resolved) ticket while the
   * customer's answer opens a new one. quietHours 0 = any human reply in the current conversation.
   */
  static async humanRepliedRecently(
    orgId: string,
    contactId: string,
    opts: { convId: string; quietHours: number },
    now = Date.now()
  ): Promise<boolean> {
    const scope =
      opts.quietHours > 0
        ? gte(messages.createdAt, new Date(now - opts.quietHours * 60 * 60 * 1000))
        : eq(messages.conversationId, opts.convId);
    const [last] = await db
      .select({ id: messages.id })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(conversations.organizationId, orgId),
          eq(conversations.contactId, contactId),
          eq(messages.direction, 'OUTBOUND'),
          sql`COALESCE(${messages.isInternalNote}, 0) = 0`,
          inArray(messages.senderType, [...HUMAN_SENDERS]),
          scope
        )
      )
      .limit(1);
    return !!last;
  }

  /**
   * True when automatic replies are switched on and apply right now (24/7, or
   * "outside working hours" while outside them). New and unassigned chats then go
   * to the bot first instead of straight to an online agent, who would silence it.
   */
  static async isBotActive(orgId: string): Promise<boolean> {
    const [org] = await db
      .select({
        operatingHours: organizations.operatingHours,
        aiAgentConfig: organizations.aiAgentConfig,
        chatbotConfig: organizations.chatbotConfig,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) return false;
    const ai = parseJson<AiAgentConfig>(org.aiAgentConfig);
    const hours = parseJson<OperatingHoursConfig>(org.operatingHours);
    const settings = normalizeBotSettings(ai, parseJson<ChatbotConfig>(org.chatbotConfig));
    if (!settings.enabled) return false;
    if (ai?.triggerMode === 'OUT_OF_HOURS' && hours?.enabled && !AiAgentService.isOutOfOperatingHours(hours)) return false;
    return true;
  }

  /**
   * Why would the bot stay quiet on this chat right now? Mirrors the checks in the webhook and
   * processInbound, in the same order, so the inbox can tell admins the real reason.
   */
  static async explainBotStatus(orgId: string, convId: string): Promise<{ willReply: boolean; reason: string; hint?: string }> {
    const [org] = await db
      .select({
        operatingHours: organizations.operatingHours,
        aiAgentConfig: organizations.aiAgentConfig,
        chatbotConfig: organizations.chatbotConfig,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) return { willReply: false, reason: 'Organisasi tidak ditemukan.' };
    const ai = parseJson<AiAgentConfig>(org.aiAgentConfig);
    const chatbot = parseJson<ChatbotConfig>(org.chatbotConfig);
    const hours = parseJson<OperatingHoursConfig>(org.operatingHours);
    const settings = normalizeBotSettings(ai, chatbot);

    if (!settings.enabled) {
      return { willReply: false, reason: 'Balasan otomatis (AI) sedang nonaktif.', hint: 'Aktifkan asisten AI di halaman Pengaturan.' };
    }
    if (ai?.triggerMode === 'OUT_OF_HOURS' && hours?.enabled && !AiAgentService.isOutOfOperatingHours(hours)) {
      return {
        willReply: false,
        reason: 'AI diatur hanya membalas di luar jam kerja, dan sekarang masih jam kerja.',
        hint: 'Pilih "Selalu Aktif 24 Jam" di halaman Pengaturan bila AI harus selalu membalas.',
      };
    }

    const [conv] = await db
      .select({ assignedUserId: conversations.assignedUserId, status: conversations.status, contactId: conversations.contactId })
      .from(conversations)
      .where(and(eq(conversations.id, convId), eq(conversations.organizationId, orgId)))
      .limit(1);
    if (!conv) return { willReply: false, reason: 'Percakapan tidak ditemukan.' };
    if (conv.status === 'RESOLVED') {
      return { willReply: false, reason: 'Percakapan sudah selesai.', hint: 'Pesan baru dari pelanggan membuka sesi baru yang dijawab AI.' };
    }
    if (conv.assignedUserId) {
      return {
        willReply: false,
        reason: 'Chat ini sudah dipegang agen, jadi AI diam dan agen yang membalas.',
        hint: 'Lepas penugasan (kembalikan ke antrean) atau selesaikan chat agar AI menjawab lagi.',
      };
    }
    if (conv.status === 'PENDING') {
      return { willReply: false, reason: 'Pelanggan sudah meminta bicara dengan agen; AI menunggu agen mengambil chat.' };
    }
    const quiet = humanQuietHours(chatbot);
    if (await this.humanRepliedRecently(orgId, conv.contactId, { convId, quietHours: quiet })) {
      return {
        willReply: false,
        reason:
          quiet > 0
            ? `Agen membalas kontak ini dalam ${quiet} jam terakhir, jadi AI memberi kesempatan agen melanjutkan.`
            : 'Agen sudah membalas di percakapan ini, jadi AI tidak ikut menjawab.',
        hint: 'Atur "Setelah agen membalas → Asisten diam selama" di Pengaturan → Chatbot, atau tes dari nomor yang belum pernah dibalas agen.',
      };
    }
    if (settings.fallback === 'NONE' && settings.rules.length === 0 && !settings.greetingText) {
      return { willReply: false, reason: 'Mode balasan diatur "Tidak membalas" dan tidak ada menu kata kunci.' };
    }
    if (settings.fallback === 'NONE') {
      return { willReply: true, reason: 'AI hanya membalas pesan yang cocok dengan menu kata kunci.' };
    }
    return { willReply: true, reason: 'AI akan membalas pesan teks berikutnya dari pelanggan ini.' };
  }

  static async processInbound(params: {
    orgId: string;
    convId: string;
    contactWaId: string;
    contactName: string;
    incomingText: string;
    phoneRecordId: string;
    isNewConversation?: boolean;
  }): Promise<{ handledBy: BotHandledBy; replyText?: string }> {
    const { orgId, convId, contactWaId, contactName, incomingText } = params;

    // 1. A human owns it / closed / customer is waiting for a human → stay quiet
    const [conv] = await db
      .select({ assignedUserId: conversations.assignedUserId, status: conversations.status, contactId: conversations.contactId })
      .from(conversations)
      .where(eq(conversations.id, convId))
      .limit(1);
    if (!conv || conv.assignedUserId || conv.status === 'RESOLVED' || conv.status === 'PENDING') {
      return { handledBy: 'NONE' };
    }

    const [org] = await db
      .select({
        name: organizations.name,
        accessToken: organizations.accessToken,
        operatingHours: organizations.operatingHours,
        aiAgentConfig: organizations.aiAgentConfig,
        chatbotConfig: organizations.chatbotConfig,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) return { handledBy: 'NONE' };

    const ai = parseJson<AiAgentConfig>(org.aiAgentConfig);
    const chatbot = parseJson<ChatbotConfig>(org.chatbotConfig);
    const hours = parseJson<OperatingHoursConfig>(org.operatingHours);
    const settings = normalizeBotSettings(ai, chatbot);

    // A person replied recently (CRM or the WhatsApp Business app) → let them continue
    if (await this.humanRepliedRecently(orgId, conv.contactId, { convId, quietHours: humanQuietHours(chatbot) })) {
      return { handledBy: 'NONE' };
    }

    // 2. Master switch + "only outside working hours"
    if (!settings.enabled) return { handledBy: 'NONE' };
    if (ai?.triggerMode === 'OUT_OF_HOURS' && hours?.enabled && !AiAgentService.isOutOfOperatingHours(hours)) {
      return { handledBy: 'NONE' };
    }

    // 3. Decide
    const decision = decideBotReply({
      message: incomingText,
      settings,
      contactName,
      businessName: org.name,
      isNewConversation: params.isNewConversation,
    });

    const channel = await this.resolveChannel(params.phoneRecordId, orgId, org.accessToken);

    if (decision.kind === 'SILENT') return { handledBy: 'NONE' };

    if (decision.kind === 'GREETING' || decision.kind === 'RULE') {
      if (decision.reply) {
        await this.sendBotMessage({ convId, contactWaId, text: decision.reply, channel, label: 'Chatbot' });
      }
      if (decision.kind === 'RULE' && decision.handoff) {
        // Customer asked for a human: keep the bot quiet until an agent takes the chat
        await db.update(conversations).set({ status: 'PENDING' }).where(eq(conversations.id, convId));
        // Customer asked for a person: hand the chat to an online agent now, not on the next message
        import('./queue-distributor.service')
          .then(({ QueueDistributorService }) => QueueDistributorService.distribute(orgId))
          .catch((err) => console.warn('⚠️ Handoff ke agen gagal:', err?.message || err));
        return { handledBy: 'HUMAN_HANDOFF', replyText: decision.reply };
      }
      if (decision.kind === 'RULE' && decision.thenAi) {
        return this.answerWithAi({ convId, contactWaId, contactName, incomingText, orgName: org.name, ai, settings, channel });
      }
      return { handledBy: decision.kind, replyText: decision.reply };
    }

    if (decision.kind === 'STATIC') {
      return this.sendStatic({ convId, contactWaId, text: decision.reply, channel });
    }

    return this.answerWithAi({ convId, contactWaId, contactName, incomingText, orgName: org.name, ai, settings, channel });
  }

  // ───────── helpers ─────────

  private static async answerWithAi(p: {
    convId: string;
    contactWaId: string;
    contactName: string;
    incomingText: string;
    orgName: string;
    ai: AiAgentConfig | null;
    settings: ReturnType<typeof normalizeBotSettings>;
    channel: Channel;
  }): Promise<{ handledBy: BotHandledBy; replyText?: string }> {
    try {
      const recent = await db
        .select({ direction: messages.direction, body: messages.body, isInternalNote: messages.isInternalNote })
        .from(messages)
        .where(eq(messages.conversationId, p.convId))
        .orderBy(desc(messages.createdAt))
        .limit(10);
      // Drop internal notes and the message we are answering (it is sent as the user turn)
      const history = recent
        .reverse()
        .filter((m) => !m.isInternalNote && m.body)
        .map((m) => ({ role: (m.direction === 'INBOUND' ? 'user' : 'model') as 'user' | 'model', text: m.body || '' }));
      if (history.length && history[history.length - 1].role === 'user' && history[history.length - 1].text === p.incomingText) {
        history.pop();
      }

      const reply = await AiAgentService.generateAiResponse({
        provider: p.ai?.provider || 'gemini',
        systemPrompt: buildAiSystemPrompt(p.orgName, p.ai?.systemPrompt),
        userMessage: p.incomingText,
        conversationHistory: history,
        apiKey: p.ai?.apiKey,
        model: p.ai?.model,
        baseUrl: p.ai?.baseUrl,
      });
      if (!reply.trim()) return { handledBy: 'NONE' };
      await this.sendBotMessage({ convId: p.convId, contactWaId: p.contactWaId, text: reply, channel: p.channel, label: 'AI' });
      return { handledBy: 'AI', replyText: reply };
    } catch (err: any) {
      console.error('❌ AI auto-reply gagal:', err?.message || err);
      // Fall back to the fixed message so the customer is not left without an answer
      const text = fillTemplate(p.settings.staticMessage || DEFAULT_STATIC_MESSAGE, {
        contactName: p.contactName,
        businessName: p.orgName,
      });
      return this.sendStatic({ convId: p.convId, contactWaId: p.contactWaId, text, channel: p.channel });
    }
  }

  /** Fixed auto-reply, but never the same text twice within STATIC_REPEAT_WINDOW_MS. */
  private static async sendStatic(p: { convId: string; contactWaId: string; text: string; channel: Channel }) {
    const since = new Date(Date.now() - STATIC_REPEAT_WINDOW_MS);
    const [recentSame] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, p.convId),
          eq(messages.senderType, 'BOT'),
          eq(messages.body, p.text),
          gte(messages.createdAt, since)
        )
      )
      .limit(1);
    if (recentSame) return { handledBy: 'NONE' as BotHandledBy };
    await this.sendBotMessage({ ...p, label: 'Auto-reply' });
    return { handledBy: 'STATIC' as BotHandledBy, replyText: p.text };
  }

  private static async resolveChannel(phoneRecordId: string, orgId: string, orgToken?: string | null): Promise<Channel> {
    let [phone] = await db.select().from(phoneNumbers).where(eq(phoneNumbers.id, phoneRecordId)).limit(1);
    if (!phone || phone.status === PHONE_STATUS_ARCHIVED) {
      phone = (await getActivePhone(orgId)) || phone;
    }
    const token = orgMetaToken(orgToken);
    return { phoneNumberId: phone?.phoneNumberId || '', token: token || '' };
  }

  private static async sendBotMessage(p: { convId: string; contactWaId: string; text: string; channel: Channel; label: string }) {
    let wamId: string | null = null;
    let status: 'SENT' | 'FAILED' = 'SENT';
    let errorDetails: string | null = null;
    if (p.channel.phoneNumberId && p.channel.token) {
      try {
        const metaRes = await MetaApiService.sendTextMessage(
          { phoneNumberId: p.channel.phoneNumberId, recipientWaId: p.contactWaId, text: p.text },
          p.channel.token
        );
        wamId = metaRes.messages?.[0]?.id || null;
      } catch (err: any) {
        status = 'FAILED';
        errorDetails = err?.message || 'Gagal mengirim ke WhatsApp';
        console.warn(`⚠️ Balasan otomatis (${p.label}) gagal dikirim:`, errorDetails);
      }
    } else {
      status = 'FAILED';
      errorDetails = 'Nomor WhatsApp belum terhubung';
    }

    await db.insert(messages).values({
      id: nanoid(),
      conversationId: p.convId,
      wamId,
      direction: 'OUTBOUND',
      senderType: 'BOT',
      senderId: null,
      messageType: 'text',
      body: p.text,
      isInternalNote: false,
      status,
      errorDetails,
      createdAt: new Date(),
    } as any);

    await db
      .update(conversations)
      .set({ lastMessagePreview: `[${p.label}]: ${p.text.slice(0, 80)}`, lastMessageAt: new Date() })
      .where(eq(conversations.id, p.convId));
  }
}

interface Channel {
  phoneNumberId: string;
  token: string;
}
