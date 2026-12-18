/** Order types and labels. Mirrors the API (apps/api/src/orders). */

import { formatDateTime, formatPrice } from './listings';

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
  paid_held: { label: 'Held in escrow', tone: 'brand' },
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

/** The same line for an admin, who is not a side of the order. */
function adminNextStep(order: Order): string {
  const { buyer, seller, listing } = order;
  switch (order.status) {
    case 'pending_payment':
      return `Waiting for ${buyer.name} to pay.`;
    case 'paid_held':
      return `The money is held until ${seller.name} enters ${buyer.name}'s handover code.`;
    case 'reserved':
      return `${buyer.name} and ${seller.name} meet at ${listing.location}; both have to confirm.`;
    case 'completed':
      return order.paymentMode === 'CASH'
        ? 'Both sides confirmed the meetup.'
        : `This order is complete and ${seller.name} has been paid.`;
    default:
      return nextStep({ ...order, viewerRole: 'buyer' });
  }
}

/** One line on what happens next, from the viewer's side. */
export function nextStep(order: Order): string {
  if (order.viewerRole === 'admin') return adminNextStep(order);
  const other = order.viewerRole === 'buyer' ? order.seller.name : order.buyer.name;
  const deadline = order.expiresAt ? formatDateTime(order.expiresAt) : null;
  switch (order.status) {
    case 'pending_payment':
      return order.viewerRole === 'buyer'
        ? `Pay by ${deadline} or the reservation lapses.`
        : `Waiting for ${other} to pay (until ${deadline}).`;
    case 'paid_held':
      return order.viewerRole === 'buyer'
        ? `Meet ${other} at ${order.listing.location}, check the item, then show your handover code. The money is held until you do.`
        : `${other} has paid; the money is held for you. Meet at ${order.listing.location} and enter their handover code to get paid.`;
    case 'disputed':
      return 'A dispute is open. An admin will decide whether to refund or release the money.';
    case 'reserved': {
      const mine = order.viewerRole === 'buyer' ? order.buyerConfirmedAt : order.sellerConfirmedAt;
      const theirs =
        order.viewerRole === 'buyer' ? order.sellerConfirmedAt : order.buyerConfirmedAt;
      if (mine && !theirs) return `You confirmed. Waiting for ${other} to confirm too.`;
      if (theirs && !mine) return `${other} confirmed the meetup. Confirm once you have met.`;
      return `Meet ${other} at ${order.listing.location} and pay in cash by ${deadline}.`;
    }
    case 'completed':
      if (order.paymentMode === 'CASH') return 'You both confirmed the meetup.';
      return order.viewerRole === 'buyer'
        ? 'This order is complete and the seller has been paid.'
        : 'This order is complete and the payment has been released to you.';
    case 'refunded':
      return 'The buyer got the full amount back.';
    case 'expired':
      return 'Nobody was charged: the payment did not arrive in time.';
    case 'cancelled':
      return 'This order was cancelled before any money moved.';
    case 'no_show':
      return 'The meetup was not confirmed in time, so the reservation lapsed.';
  }
}

export interface ProgressStep {
  label: string;
  note?: string;
  /** `ended` is a stop short of the goal: refunded, expired, cancelled. */
  state: 'done' | 'current' | 'todo' | 'ended';
}

/** The order's way from payment to payout (or to wherever it stopped). */
export function orderProgress(order: Order): ProgressStep[] {
  const price = formatPrice(order.amountPaise);
  const isBuyer = order.viewerRole === 'buyer';
  const isSeller = order.viewerRole === 'seller';
  const ordered = `Ordered ${formatDateTime(order.createdAt)}`;

  const paid: ProgressStep = { label: 'Paid', note: ordered, state: 'done' };
  const held: ProgressStep = { label: 'Held in escrow', note: `${price} held`, state: 'done' };
  const handedOver: ProgressStep = {
    label: 'Handed over',
    note: isBuyer
      ? 'Seller enters your code'
      : isSeller
        ? "You enter the buyer's code"
        : "Seller enters the buyer's code",
    state: 'todo',
  };
  const released: ProgressStep = {
    label: 'Released',
    note: isSeller ? 'Money goes to you' : 'Money goes to the seller',
    state: 'todo',
  };
  const placed: ProgressStep = {
    label: order.paymentMode === 'CASH' ? 'Reserved' : 'Ordered',
    note: formatDateTime(order.createdAt),
    state: 'done',
  };

  switch (order.status) {
    case 'pending_payment':
      return [
        {
          label: 'Payment due',
          note: order.expiresAt ? `By ${formatDateTime(order.expiresAt)}` : undefined,
          state: 'current',
        },
        { ...held, note: 'We hold the money', state: 'todo' },
        handedOver,
        released,
      ];
    case 'paid_held':
      return [
        paid,
        { ...held, note: `Now · ${price} safe with us`, state: 'current' },
        handedOver,
        released,
      ];
    case 'disputed':
      return [
        paid,
        held,
        { label: 'Disputed', note: 'An admin is looking into it', state: 'current' },
        { label: 'Decision', note: 'Refund or release', state: 'todo' },
      ];
    case 'completed':
      if (order.paymentMode === 'CASH') {
        return [placed, { label: 'Met and paid', note: 'Both sides confirmed', state: 'done' }];
      }
      return [
        paid,
        held,
        { ...handedOver, note: undefined, state: 'done' },
        {
          ...released,
          note: isSeller ? `${price} went to you` : `${price} went to the seller`,
          state: 'done',
        },
      ];
    case 'refunded':
      return [
        paid,
        held,
        { label: 'Refunded', note: `${price} went back to the buyer`, state: 'ended' },
      ];
    case 'expired':
      return [placed, { label: 'Expired', note: 'Nobody was charged', state: 'ended' }];
    case 'cancelled':
      return [placed, { label: 'Cancelled', note: 'No money moved', state: 'ended' }];
    case 'reserved':
      return [
        placed,
        { label: 'Meet and pay', note: `${price} in cash`, state: 'current' },
        { label: 'Confirmed', note: 'Both sides say it happened', state: 'todo' },
      ];
    case 'no_show':
      return [placed, { label: 'No-show', note: 'The reservation lapsed', state: 'ended' }];
  }
}
