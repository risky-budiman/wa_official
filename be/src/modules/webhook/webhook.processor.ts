// ===========================================
// Webhook Event Processor (BullMQ Worker)
// ===========================================

import { PushService } from '../../services/push.service';
import type { Job } from 'bullmq';
import { eq, and, or, sql, desc, ne, inArray, isNotNull } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { db } from '../../config/database';
import {
  phoneNumbers,
  contacts,
  conversations,
  messages,
  users,
  activityLogs,
  organizations,
  messageTemplates,
  broadcastCampaigns
} from '../../db/schema';
import { ChatbotService } from '../../services/chatbot.service';
import { extractMessageContent } from '../../services/message-content';
import { CoexistenceSync } from '../../services/coexistence-sync';
import { env } from '../../config/env';
import type { MetaWebhookBody } from './webhook.types';
import { notArchived } from '../../services/phone-number.service';
import { orgMetaToken } from '../../services/meta-credentials';
import { normalizeAssignmentRules } from '../../services/assignment-rules';

export class WebhookProcessor {
  /**
   * Auto-assign strategy: Pick active agent with the least number of active (OPEN/PENDING) conversations
   * Respects each organization's maxChatsPerAgent capacity limit.
   */
  static async getLeastBusyAgent(orgId: string, opts: { excludeUserId?: string } = {}): Promise<string | null> {
    try {
      // 0. Fetch Organization Workload & Capacity Configuration
      const [org] = await db
        .select({ maxChatsPerAgent: organizations.maxChatsPerAgent, assignmentConfig: organizations.assignmentConfig })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);

      // Manual distribution: chats wait in the queue until someone takes them
      if (normalizeAssignmentRules(org?.assignmentConfig).mode === 'MANUAL') return null;

      const maxLimit = org?.maxChatsPerAgent ?? 5;

      // 1. Get all active agents in this organization
      const activeAgents = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          isOnline: users.isOnline,
          role: users.role,
        })
        .from(users)
        .where(
          and(
            eq(users.organizationId, orgId),
            eq(users.status, 'ACTIVE'),
            sql`${users.role} IN ('AGENT', 'ADMINISTRATOR')`
          )
        );

      if (activeAgents.length === 0) return null;

      // Only assign to agents who are currently ONLINE (isOnline = true)
      const onlinePool = activeAgents.filter((a) => a.isOnline && a.id !== opts.excludeUserId);
      if (onlinePool.length === 0) {
        // All agents are offline -> Return null so chat enters UNASSIGNED / PENDING queue for manual pickup
        return null;
      }

      const pureAgents = onlinePool.filter((a) => a.role === 'AGENT');
      const candidates = pureAgents.length > 0 ? pureAgents : onlinePool;

      // 2. Count active workload for all online candidates in ONE grouped query (was one query per agent)
      const counts = await db
        .select({ agentId: conversations.assignedUserId, count: sql<number>`count(*)` })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            inArray(conversations.assignedUserId, candidates.map((a) => a.id)),
            sql`${conversations.status} IN ('OPEN', 'PENDING')`
          )
        )
        .groupBy(conversations.assignedUserId);
      const countByAgent = new Map(counts.map((c) => [c.agentId, Number(c.count || 0)]));
      const workloads = candidates.map((agent) => ({ agentId: agent.id, count: countByAgent.get(agent.id) ?? 0 }));

      // 3. Filter out agents who have reached the Max Handle Capacity Limit (Cap)
      const availableWorkloads = workloads.filter((w) => w.count < maxLimit);
      if (availableWorkloads.length === 0) {
        // All online agents have reached maximum handle capacity -> queue in UNASSIGNED
        return null;
      }

      // 4. Sort ascending by workload count (least busy agent wins)
      availableWorkloads.sort((a, b) => a.count - b.count);

      return availableWorkloads[0]?.agentId || null;
    } catch (err) {
      console.warn('Least busy agent calculation notice:', err);
      return null;
    }
  }

  /**
   * Process raw Meta webhook payload from BullMQ queue
   */
  static async handleJob(job: Job<MetaWebhookBody>) {
    await WebhookProcessor.handlePayload(job.data);
  }

  /**
   * Process raw Meta webhook payload directly
   */
  static async handlePayload(payload: MetaWebhookBody) {
    if (!payload || !payload.entry) return;

    for (const entry of payload.entry) {
      for (const change of (entry.changes || [])) {
        const value = change.value;
        if (!value) continue;

        console.log(`📩 Webhook Event: field="${change.field}", msgs=${value.messages?.length || 0}, statuses=${value.statuses?.length || 0}, phoneId=${value.metadata?.phone_number_id || 'none'}`);

        // Handle Meta Template Status Update Webhook Event (e.g. APPROVED, REJECTED, DELETED, PAUSED, DISABLED)
        if (change.field === 'message_template_status_update') {
          const tplEvent = ((value as any).event || '').toUpperCase();
          const tplName = (value as any).message_template_name;
          const tplMetaId = (value as any).message_template_id ? String((value as any).message_template_id) : null;

          console.log(`📋 Meta Template Webhook: event=${tplEvent}, name=${tplName}, metaId=${tplMetaId}, reason=${(value as any).reason || 'none'}`);

          // 🔒 Scope the update to the organization(s) that own this WABA (entry.id = WABA ID).
          // Without this, a template with the same name in OTHER tenants would be changed/deleted too.
          const wabaId = (entry as any).id ? String((entry as any).id) : null;
          const ownerOrgs = wabaId
            ? await db
                .select({ id: organizations.id })
                .from(organizations)
                .where(eq(organizations.wabaId, wabaId))
            : [];
          const ownerOrgIds = ownerOrgs.map((o) => o.id);

          let matchCondition: any = null;
          if (ownerOrgIds.length > 0) {
            const byIdOrName = tplMetaId
              ? or(eq(messageTemplates.metaTemplateId, tplMetaId), eq(messageTemplates.name, tplName))
              : eq(messageTemplates.name, tplName);
            matchCondition = and(inArray(messageTemplates.organizationId, ownerOrgIds), byIdOrName);
          } else if (tplMetaId) {
            // WABA owner unknown → only match by Meta's globally-unique template ID (never by name)
            matchCondition = eq(messageTemplates.metaTemplateId, tplMetaId);
          } else {
            console.warn(`⚠️ Webhook template "${tplName}" diabaikan: WABA ${wabaId || '-'} tidak terhubung ke organisasi mana pun.`);
          }

          if (matchCondition && (tplName || tplMetaId)) {
            if (tplEvent === 'DELETED') {
              const deleteCondition = matchCondition;

              await db.delete(messageTemplates).where(deleteCondition);
              console.log(`🗑️ Webhook: Template "${tplName || tplMetaId}" berhasil dihapus dari database karena dihapus di Meta.`);
            } else {
              const statusMap: Record<string, 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED'> = {
                APPROVED: 'APPROVED',
                PENDING: 'PENDING',
                REJECTED: 'REJECTED',
                PAUSED: 'PAUSED',
                DISABLED: 'REJECTED',
              };

              const newStatus = statusMap[tplEvent] || 'PENDING';
              const updateCondition = matchCondition;

              await db
                .update(messageTemplates)
                .set({ status: newStatus })
                .where(updateCondition);

              console.log(`✨ Webhook: Template "${tplName}" status diperbarui menjadi ${newStatus}.`);
            }
          }
          continue;
        }

        const phoneNumberId = value.metadata?.phone_number_id;
        if (!phoneNumberId) continue;

        // 1. Resolve Organization by Registered Phone Number ID
        // Prefer a record that is actually linked to an organization (ignore orphan/dummy duplicates)
        const [phone] = await db
          .select()
          .from(phoneNumbers)
          .where(and(eq(phoneNumbers.phoneNumberId, phoneNumberId), isNotNull(phoneNumbers.organizationId), notArchived()))
          .limit(1);

        // 🔒 Only process events for phone numbers that are explicitly linked to an organization.
        // Unknown numbers are ignored — never auto-assign another tenant's phone record.
        if (!phone || !phone.organizationId) {
          console.warn(
            `⚠️ Webhook diabaikan: Phone Number ID ${phoneNumberId} belum terhubung ke organisasi mana pun. ` +
              `Hubungkan nomor ini lewat menu Pengaturan > WhatsApp terlebih dahulu.`
          );
          continue;
        }

        const orgId = phone.organizationId;

        // Fetch Organization Settings (Care Window, Access Token, Operating Hours)
        const [orgFull] = await db
          .select({
            careWindowHours: organizations.careWindowHours,
            accessToken: organizations.accessToken,
            operatingHours: organizations.operatingHours,
            aiAgentConfig: organizations.aiAgentConfig,
          })
          .from(organizations)
          .where(eq(organizations.id, orgId))
          .limit(1);

        const careHours = orgFull?.careWindowHours ?? 24;
        const activeAccessToken = orgMetaToken(orgFull?.accessToken);
        const windowExpiresAt = new Date(Date.now() + careHours * 60 * 60 * 1000); // Standard Meta 24-hr session window

        // Coexistence: the same number is also used in the WhatsApp Business app on the phone
        const coexistence = { orgId, phone, accessToken: activeAccessToken };
        if (change.field === 'smb_message_echoes') {
          await CoexistenceSync.handleEchoes(coexistence, value);
          continue;
        }
        if (change.field === 'history') {
          await CoexistenceSync.handleHistory(coexistence, value);
          continue;
        }
        if (change.field === 'smb_app_state_sync') {
          await CoexistenceSync.handleContactSync(coexistence, value);
          continue;
        }

        // 2. Handle Inbound Customer Messages
        if (value.messages && value.messages.length > 0) {
          for (const msg of value.messages) {
            const customerWaId = msg.from || value.contacts?.[0]?.wa_id || '628000000000';
            const customerName = value.contacts?.find((c) => c.wa_id === customerWaId)?.profile?.name || customerWaId;

            // 2a. Upsert Contact
            const [existingContact] = await db
              .select()
              .from(contacts)
              .where(
                and(
                  eq(contacts.organizationId, orgId),
                  eq(contacts.waId, customerWaId)
                )
              )
              .limit(1);

            let contactId = existingContact?.id;

            if (!existingContact) {
              contactId = nanoid();
              try {
                await db.insert(contacts).values({
                  id: contactId,
                  organizationId: orgId,
                  waId: customerWaId,
                  name: customerName,
                  email: null,
                  customAttributes: {},
                  createdAt: new Date(),
                  updatedAt: new Date(),
                });
              } catch (insertErr: any) {
                // Handle concurrent insert duplicate key (uq_org_wa)
                const [reFetched] = await db
                  .select()
                  .from(contacts)
                  .where(
                    and(
                      eq(contacts.organizationId, orgId),
                      eq(contacts.waId, customerWaId)
                    )
                  )
                  .limit(1);
                if (reFetched) {
                  contactId = reFetched.id;
                }
              }
            } else if (existingContact.name !== customerName) {
              await db
                .update(contacts)
                .set({ name: customerName, updatedAt: new Date() })
                .where(eq(contacts.id, existingContact.id));
            }

            // 2b. Process Inbound Media & Text
            // Text, template-button / menu replies, location, contact cards, reactions, media downloads …
            const { body: messageBody, mediaUrl, mediaMimeType, described } = await extractMessageContent(msg, activeAccessToken);

            // 2c. Find Active Conversation (Exclude RESOLVED tickets so new customer messages start a fresh session)
            const [activeConv] = await db
              .select()
              .from(conversations)
              .where(
                and(
                  eq(conversations.organizationId, orgId),
                  eq(conversations.contactId, contactId!),
                  ne(conversations.status, 'RESOLVED')
                )
              )
              .orderBy(desc(conversations.createdAt))
              .limit(1);

            // A reaction to an old message must not reopen a finished ticket
            if (described.onlyInActiveConversation && !activeConv) {
              console.log(`↩️ Reaksi dari ${customerWaId} diabaikan (tidak ada percakapan aktif).`);
              continue;
            }

            let convId = activeConv?.id;
            let currentAssignedAgentId: string | null = null;
            // Auto-reply on → the bot answers unowned chats first; agents get them on handoff
            const botFirst = await ChatbotService.isBotActive(orgId).catch(() => false);

            if (!activeConv) {
              // 🆕 Start a NEW Conversation Session / Ticket
              convId = nanoid();

              // Auto-assign: Least-Workload Routing (Agent with minimum active chats)
              const leastBusyAgentId = botFirst ? null : await WebhookProcessor.getLeastBusyAgent(orgId);
              currentAssignedAgentId = leastBusyAgentId;

              try {
                await db.insert(conversations).values({
                  id: convId,
                  organizationId: orgId,
                  phoneNumberId: phone.id,
                  contactId: contactId!,
                  assignedUserId: leastBusyAgentId,
                  assignedAt: leastBusyAgentId ? new Date() : null,
                  status: leastBusyAgentId ? 'OPEN' : 'UNASSIGNED',
                  windowExpiresAt,
                  lastMessagePreview: messageBody,
                  lastMessageAt: new Date(),
                  createdAt: new Date(),
                });
                console.log(`✨ Sesi percakapan baru (${convId}) berhasil dibuat untuk kontak ${customerWaId} (Status: ${leastBusyAgentId ? 'OPEN' : 'UNASSIGNED'})`);
              } catch (convErr) {
                // Concurrent webhook insert fallback
                const [reConv] = await db
                  .select()
                  .from(conversations)
                  .where(
                    and(
                      eq(conversations.organizationId, orgId),
                      eq(conversations.contactId, contactId!),
                      ne(conversations.status, 'RESOLVED')
                    )
                  )
                  .orderBy(desc(conversations.createdAt))
                  .limit(1);
                if (reConv) {
                  convId = reConv.id;
                  currentAssignedAgentId = reConv.assignedUserId;
                }
              }
            } else {
              convId = activeConv.id;
              let targetAssignedUser = activeConv.assignedUserId;
              let targetStatus = activeConv.status;
              const wasUnassigned = !targetAssignedUser;

              // If conversation was unassigned, route to least busy online agent or UNASSIGNED queue
              // (unless the bot is answering it and the customer has not asked for a person)
              if (!targetAssignedUser && !(botFirst && activeConv.status !== 'PENDING')) {
                const onlineAgentId = await WebhookProcessor.getLeastBusyAgent(orgId);
                targetAssignedUser = onlineAgentId; // null if all agents offline
                // A customer who asked for a human (PENDING) keeps waiting for one — the bot stays quiet
                targetStatus = onlineAgentId ? 'OPEN' : activeConv.status === 'PENDING' ? 'PENDING' : 'UNASSIGNED';
              }

              currentAssignedAgentId = targetAssignedUser;

              await db
                .update(conversations)
                .set({
                  windowExpiresAt,
                  lastMessagePreview: messageBody,
                  lastMessageAt: new Date(),
                  assignedUserId: targetAssignedUser,
                  ...(wasUnassigned && targetAssignedUser ? { assignedAt: new Date() } : {}),
                  status: targetStatus,
                  // The customer wrote to this number: replies must go out from it (after a number change)
                  phoneNumberId: phone.id,
                })
                .where(eq(conversations.id, activeConv.id));
            }

            // 2d. Save Message (Deduplicate via Meta wamid)
            const wamId = msg.id || ('wamid.inbound_' + nanoid());
            const [existingMsg] = await db
              .select({ id: messages.id, messageType: messages.messageType })
              .from(messages)
              .where(eq(messages.wamId, wamId))
              .limit(1);

            // Coexistence numbers: Meta often first delivers a customer's message as "unsupported"
            // (131060, "currently unavailable") without content, then the real message moments later
            // with the SAME wamid. Treating that second delivery as a duplicate threw the real text
            // away and left only the placeholder — fill the placeholder in instead.
            const fillsPlaceholder =
              !!existingMsg && existingMsg.messageType === 'unsupported' && msg.type !== 'unsupported';

            if (!existingMsg || fillsPlaceholder) {
              try {
                if (fillsPlaceholder) {
                  await db
                    .update(messages)
                    .set({
                      messageType: msg.type,
                      body: messageBody,
                      mediaUrl: mediaUrl,
                      mediaMimeType: mediaMimeType,
                      replyToWamId: typeof msg.context?.id === 'string' ? msg.context.id : null,
                    })
                    .where(eq(messages.id, existingMsg!.id));
                  console.log(`🔁 Isi pesan WA ${wamId} yang tadinya belum tersedia kini diterima.`);
                } else await db.insert(messages).values({
                  id: nanoid(),
                  conversationId: convId!,
                  wamId: wamId,
                  // Customer swiped to reply: remember which message they quoted
                  replyToWamId: typeof msg.context?.id === 'string' ? msg.context.id : null,
                  direction: 'INBOUND',
                  senderType: 'CONTACT',
                  senderId: null,
                  messageType: msg.type,
                  body: messageBody,
                  mediaUrl: mediaUrl,
                  mediaMimeType: mediaMimeType,
                  isInternalNote: false,
                  status: 'DELIVERED',
                  errorDetails: null,
                  createdAt: msg.timestamp ? new Date(Number(msg.timestamp) * 1000) : new Date(),
                });

                console.log(`✅ Pesan WA masuk dari ${customerWaId} ("${messageBody.substring(0, 30)}") berhasil disimpan!`);

                // Phone notification for the owner of the chat (or Admin/Supervisor when unassigned);
                // no-op without Firebase. While the AI answers an unowned chat, leads still hear about it.
                PushService.notifyInboundMessage({
                  orgId,
                  conversationId: convId!,
                  assignedUserId: currentAssignedAgentId ?? null,
                  contactName: customerName || `+${customerWaId}`,
                  preview: messageBody,
                  botHandling: !currentAssignedAgentId && botFirst,
                }).catch(() => {});

                // 2d. Automatic reply (keyword menu → AI → fixed message). ChatbotService checks the
                //     master switch, working hours, and whether a human already owns the conversation.
                if (!currentAssignedAgentId && described.textLike && messageBody.trim()) {
                  ChatbotService.processInbound({
                    orgId,
                    convId: convId!,
                    contactWaId: customerWaId,
                    contactName: customerName,
                    incomingText: messageBody,
                    phoneRecordId: phone.id,
                    isNewConversation: !activeConv,
                  })
                    .then((r) => {
                      if (r.handledBy !== 'NONE') console.log(`🤖 Balasan otomatis (${r.handledBy}) untuk ${customerWaId}`);
                    })
                    .catch((botErr) => console.error('❌ Chatbot background handler error:', botErr?.message || botErr));
                }
              } catch (msgErr: any) {
                console.log(`ℹ️ Pesan WA ${wamId} sudah tersimpan sebelumnya.`);
              }
            }
          }
        }

        // 3. Handle Message Status Updates (Delivered, Read, Failed)
        if (value.statuses && value.statuses.length > 0) {
          for (const st of value.statuses) {
            let statusEnum: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' = 'SENT';
            if (st.status === 'delivered') statusEnum = 'DELIVERED';
            else if (st.status === 'read') statusEnum = 'READ';
            else if (st.status === 'failed') statusEnum = 'FAILED';

            // Meta can deliver status events out of order → never downgrade (e.g. READ back to DELIVERED).
            // FAILED always wins and stores Meta's error reason.
            const lowerStatuses: Record<string, string[]> = {
              SENT: ['PENDING'],
              DELIVERED: ['PENDING', 'SENT'],
              READ: ['PENDING', 'SENT', 'DELIVERED'],
            };

            const [current] = await db
              .select({ status: messages.status, campaignId: messages.campaignId })
              .from(messages)
              .where(eq(messages.wamId, st.id))
              .limit(1);
            if (!current) continue;

            let changed = false;
            if (statusEnum === 'FAILED') {
              const metaError = (st as any).errors?.[0];
              changed = current.status !== 'FAILED';
              await db
                .update(messages)
                .set({
                  status: 'FAILED',
                  ...(metaError ? { errorDetails: metaError } : {}),
                } as any)
                .where(eq(messages.wamId, st.id));
            } else if (lowerStatuses[statusEnum].includes(String(current.status))) {
              const res: any = await db
                .update(messages)
                .set({ status: statusEnum })
                .where(and(eq(messages.wamId, st.id), inArray(messages.status, lowerStatuses[statusEnum] as any)));
              changed = Number((Array.isArray(res) ? res[0] : res)?.affectedRows ?? 1) > 0;
            }

            // Broadcast statistics: count each message once per step it actually took
            if (changed && current.campaignId) {
              const wasDelivered = current.status === 'DELIVERED' || current.status === 'READ';
              const inc: Record<string, any> = {};
              if (statusEnum === 'DELIVERED' || (statusEnum === 'READ' && !wasDelivered)) {
                inc.deliveredCount = sql`${broadcastCampaigns.deliveredCount} + 1`;
              }
              if (statusEnum === 'READ') inc.readCount = sql`${broadcastCampaigns.readCount} + 1`;
              if (statusEnum === 'FAILED') inc.failedCount = sql`${broadcastCampaigns.failedCount} + 1`;
              if (Object.keys(inc).length > 0) {
                await db.update(broadcastCampaigns).set(inc).where(eq(broadcastCampaigns.id, current.campaignId));
              }
            }
          }
        }
      }
    }
  }
}

/**
 * Start the BullMQ worker — only when WEBHOOK_QUEUE=redis. Redis is connected lazily here,
 * so installs without Redis no longer spam reconnect errors.
 */
export async function startWebhookWorker() {
  if (process.env.WEBHOOK_QUEUE !== 'redis') return null;
  const { Worker } = await import('bullmq');
  const { redis } = await import('../../config/redis');
  const worker = new Worker(
    'whatsapp-webhook',
    async (job) => {
      await WebhookProcessor.handleJob(job);
    },
    { connection: redis, concurrency: 5 }
  );
  worker.on('failed', (job, err) => {
    console.error(`❌ Webhook job ${job?.id} gagal:`, err.message);
  });
  console.log('📬 Webhook queue aktif (BullMQ + Redis).');
  return worker;
}
