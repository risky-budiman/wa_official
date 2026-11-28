// ===========================================
// Presence — "Online" only counts while the person's app tab is really open
// ===========================================
//
// Login and the Online toggle set users.is_online, but closing the browser, a dead laptop or a lost
// connection never sent "Offline". Chats were then handed to people who had left. An open tab now
// sends a heartbeat every minute (POST /users/me/heartbeat); without one for PRESENCE_STALE_MS the
// person is not given chats and the sweep sets them Offline.

import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { db } from '../config/database';
import { users } from '../db/schema';

export const PRESENCE_STALE_MS = 5 * 60 * 1000;

/** Is this "Online" person's last heartbeat recent enough to hand them chats? */
export function isPresent(lastSeenAt: Date | string | null | undefined, now = Date.now()): boolean {
  if (!lastSeenAt) return false;
  const seen = new Date(lastSeenAt).getTime();
  return Number.isFinite(seen) && now - seen < PRESENCE_STALE_MS;
}

/** Set Offline everyone marked Online whose app has not sent a heartbeat lately. Returns how many. */
export async function markStaleUsersOffline(now = Date.now()): Promise<number> {
  const cutoff = new Date(now - PRESENCE_STALE_MS);
  const res: any = await db
    .update(users)
    .set({ isOnline: false })
    .where(and(eq(users.isOnline, true), or(isNull(users.lastSeenAt), lt(users.lastSeenAt, cutoff))));
  const n = Number((Array.isArray(res) ? res[0] : res)?.affectedRows ?? 0);
  if (n) console.log(`🔌 Presence: ${n} pengguna otomatis Offline (aplikasi tidak aktif > ${PRESENCE_STALE_MS / 60000} menit)`);
  return n;
}
