import type { Notification } from '../generated/prisma/client.js';
import type { NotificationType } from '../generated/prisma/enums.js';

export interface PublicNotification {
  id: string;
  type: NotificationType;
  body: string;
  link: string;
  orderId: string | null;
  conversationId: string | null;
  read: boolean;
  createdAt: string;
}

export function serializeNotification(n: Notification): PublicNotification {
  return {
    id: n.id,
    type: n.type,
    body: n.body,
    link: n.link,
    orderId: n.orderId,
    conversationId: n.conversationId,
    read: n.readAt !== null,
    createdAt: n.createdAt.toISOString(),
  };
}
