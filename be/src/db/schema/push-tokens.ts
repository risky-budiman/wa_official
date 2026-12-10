// ===========================================
// Schema: push_tokens (FCM device tokens of the mobile app)
// ===========================================

import { mysqlTable, varchar, datetime, index } from 'drizzle-orm/mysql-core';
import { sql } from 'drizzle-orm';

export const pushTokens = mysqlTable(
  'push_tokens',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    organizationId: varchar('organization_id', { length: 36 }).notNull(),
    // FCM registration tokens are ~160-200 chars; one device = one row
    token: varchar('token', { length: 512 }).notNull().unique(),
    platform: varchar('platform', { length: 16 }).notNull().default('android'),
    createdAt: datetime('created_at').default(sql`CURRENT_TIMESTAMP`).notNull(),
    updatedAt: datetime('updated_at').default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`).notNull(),
  },
  (t) => ({ byUser: index('idx_push_user').on(t.userId) })
);

export type PushToken = typeof pushTokens.$inferSelect;
