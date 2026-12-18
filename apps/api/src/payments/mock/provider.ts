import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  type CreatedPayment,
  type PaymentProvider,
  type PaymentResult,
  type VerifiedWebhook,
  invalidSignature,
} from '../provider.js';
import { verifySignature } from './signing.js';

// The adapter for the fake provider. It is the class Razorpay replaces: it
// knows the mock's payload formats and signing scheme and nothing else. The fake
// provider's own side (its hosted page and its webhook sender) is MockGateway.

export const MOCK_SIGNATURE_HEADER = 'x-mock-signature';

const resultSchema = z.object({
  providerPaymentId: z.string().min(1),
  status: z.enum(['captured', 'failed']),
  amountPaise: z.number().int().positive(),
});

/** What the mock checkout hands back to the browser: a payload and its signature. */
const checkoutResultSchema = z.object({ payload: z.string().min(1), signature: z.string() });

const webhookSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.unknown(),
});

export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock';
  /** Every refund requested, for tests and the dev console. */
  readonly refunds: { providerPaymentId: string; amountPaise: number }[] = [];
  /** Tests flip this to see a refund wait in refund_pending and be retried. */
  failRefunds = false;

  constructor(
    private readonly secret: string,
    private readonly webOrigin: string,
  ) {}

  async createPayment(_order: { id: string }, idempotencyKey: string): Promise<CreatedPayment> {
    // Derived from the key, so the same key always names the same attempt.
    const providerPaymentId = `mock_pay_${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 24)}`;
    return {
      providerPaymentId,
      checkoutUrl: `${this.webOrigin}/checkout/mock/${providerPaymentId}`,
    };
  }

  verifyCheckoutResult(input: unknown): PaymentResult {
    const parsed = checkoutResultSchema.safeParse(input);
    if (!parsed.success) throw invalidSignature();
    const { payload, signature } = parsed.data;
    if (!verifySignature(this.secret, payload, signature)) throw invalidSignature();
    return parseResult(payload);
  }

  verifyWebhook(rawBody: Buffer, signature: string | undefined): VerifiedWebhook {
    if (!verifySignature(this.secret, rawBody, signature)) throw invalidSignature();
    let body: unknown;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw invalidSignature();
    }
    const event = webhookSchema.safeParse(body);
    if (!event.success) throw invalidSignature();
    const known = event.data.type === 'payment.captured' || event.data.type === 'payment.failed';
    const result = known ? resultSchema.safeParse(event.data.data) : null;
    return {
      eventId: event.data.id,
      eventType: event.data.type,
      result: result?.success ? result.data : null,
      payload: body as Record<string, unknown>,
    };
  }

  async refund(providerPaymentId: string, amountPaise: number) {
    if (this.failRefunds) throw new Error('mock provider: refund failed');
    this.refunds.push({ providerPaymentId, amountPaise });
    // One refund id per payment: asking twice refers to the same refund.
    return { providerRefundId: `mock_rfnd_${providerPaymentId.replace(/^mock_pay_/, '')}` };
  }
}

function parseResult(payload: string): PaymentResult {
  try {
    const result = resultSchema.safeParse(JSON.parse(payload));
    if (result.success) return result.data;
  } catch {
    // fall through: signed but malformed is still not something we act on
  }
  throw invalidSignature();
}
