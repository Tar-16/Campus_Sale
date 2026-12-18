/** Chat, notifications, reviews, reports and moderation. Mirrors the API's shapes. */

export interface Rating {
  /** One decimal place; null when there are no reviews yet. */
  average: number | null;
  count: number;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  kind: 'ORDER' | 'LISTING';
  orderId: string | null;
  listing: { id: string; title: string; coverImageUrl: string | null };
  buyer: { id: string; name: string };
  seller: { id: string; name: string };
  otherParty: { id: string; name: string };
  viewerRole: 'buyer' | 'seller';
  lastMessage: Message | null;
  createdAt: string;
}

export type NotificationType = 'ORDER_STATUS' | 'NEW_MESSAGE' | 'DISPUTE';

export interface AppNotification {
  id: string;
  type: NotificationType;
  body: string;
  link: string;
  orderId: string | null;
  conversationId: string | null;
  read: boolean;
  createdAt: string;
}

export interface Review {
  id: string;
  orderId: string;
  rating: number;
  text: string;
  createdAt: string;
  reviewer: { id: string; name: string };
  revieweeId: string;
  revieweeRole: 'BUYER' | 'SELLER';
  listingTitle: string;
}

export type ReportReason =
  'SPAM' | 'SCAM' | 'PROHIBITED_ITEM' | 'HARASSMENT' | 'OFFENSIVE' | 'OTHER';

export const REPORT_REASONS: Record<ReportReason, string> = {
  SCAM: 'Scam or fraud',
  PROHIBITED_ITEM: 'Prohibited item',
  SPAM: 'Spam or duplicate',
  HARASSMENT: 'Harassment',
  OFFENSIVE: 'Offensive content',
  OTHER: 'Something else',
};

export interface AdminReport {
  id: string;
  targetType: 'LISTING' | 'USER';
  reason: ReportReason;
  details: string;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
  createdAt: string;
  resolvedAt: string | null;
  reporter: { id: string; name: string };
  listing: {
    id: string;
    title: string;
    hidden: boolean;
    seller: { id: string; name: string };
  } | null;
  user: { id: string; name: string; email: string; banned: boolean } | null;
}

export interface ModerationState {
  hiddenListings: {
    id: string;
    title: string;
    seller: { id: string; name: string };
    hiddenAt: string;
    reason: string | null;
  }[];
  bannedUsers: {
    id: string;
    name: string;
    email: string;
    bannedAt: string;
    reason: string | null;
  }[];
}

/** "★ 4.5 (12)", or "No reviews yet". */
export function formatRating(r: Rating): string {
  if (r.count === 0 || r.average === null) return 'No reviews yet';
  return `★ ${r.average.toFixed(1)} (${r.count})`;
}

/** "14:05" today, "3 Jan, 14:05" otherwise. */
export function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString('en-IN', {
    ...(today ? {} : { day: 'numeric', month: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Messages the server refused, in words a person can act on. */
export function chatErrorMessage(code: string): string {
  switch (code) {
    case 'rate_limited':
      return 'You are sending messages too quickly. Wait a few seconds.';
    case 'message_too_long':
      return 'That message is too long.';
    case 'message_empty':
      return 'Type a message first.';
    case 'account_banned':
      return 'Your account has been suspended.';
    default:
      return 'Could not send. Try again.';
  }
}
