// ===========================================
// Push notifications to the Android app (Firebase Cloud Messaging, HTTP v1)
// ===========================================
//
// Off until a Firebase service account is configured:
//   FIREBASE_SERVICE_ACCOUNT_FILE=/path/to/service-account.json   (or)
//   be/firebase-service-account.json                               (default path)
// Without it every call here is a no-op, so the CRM works the same as before.

import { createSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { db } from '../config/database';
import { pushTokens, users } from '../db/schema';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

let account: ServiceAccount | null | undefined; // undefined = not looked up yet
let accessToken: { value: string; expiresAt: number } | null = null;

function loadAccount(): ServiceAccount | null {
  if (account !== undefined) return account;
  const file = process.env.FIREBASE_SERVICE_ACCOUNT_FILE?.trim() || resolve(process.cwd(), 'firebase-service-account.json');
  try {
    if (!existsSync(file)) return (account = null);
    const json = JSON.parse(readFileSync(file, 'utf8'));
    if (!json.project_id || !json.client_email || !json.private_key) {
      console.warn('⚠️ Firebase service account tidak lengkap; push notifikasi nonaktif.');
      return (account = null);
    }
    console.log(`🔔 Push notifikasi aktif (Firebase project ${json.project_id}).`);
    return (account = json);
  } catch (err: any) {
    console.warn('⚠️ Gagal membaca Firebase service account; push notifikasi nonaktif:', err?.message || err);
    return (account = null);
  }
}

const b64url = (input: string | Buffer) => Buffer.from(input).toString('base64url');

/** OAuth access token for FCM, from a self-signed service-account JWT (cached ~55 min). */
async function getAccessToken(sa: ServiceAccount): Promise<string> {
  if (accessToken && accessToken.expiresAt > Date.now() + 60_000) return accessToken.value;
  const now = Math.floor(Date.now() / 1000);
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: tokenUri,
      iat: now,
      exp: now + 3600,
    })
  );
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(sa.private_key);
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${b64url(signature)}`,
    }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(data.error_description || data.error || `HTTP ${res.status}`);
  accessToken = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 };
  return accessToken.value;
}

export const PushService = {
  isEnabled(): boolean {
    return loadAccount() !== null;
  },

  async registerToken(userId: string, organizationId: string, token: string, platform = 'android') {
    const clean = token.trim();
    // A device that changed hands moves to the new user
    await db
      .insert(pushTokens)
      .values({ id: nanoid(), userId, organizationId, token: clean, platform })
      .onDuplicateKeyUpdate({ set: { userId, organizationId, platform } });
  },

  async removeToken(userId: string, token: string) {
    await db.delete(pushTokens).where(and(eq(pushTokens.userId, userId), eq(pushTokens.token, token.trim())));
  },

  /** Send one notification to every device of the given users. Never throws. */
  async sendToUsers(
    userIds: string[],
    payload: { title: string; body: string; data?: Record<string, string>; tag?: string }
  ): Promise<void> {
    const sa = loadAccount();
    const ids = [...new Set(userIds.filter(Boolean))];
    if (!sa || ids.length === 0) return;
    try {
      const rows = await db.select({ token: pushTokens.token }).from(pushTokens).where(inArray(pushTokens.userId, ids));
      if (rows.length === 0) return;
      const bearer = await getAccessToken(sa);
      const url = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
      const body = payload.body.length > 180 ? payload.body.slice(0, 177) + '…' : payload.body;

      await Promise.all(
        rows.map(async ({ token }) => {
          const res = await fetch(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: {
                token,
                notification: { title: payload.title, body },
                data: payload.data || {},
                android: {
                  priority: 'HIGH',
                  notification: {
                    // "chat_alerts" rings and vibrates (app 1.2.1+); older apps fall back to their default
                    channel_id: 'chat_alerts',
                    // one notification per chat, updated as new messages arrive
                    tag: payload.tag,
                    sound: 'default',
                    default_vibrate_timings: true,
                    default_light_settings: true,
                    notification_priority: 'PRIORITY_HIGH',
                    visibility: 'PRIVATE',
                  },
                },
              },
            }),
          });
          if (res.ok) return;
          const err: any = await res.json().catch(() => ({}));
          const code = err?.error?.details?.find((d: any) => d.errorCode)?.errorCode || err?.error?.status;
          // App uninstalled or token rotated: forget it
          if (res.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT') {
            await db.delete(pushTokens).where(eq(pushTokens.token, token)).catch(() => {});
          } else {
            console.warn(`⚠️ FCM gagal (${res.status} ${code || ''}):`, err?.error?.message || '');
          }
        })
      );
    } catch (err: any) {
      console.warn('⚠️ Push notifikasi gagal dikirim:', err?.message || err);
    }
  },

  /**
   * New WhatsApp message from a customer: tell the agent who owns the chat, or —
   * when nobody does yet — the admins and supervisors who hand out chats.
   */
  async notifyInboundMessage(opts: {
    orgId: string;
    conversationId: string;
    assignedUserId: string | null;
    contactName: string;
    preview: string;
    /** The AI assistant is answering this unowned chat; said in the notification. */
    botHandling?: boolean;
  }): Promise<void> {
    if (!loadAccount()) return;
    let recipients: string[] = [];
    if (opts.assignedUserId) {
      recipients = [opts.assignedUserId];
    } else {
      const leads = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.organizationId, opts.orgId),
            eq(users.status, 'ACTIVE'),
            inArray(users.role, ['ADMINISTRATOR', 'SUPERVISOR'])
          )
        )
        .catch(() => []);
      recipients = leads.map((u) => u.id);
    }
    await PushService.sendToUsers(recipients, {
      title: opts.contactName || 'Pelanggan',
      body: `${opts.botHandling ? '🤖 AI membalas · ' : ''}${opts.preview?.trim() || 'Pesan baru'}`,
      tag: `conv-${opts.conversationId}`,
      data: { type: 'message', conversationId: opts.conversationId },
    });
  },
};
