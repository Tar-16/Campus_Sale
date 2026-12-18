/** Payment, escrow and earnings types. Mirrors the API (apps/api/src/payments, escrow). */

import type { Order } from './orders';

export type PaymentStatus = 'created' | 'failed' | 'captured' | 'refund_pending' | 'refunded';

export interface Payment {
  id: string;
  orderId: string;
  status: PaymentStatus;
  amountPaise: number;
  provider: string;
}

/** POST /payments/:orderId */
export interface OpenedPayment {
  payment: Payment;
  checkout: { provider: string; url: string };
}

/** The signed result a provider's checkout hands back; opaque to the web app. */
export type CheckoutResult = unknown;

export type ApplyOutcome =
  'captured' | 'already_captured' | 'refunded' | 'already_refunded' | 'failed' | 'ignored';

export interface AppliedPayment {
  outcome: ApplyOutcome;
  payment: Payment;
  order: Order;
}

/** What the mock provider's hosted page shows. */
export interface MockCheckout {
  providerPaymentId: string;
  orderId: string;
  amountPaise: number;
  status: PaymentStatus;
  listingTitle: string;
  orderStatus: Order['status'];
  orderExpiresAt: string | null;
}

export interface Earnings {
  releasedPaise: number;
  heldPaise: number;
  feesPaise: number;
  payoutsSimulated: boolean;
  entries: {
    id: string;
    orderId: string;
    listingTitle: string;
    amountPaise: number;
    createdAt: string;
  }[];
}

export interface Dispute {
  order: {
    id: string;
    amountPaise: number;
    listing: { id: string; title: string };
    buyer: { id: string; name: string };
    seller: { id: string; name: string };
  };
  reason: string | null;
  raisedAt: string | null;
}

/** Human text for the API's payment and escrow error codes. */
export function paymentErrorMessage(code: string, body: Record<string, unknown> = {}): string {
  switch (code) {
    case 'order_not_payable':
      return 'This order is no longer waiting for payment.';
    case 'order_expired':
      return 'The reservation has lapsed, so this order can no longer be paid.';
    case 'invalid_signature':
      return 'The payment result could not be verified. Nothing was charged to this order.';
    case 'wrong_handover_code': {
      const left = typeof body['attemptsLeft'] === 'number' ? body['attemptsLeft'] : null;
      return left === 0
        ? 'That code is wrong, and it is now locked. Ask the buyer to show a new code.'
        : `That code is wrong.${left === null ? '' : ` ${left} ${left === 1 ? 'try' : 'tries'} left.`}`;
    }
    case 'handover_locked':
      return 'Too many wrong codes. Ask the buyer to show a new code.';
    case 'handover_code_not_issued':
      return 'The buyer has not shown a code yet. Ask them to open the order and show it.';
    case 'handover_not_open':
      return 'This order is not waiting for a handover any more.';
    case 'dispute_window_closed':
      return 'The dispute window for this order has closed.';
    case 'invalid_request':
      return 'Please check what you entered.';
    default:
      return 'Something went wrong. Please try again.';
  }
}
