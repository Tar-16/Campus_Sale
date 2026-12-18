import type { PaymentResult } from '../provider.js';
import { MOCK_SIGNATURE_HEADER } from './provider.js';
import { sign } from './signing.js';

// The fake provider's own side: what Razorpay's servers would do. It signs the
// checkout result the browser brings back and sends signed webhooks to our
// endpoint, once at once and once more a little later, the way a real provider
// retries. None of this exists with a real provider; only the mock wires it up.

export interface WebhookDelivery {
  rawBody: string;
  signature: string;
}

/** Delivers a webhook. Production posts it over HTTP; tests record it. */
export interface WebhookDispatcher {
  dispatch(delivery: WebhookDelivery, delaySeconds: number): void;
}

/** Posts to our own /webhooks/payments, as the real provider would. */
export class HttpWebhookDispatcher implements WebhookDispatcher {
  constructor(private readonly url: string) {}

  dispatch(delivery: WebhookDelivery, delaySeconds: number) {
    const send = () =>
      fetch(this.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [MOCK_SIGNATURE_HEADER]: delivery.signature,
        },
        body: delivery.rawBody,
      })
        .then((res) => {
          if (!res.ok) console.error(`mock webhook delivery got HTTP ${res.status}`);
        })
        .catch((e: Error) => console.error('mock webhook delivery failed:', e.message));
    // unref: a pending retry must not keep the process alive on shutdown.
    setTimeout(send, delaySeconds * 1_000).unref();
  }
}

/** Keeps deliveries for a test to replay in whatever order it likes. */
export class RecordingWebhookDispatcher implements WebhookDispatcher {
  readonly deliveries: (WebhookDelivery & { delaySeconds: number })[] = [];
  dispatch(delivery: WebhookDelivery, delaySeconds: number) {
    this.deliveries.push({ ...delivery, delaySeconds });
  }
}

export class MockGateway {
  constructor(
    private readonly secret: string,
    private readonly dispatcher: WebhookDispatcher,
    private readonly retrySeconds: number,
  ) {}

  /**
   * The buyer pressed "Pay (test)" or "Simulate failure" on the mock checkout.
   * Returns the signed result for the browser to bring back to our API, and
   * sends the matching webhook (immediately, then again as a retry).
   */
  complete(result: PaymentResult, orderId: string) {
    const payload = JSON.stringify(result);
    const event = {
      // Same id on the first delivery and the retry: that is what makes it a retry.
      id: `evt_${result.providerPaymentId}_${result.status}`,
      type: result.status === 'captured' ? 'payment.captured' : 'payment.failed',
      createdAt: new Date().toISOString(),
      data: { ...result, orderId },
    };
    const rawBody = JSON.stringify(event);
    const delivery = { rawBody, signature: sign(this.secret, rawBody) };
    this.dispatcher.dispatch(delivery, 0);
    if (this.retrySeconds > 0) this.dispatcher.dispatch(delivery, this.retrySeconds);
    return { payload, signature: sign(this.secret, payload) };
  }
}
