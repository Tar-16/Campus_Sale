import type { Config } from '../config.js';
import { HttpError } from '../lib/httpError.js';
import { MockPaymentProvider } from './mock/provider.js';

// The seam between our escrow logic and whoever actually moves the money.
//
// Everything provider-specific (how a checkout is opened, how its result and
// webhooks are signed, how a refund is requested) lives behind this interface.
// The order state machine, the ledger and webhook dedupe only ever see the
// normalised types below, so swapping the mock for Razorpay is one new class
// plus one line in createPaymentProvider (see docs/adr/0002-payments-and-escrow.md).

/** What a provider tells us happened to one payment attempt. */
export interface PaymentResult {
  providerPaymentId: string;
  status: 'captured' | 'failed';
  /** What the provider says it charged, in paise. Checked against our record. */
  amountPaise: number;
}

/** A webhook whose signature checked out. */
export interface VerifiedWebhook {
  /** The provider's unique event id: the dedupe key in webhook_events. */
  eventId: string;
  eventType: string;
  /** Null for event types we do not act on; they are stored and acknowledged. */
  result: PaymentResult | null;
  /** The parsed body, stored as received. */
  payload: Record<string, unknown>;
}

export interface CreatedPayment {
  providerPaymentId: string;
  /** Where the buyer completes the payment. */
  checkoutUrl: string;
}

export interface PaymentProvider {
  /** Stored on every payment and webhook row, e.g. "mock" or "razorpay". */
  readonly name: string;

  /**
   * Opens a payment attempt for `order`. Must be idempotent on
   * `idempotencyKey`: calling twice with the same key returns the same attempt.
   */
  createPayment(
    order: { id: string; amountPaise: number },
    idempotencyKey: string,
  ): Promise<CreatedPayment>;

  /**
   * Verifies the signed result the buyer's browser brings back from checkout.
   * Throws `invalid_signature` (400) unless it was signed by the provider.
   */
  verifyCheckoutResult(payload: unknown): PaymentResult;

  /**
   * Verifies a webhook against the EXACT bytes received (a re-serialised JSON
   * body would not match the signature). Throws `invalid_signature` (400).
   */
  verifyWebhook(rawBody: Buffer, signature: string | undefined): VerifiedWebhook;

  /** Returns `amountPaise` of a captured payment to the buyer. Idempotent per payment. */
  refund(providerPaymentId: string, amountPaise: number): Promise<{ providerRefundId: string }>;
}

export const invalidSignature = () => new HttpError('invalid_signature', 400);

/** The provider named by PAYMENT_PROVIDER. Fails at startup for one that does not exist yet. */
export function createPaymentProvider(config: Config): PaymentProvider {
  switch (config.payments.provider) {
    case 'mock':
      return new MockPaymentProvider(config.payments.mockWebhookSecret, config.webOrigin);
    case 'razorpay':
      // Deferred (docs/DEFERRED.md): add RazorpayProvider implementing PaymentProvider.
      throw new Error('PAYMENT_PROVIDER=razorpay is not implemented yet; see docs/DEFERRED.md');
  }
}
