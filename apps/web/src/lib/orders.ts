/** Order types and labels. Mirrors the API (apps/api/src/orders). */

export type PaymentMode = 'ESCROW' | 'CASH';
export type OrderTab = 'buying' | 'selling';

export type OrderStatus =
  | 'pending_payment'
  | 'paid_held'
  | 'disputed'
  | 'reserved'
  | 'completed'
  | 'refunded'
  | 'expired'
  | 'cancelled'
  | 'no_show';

export type OrderEvent =
  | 'payment_captured'
  | 'payment_timeout'
  | 'confirm_handover'
  | 'raise_dispute'
  | 'auto_release'
  | 'admin_refund'
  | 'admin_release'
  | 'confirm_meetup'
  | 'no_show'
  | 'cancel';

export interface Order {
  id: string;
  status: OrderStatus;
  paymentMode: PaymentMode;
  amountPaise: number;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  disputeDeadlineAt: string | null;
  buyerConfirmedAt: string | null;
  sellerConfirmedAt: string | null;
  listing: {
    id: string;
    title: string;
    location: string;
    categorySlug: string;
    coverImageUrl: string | null;
  };
  buyer: { id: string; name: string };
  seller: { id: string; name: string };
  viewerRole: 'buyer' | 'seller' | 'admin';
  /**
   * What the signed-in user may do right now, decided by the API's state
   * machine. The UI renders exactly these and never works it out itself.
   */
  allowedEvents: OrderEvent[];
}

type Tone = 'neutral' | 'brand' | 'warn' | 'good' | 'bad';

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  pending_payment: { label: 'Awaiting payment', tone: 'warn' },
  paid_held: { label: 'Paid, held in escrow', tone: 'brand' },
  disputed: { label: 'Disputed', tone: 'bad' },
  reserved: { label: 'Reserved for cash meetup', tone: 'brand' },
  completed: { label: 'Completed', tone: 'good' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  no_show: { label: 'No-show', tone: 'neutral' },
};

/**
 * Button text for the events a user can trigger with one click. System events
 * never show; the handover code and disputes need input, so they live on the
 * order page (ORDER_PAGE_EVENTS) instead of being buttons on the card.
 */
export const EVENT_LABELS: Partial<Record<OrderEvent, string>> = {
  confirm_meetup: 'Confirm meetup happened',
  cancel: 'Cancel order',
  admin_refund: 'Refund buyer',
  admin_release: 'Release to seller',
};

/** Events that end the deal, which get a confirmation prompt and a danger style. */
export const DESTRUCTIVE_EVENTS: OrderEvent[] = ['cancel', 'admin_refund'];

/** Events handled on the order page, because they need a code or a reason. */
export const ORDER_PAGE_EVENTS: OrderEvent[] = ['confirm_handover', 'raise_dispute'];

/** Human text for the API's order error codes. */
export function orderErrorMessage(code: string): string {
  switch (code) {
    case 'listing_unavailable':
      return 'Someone else has just reserved this item. It may come back if their order lapses.';
    case 'cannot_buy_own_listing':
      return 'You cannot buy your own listing.';
    case 'cash_not_enabled':
      return 'The seller does not accept cash for this item.';
    case 'cash_disclaimer_required':
      return 'Tick the box to confirm you understand how cash orders work.';
    case 'illegal_transition':
    case 'actor_not_allowed':
      return 'That action is no longer available. The order has probably changed; refreshing.';
    case 'already_confirmed':
      return 'You have already confirmed.';
    case 'handover_in_progress':
      return 'The handover has started, so this order can no longer be cancelled.';
    default:
      return 'Something went wrong. Please try again.';
  }
}
