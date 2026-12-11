// ===========================================
// Message Types & DTOs
// ===========================================

export interface SendMessageBody {
  conversationId: string;
  messageType?: 'text' | 'image' | 'document' | 'audio' | 'template';
  body: string;
  mediaUrl?: string;
  mediaMimeType?: string;
  /** Original file name for documents (shown to the recipient) */
  filename?: string;
  templateName?: string;
  templateComponents?: any[];
  /** Our message id of the message being answered (sent to WhatsApp as a quoted reply) */
  replyToMessageId?: string;
}

export interface InternalNoteBody {
  conversationId: string;
  body: string;
}

export interface GetMessagesQuery {
  limit?: number;
  offset?: number;
  /** Cursor: only messages older than this one (createdAt ISO + id of the oldest loaded message) */
  before?: string;
  beforeId?: string;
  /** Look without reading: leave the customer's messages unread (supervisor monitoring) */
  peek?: boolean;
}
