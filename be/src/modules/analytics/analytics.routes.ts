// ===========================================
// Analytics & SLA Reporting Service & Routes
// ===========================================

import { Elysia } from 'elysia';
import { eq, and, sql } from 'drizzle-orm';
import { db } from '../../config/database';
import { conversations, users } from '../../db/schema';
import { authPlugin } from '../../middleware/auth';

export class AnalyticsService {
  /** days = null → all time. "Active" is always the current state. */
  static async getSlaMetrics(orgId: string, days: number | null = null) {
    const since = days ? new Date(Date.now() - days * 24 * 60 * 60 * 1000) : null;

    // 1. Tickets the team actually closed: RESOLVED now AND closed by someone (button or auto-resolve).
    //    History imported from the WhatsApp Business app is stored as RESOLVED without ever being
    //    handled here, so it must not count as work done. The period follows the resolve moment.
    //    Duration = opened → last message (capped at the resolve moment: the auto-resolve wait after
    //    the last message is not handling time).
    const [resolvedRows]: any = await db.execute(sql`
      SELECT c.id, c.assigned_user_id AS uid,
             TIMESTAMPDIFF(SECOND, c.created_at,
               LEAST(COALESCE(c.last_message_at, r.resolved_at), r.resolved_at)) AS secs
      FROM conversations c
      JOIN (
        SELECT JSON_UNQUOTE(JSON_EXTRACT(details, '$.conversationId')) AS cid,
               MAX(created_at) AS resolved_at
        FROM activity_logs
        WHERE organization_id = ${orgId} AND action = 'RESOLVE_CHAT'
        GROUP BY cid
      ) r ON r.cid = c.id
      WHERE c.organization_id = ${orgId} AND c.status = 'RESOLVED'
      ${since ? sql`AND r.resolved_at >= ${since}` : sql``}
    `);

    // 2. Conversations still running right now
    const [activeStats] = await db
      .select({ totalActive: sql<number>`COUNT(*)` })
      .from(conversations)
      .where(and(eq(conversations.organizationId, orgId), sql`${conversations.status} <> 'RESOLVED'`));

    // 3. First response: the customer's first message in a conversation → the first reply a person
    //    sent from this app (no bot, system or internal note; replies typed on the phone carry no
    //    user and are not team performance). Credited to whoever sent that reply.
    const [frtRows]: any = await db.execute(sql`
      SELECT
        (SELECT o.sender_id FROM messages o
          WHERE o.conversation_id = fi.cid AND o.direction = 'OUTBOUND'
            AND COALESCE(o.is_internal_note, 0) = 0 AND o.sender_id IS NOT NULL
            AND o.sender_type NOT IN ('SYSTEM', 'BOT') AND o.created_at >= fi.first_in
          ORDER BY o.created_at ASC LIMIT 1) AS uid,
        TIMESTAMPDIFF(SECOND, fi.first_in, (
          SELECT MIN(o.created_at) FROM messages o
          WHERE o.conversation_id = fi.cid AND o.direction = 'OUTBOUND'
            AND COALESCE(o.is_internal_note, 0) = 0 AND o.sender_id IS NOT NULL
            AND o.sender_type NOT IN ('SYSTEM', 'BOT') AND o.created_at >= fi.first_in
        )) AS secs
      FROM (
        SELECT m.conversation_id AS cid, MIN(m.created_at) AS first_in
        FROM messages m
        JOIN conversations c2 ON c2.id = m.conversation_id
        WHERE c2.organization_id = ${orgId} AND m.direction = 'INBOUND'
        GROUP BY m.conversation_id
      ) fi
      ${since ? sql`WHERE fi.first_in >= ${since}` : sql``}
    `);

    // 4. Team members: everyone active, plus anyone who has numbers in the period
    const team = await db
      .select({ id: users.id, name: users.fullName, email: users.email, role: users.role, status: users.status })
      .from(users)
      .where(and(eq(users.organizationId, orgId), sql`${users.role} IN ('ADMINISTRATOR', 'SUPERVISOR', 'AGENT')`));

    const valid = (rows: any[]) => rows.filter((r) => r.secs !== null && Number(r.secs) >= 0);
    const frtValid = valid(frtRows);
    const artValid = valid(resolvedRows);
    const avg = (rows: any[], uid?: string): number | null => {
      const vals = rows.filter((r) => uid === undefined || r.uid === uid).map((r) => Number(r.secs));
      return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
    };
    const resolvedBy = (uid: string) => resolvedRows.filter((r: any) => r.uid === uid).length;
    const repliesBy = (uid: string) => frtValid.filter((r: any) => r.uid === uid).length;

    const agentPerformance = team
      .map((a) => ({
        id: a.id,
        name: a.name,
        email: a.email,
        role: a.role,
        active: a.status === 'ACTIVE',
        resolved: resolvedBy(a.id),
        frt: formatDuration(avg(frtValid, a.id)),
        art: formatDuration(avg(artValid, a.id)),
        csat: null as string | null,
      }))
      .filter((a) => a.active || a.resolved > 0 || repliesBy(a.id) > 0)
      .sort((x, y) => y.resolved - x.resolved || x.name.localeCompare(y.name));

    return {
      overview: {
        totalResolved: resolvedRows.length,
        totalActive: Number(activeStats?.totalActive || 0),
        avgFirstResponseTime: formatDuration(avg(frtValid)),
        avgResolutionTime: formatDuration(avg(artValid)),
        /** Share of first responses within the 3-minute target, null without any */
        frtWithinTargetPct: frtValid.length
          ? Math.round((frtValid.filter((r: any) => Number(r.secs) <= 180).length / frtValid.length) * 100)
          : null,
        frtSamples: frtValid.length,
        // No customer-satisfaction survey exists yet → null instead of a fake score
        csatScore: null as string | null,
      },
      agentPerformance,
    };
  }
}

/** 102 → "1 mnt 42 dtk", 7500 → "2 jam 5 mnt", null → null */
function formatDuration(totalSeconds: number | null): string | null {
  if (totalSeconds === null) return null;
  if (totalSeconds < 60) return `${totalSeconds} dtk`;
  const days = Math.floor(totalSeconds / 86400);
  const h = Math.floor((totalSeconds % 86400) / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const sec = totalSeconds % 60;
  if (days > 0) return `${days} hari ${h} jam`;
  if (h > 0) return `${h} jam ${m} mnt`;
  return `${m} mnt ${sec} dtk`;
}

export const analyticsRoutes = new Elysia({ prefix: '/analytics' })
  .use(authPlugin)
  .get('/sla', async ({ user, set, query }) => {
    if (!user) {
      set.status = 401;
      return { success: false, error: 'Unauthorized' };
    }

    // The report lists every agent (with e-mail) — leads only, like the menu
    if (!['ADMINISTRATOR', 'SUPERVISOR', 'SUPER_ADMIN'].includes(user.role)) {
      set.status = 403;
      return { success: false, error: 'Laporan hanya untuk Supervisor dan Administrator' };
    }

    const d = parseInt(String((query as any)?.days || ''), 10);
    const days = Number.isFinite(d) && d > 0 && d <= 3650 ? d : null;
    const data = await AnalyticsService.getSlaMetrics(user.orgId, days);
    return { success: true, days, ...data };
  });
