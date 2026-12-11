// ===========================================
// Conversation Types & DTOs
// ===========================================

import type { ConversationStatus } from '../../db/schema/conversations';

export interface GetConversationsQuery {
  status?: ConversationStatus;
  limit?: number;
  offset?: number;
  search?: string;
  /** Only conversations that are not RESOLVED (monitoring) */
  activeOnly?: boolean;
  /** Inbox list: all unfinished chats + one page (limit/offset) of finished ones */
  inbox?: boolean;
  /** Only chats assigned to the caller or where they collaborate */
  mine?: boolean;
}

export interface AssignConversationBody {
  assignedUserId: string;
  teamId?: string;
}

export interface UpdateConversationStatusBody {
  status: ConversationStatus;
}
