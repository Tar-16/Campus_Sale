import type { Prisma } from '../generated/prisma/client.js';
import type { ConversationKind } from '../generated/prisma/enums.js';
import type { StorageProvider } from '../storage/provider.js';

export interface PublicMessage {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
}

export function serializeMessage(m: {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: Date;
}): PublicMessage {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
  };
}

export const conversationInclude = {
  buyer: { select: { id: true, name: true } },
  seller: { select: { id: true, name: true } },
  listing: {
    select: {
      id: true,
      title: true,
      images: { select: { storageKey: true }, orderBy: { position: 'asc' }, take: 1 },
    },
  },
  messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
} as const satisfies Prisma.ConversationInclude;

export type ConversationWithRelations = Prisma.ConversationGetPayload<{
  include: typeof conversationInclude;
}>;

export interface PublicConversation {
  id: string;
  kind: ConversationKind;
  orderId: string | null;
  listing: { id: string; title: string; coverImageUrl: string | null };
  buyer: { id: string; name: string };
  seller: { id: string; name: string };
  /** The person the viewer is talking to. */
  otherParty: { id: string; name: string };
  viewerRole: 'buyer' | 'seller';
  lastMessage: PublicMessage | null;
  createdAt: string;
}

export function serializeConversation(
  c: ConversationWithRelations,
  viewerId: string,
  storage: StorageProvider,
): PublicConversation {
  const viewerRole = viewerId === c.buyerId ? 'buyer' : 'seller';
  const cover = c.listing.images[0];
  const last = c.messages[0];
  return {
    id: c.id,
    kind: c.kind,
    orderId: c.orderId,
    listing: {
      id: c.listing.id,
      title: c.listing.title,
      coverImageUrl: cover ? storage.publicUrl(cover.storageKey) : null,
    },
    buyer: c.buyer,
    seller: c.seller,
    otherParty: viewerRole === 'buyer' ? c.seller : c.buyer,
    viewerRole,
    lastMessage: last ? serializeMessage(last) : null,
    createdAt: c.createdAt.toISOString(),
  };
}
