import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runTimeout, sweepOverdueOrders } from '../orders/timeouts.js';
import { createTestApp, createTestDb, login, uniqueEmail } from '../test/helpers.js';
import { balance } from './ledger.js';
import type { WebhookDelivery } from './mock/gateway.js';
import { MOCK_SIGNATURE_HEADER, MockPaymentProvider } from './mock/provider.js';
import { sign } from './mock/signing.js';

// Payments and escrow end to end over HTTP, with the mock provider. Every
// business rule from the phase has a test here; the state machine table itself
// is covered in orders/stateMachine.test.ts.

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
let ctx: ReturnType<typeof createTestApp>;
type Session = { accessToken: string; userId: string };
let seller: Session;
let buyer: Session;
let stranger: Session;
let admin: Session;

const SECRET = 'test-mock-webhook-secret';
const OTHER_CATEGORY = '11111111-0000-4000-8000-000000000006';
const PRICE = 90000;
const auth = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });

async function signIn(role: 'STUDENT' | 'ADMIN' = 'STUDENT'): Promise<Session> {
  const email = uniqueEmail();
  // The role is read into the access token at login, so an admin exists first.
  if (role === 'ADMIN') await db.user.create({ data: { email, name: 'Admin', role } });
  const session = await login(ctx, email);
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  return { accessToken: session.accessToken, userId: user.id };
}

async function escrowOrder(app = ctx) {
  const listing = await db.listing.create({
    data: {
      sellerId: seller.userId,
      categoryId: OTHER_CATEGORY,
      title: 'Mini fridge',
      description: 'Cools fine',
      pricePaise: PRICE,
      condition: 'GOOD',
      location: 'Hostel 3',
    },
  });
  const res = await request(app.app)
    .post('/orders')
    .set(auth(buyer))
    .send({ listingId: listing.id, paymentMode: 'ESCROW' })
    .expect(201);
  return { orderId: res.body.order.id as string, listingId: listing.id };
}

function openPayment(orderId: string, key: string = crypto.randomUUID(), who = buyer, app = ctx) {
  return request(app.app).post(`/payments/${orderId}`).set(auth(who)).set('Idempotency-Key', key);
}

/** Opens a checkout and returns the provider's payment id from its URL. */
async function checkout(orderId: string, app = ctx) {
  const res = await openPayment(orderId, undefined, buyer, app).expect(201);
  return {
    paymentId: res.body.payment.id as string,
    providerPaymentId: (res.body.checkout.url as string).split('/').pop()!,
  };
}

/** Presses a button on the mock checkout; returns the signed result for the browser. */
async function press(providerPaymentId: string, outcome: 'success' | 'failure', app = ctx) {
  const res = await request(app.app)
    .post(`/mock-gateway/payments/${providerPaymentId}/complete`)
    .set(auth(buyer))
    .send({ outcome })
    .expect(200);
  return res.body.result as { payload: string; signature: string };
}

function callback(result: unknown, app = ctx) {
  return request(app.app).post('/payments/checkout-result').set(auth(buyer)).send({ result });
}

function deliver(d: WebhookDelivery, app = ctx) {
  return request(app.app)
    .post('/webhooks/payments')
    .set('Content-Type', 'application/json')
    .set(MOCK_SIGNATURE_HEADER, d.signature)
    .send(d.rawBody);
}

/** The webhook deliveries the mock gateway queued for one payment. */
const deliveriesFor = (providerPaymentId: string, app = ctx) =>
  app.webhooks.deliveries.filter((d) => d.rawBody.includes(providerPaymentId));

async function paidOrder(app = ctx) {
  const o = await escrowOrder(app);
  const p = await checkout(o.orderId, app);
  const res = await callback(await press(p.providerPaymentId, 'success', app), app).expect(200);
  expect(res.body.outcome).toBe('captured');
  return { ...o, ...p };
}

const orderRow = (id: string) => db.order.findUniqueOrThrow({ where: { id } });
const paymentRow = (id: string) => db.payment.findUniqueOrThrow({ where: { id } });
const ledgerFor = (orderId: string) =>
  db.ledgerEntry.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });
const escrowHeld = (orderId: string) => balance(db, 'ESCROW_HELD', { orderId });

/** Debits equal credits in every group touching `orderId`. */
async function expectBalanced(orderId: string) {
  const rows = await ledgerFor(orderId);
  const groups = new Map<string, number>();
  for (const r of rows) {
    const signed = r.direction === 'DEBIT' ? r.amountPaise : -r.amountPaise;
    groups.set(r.groupId, (groups.get(r.groupId) ?? 0) + signed);
  }
  for (const sum of groups.values()) expect(sum).toBe(0);
  return rows;
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  ctx = createTestApp(db);
});
afterAll(async () => {
  await db.$disconnect();
  await close();
});
beforeEach(async () => {
  seller = await signIn();
  buyer = await signIn();
  stranger = await signIn();
  admin = await signIn('ADMIN');
  ctx.provider.refunds.length = 0;
  ctx.provider.failRefunds = false;
  ctx.webhooks.deliveries.length = 0;
  ctx.orderScheduler.scheduled.length = 0;
});

describe('signature verification', () => {
  const provider = new MockPaymentProvider(SECRET, 'http://web.test');
  const payload = JSON.stringify({
    providerPaymentId: 'mock_pay_1',
    status: 'captured',
    amountPaise: 500,
  });
  const event = JSON.stringify({
    id: 'evt_1',
    type: 'payment.captured',
    data: { providerPaymentId: 'mock_pay_1', status: 'captured', amountPaise: 500 },
  });

  it('accepts a checkout result signed with the secret', () => {
    expect(provider.verifyCheckoutResult({ payload, signature: sign(SECRET, payload) })).toEqual({
      providerPaymentId: 'mock_pay_1',
      status: 'captured',
      amountPaise: 500,
    });
  });

  it('rejects a tampered checkout result', () => {
    const tampered = payload.replace('500', '5');
    expect(() =>
      provider.verifyCheckoutResult({ payload: tampered, signature: sign(SECRET, payload) }),
    ).toThrow(expect.objectContaining({ code: 'invalid_signature', status: 400 }));
  });

  it('rejects a checkout result signed with the wrong secret', () => {
    expect(() =>
      provider.verifyCheckoutResult({ payload, signature: sign('some-other-secret!', payload) }),
    ).toThrow(expect.objectContaining({ code: 'invalid_signature' }));
  });

  it('rejects missing or malformed signatures', () => {
    for (const input of [{ payload }, { payload, signature: 'zz' }, null, 'x']) {
      expect(() => provider.verifyCheckoutResult(input)).toThrow(
        expect.objectContaining({ code: 'invalid_signature' }),
      );
    }
  });

  it('accepts a webhook signed over the raw body', () => {
    const v = provider.verifyWebhook(Buffer.from(event), sign(SECRET, event));
    expect(v).toMatchObject({ eventId: 'evt_1', eventType: 'payment.captured' });
    expect(v.result).toMatchObject({ providerPaymentId: 'mock_pay_1', status: 'captured' });
  });

  it('rejects a tampered webhook, the wrong secret and a missing header', () => {
    const tampered = event.replace('500', '50000');
    for (const [body, sig] of [
      [tampered, sign(SECRET, event)],
      [event, sign('some-other-secret!', event)],
      [event, undefined],
    ] as const) {
      expect(() => provider.verifyWebhook(Buffer.from(body), sig)).toThrow(
        expect.objectContaining({ code: 'invalid_signature' }),
      );
    }
  });

  it('a re-serialised body fails: the signature covers the exact bytes', () => {
    const reformatted = JSON.stringify(JSON.parse(event), null, 2);
    expect(() => provider.verifyWebhook(Buffer.from(reformatted), sign(SECRET, event))).toThrow(
      expect.objectContaining({ code: 'invalid_signature' }),
    );
  });

  it('the webhook endpoint answers 400 to a bad signature and stores nothing', async () => {
    const before = await db.webhookEvent.count();
    const res = await deliver({ rawBody: event, signature: sign('some-other-secret!', event) });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_signature');
    expect(await db.webhookEvent.count()).toBe(before);
  });

  it('the checkout callback refuses a tampered result and leaves the order unpaid', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    const result = await press(p.providerPaymentId, 'success');
    const forged = {
      payload: result.payload.replace('captured', 'captured '),
      signature: result.signature,
    };
    expect((await callback(forged)).status).toBe(400);
    expect((await orderRow(o.orderId)).status).toBe('pending_payment');
  });
});

describe('POST /payments/:orderId', () => {
  it('needs an Idempotency-Key', async () => {
    const o = await escrowOrder();
    const res = await request(ctx.app).post(`/payments/${o.orderId}`).set(auth(buyer)).expect(400);
    expect(res.body.error).toBe('idempotency_key_required');
  });

  it('is idempotent on the key: same payment, same checkout, one row', async () => {
    const o = await escrowOrder();
    const key = crypto.randomUUID();
    const first = await openPayment(o.orderId, key).expect(201);
    const again = await openPayment(o.orderId, key).expect(200);
    expect(again.body).toEqual(first.body);
    expect(first.body.checkout).toMatchObject({ provider: 'mock' });
    expect(first.body.checkout.url).toMatch(/^http:\/\/localhost:5173\/checkout\/mock\/mock_pay_/);
    expect(first.body.payment).toMatchObject({ status: 'created', amountPaise: PRICE });
    expect(await db.payment.count({ where: { orderId: o.orderId } })).toBe(1);
  });

  it('refuses a key already used for another order', async () => {
    const a = await escrowOrder();
    const b = await escrowOrder();
    const key = crypto.randomUUID();
    await openPayment(a.orderId, key).expect(201);
    const res = await openPayment(b.orderId, key).expect(422);
    expect(res.body.error).toBe('idempotency_key_reused');
  });

  it('only the buyer can pay', async () => {
    const o = await escrowOrder();
    await openPayment(o.orderId, undefined, seller).expect(404);
    await openPayment(o.orderId, undefined, stranger).expect(404);
  });

  it('refuses an order that is not awaiting payment, or is past its deadline', async () => {
    const paid = await paidOrder();
    expect((await openPayment(paid.orderId).expect(409)).body.error).toBe('order_not_payable');

    const late = await escrowOrder();
    await db.order.update({
      where: { id: late.orderId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await openPayment(late.orderId).expect(409)).body.error).toBe('order_expired');
  });

  it('the mock checkout shows the amount to the buyer only', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    const res = await request(ctx.app)
      .get(`/mock-gateway/payments/${p.providerPaymentId}`)
      .set(auth(buyer))
      .expect(200);
    expect(res.body.payment).toMatchObject({ amountPaise: PRICE, listingTitle: 'Mini fridge' });
    await request(ctx.app)
      .get(`/mock-gateway/payments/${p.providerPaymentId}`)
      .set(auth(stranger))
      .expect(404);
  });
});

describe('capture', () => {
  it('a verified result moves the order to paid_held, holds the money and schedules auto-release', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    const res = await callback(await press(p.providerPaymentId, 'success')).expect(200);
    expect(res.body).toMatchObject({ outcome: 'captured', order: { status: 'paid_held' } });

    const order = await orderRow(o.orderId);
    expect(order.status).toBe('paid_held');
    expect((await paymentRow(p.paymentId)).status).toBe('captured');
    const rows = await expectBalanced(o.orderId);
    expect(rows.map((r) => [r.entryType, r.account, r.direction, r.amountPaise])).toEqual([
      ['PAYMENT_CAPTURED', 'BUYER', 'DEBIT', PRICE],
      ['PAYMENT_CAPTURED', 'ESCROW_HELD', 'CREDIT', PRICE],
    ]);
    expect(await escrowHeld(o.orderId)).toBe(PRICE);
    expect(ctx.orderScheduler.scheduled).toContainEqual({
      kind: 'auto_release',
      orderId: o.orderId,
      runAt: order.disputeDeadlineAt,
    });
    const audit = await db.auditLog.findFirstOrThrow({
      where: { orderId: o.orderId, event: 'payment_captured' },
    });
    expect(audit).toMatchObject({ actorType: 'system', toStatus: 'paid_held' });
  });

  it('the mock sends the signed webhook twice, the second as a delayed retry with the same event id', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    await press(p.providerPaymentId, 'success');
    const sent = deliveriesFor(p.providerPaymentId);
    expect(sent.map((d) => d.delaySeconds)).toEqual([0, 5]);
    expect(sent[0]!.rawBody).toBe(sent[1]!.rawBody);
    expect(sent[0]!.signature).toBe(sign(SECRET, sent[0]!.rawBody));
  });

  it('a webhook alone confirms the payment', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    await press(p.providerPaymentId, 'success');
    const res = await deliver(deliveriesFor(p.providerPaymentId)[0]!).expect(200);
    expect(res.body).toMatchObject({ duplicate: false, outcome: { outcome: 'captured' } });
    expect((await orderRow(o.orderId)).status).toBe('paid_held');
  });

  it('webhook replay is a no-op: one event row, one capture', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    await press(p.providerPaymentId, 'success');
    const [first, retry] = deliveriesFor(p.providerPaymentId);
    await deliver(first!).expect(200);
    for (const d of [retry!, first!, first!]) {
      const res = await deliver(d).expect(200);
      expect(res.body.duplicate).toBe(true);
    }
    expect(await db.webhookEvent.count({ where: { orderId: o.orderId } })).toBe(1);
    expect(await ledgerFor(o.orderId)).toHaveLength(2);
    expect(
      await db.auditLog.count({ where: { orderId: o.orderId, event: 'payment_captured' } }),
    ).toBe(1);
  });

  it.each([
    ['callback then webhook', ['callback', 'webhook', 'webhook']],
    ['webhook then callback', ['webhook', 'callback', 'webhook']],
    ['webhook, retry, then callback twice', ['webhook', 'webhook', 'callback', 'callback']],
  ])('callback and webhook in any order (%s) capture exactly once', async (_name, sequence) => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    const result = await press(p.providerPaymentId, 'success');
    const [hook, retry] = deliveriesFor(p.providerPaymentId);
    let hooks = 0;
    for (const step of sequence) {
      if (step === 'callback') await callback(result).expect(200);
      else await deliver(hooks++ === 0 ? hook! : retry!).expect(200);
    }
    expect((await orderRow(o.orderId)).status).toBe('paid_held');
    expect(await ledgerFor(o.orderId)).toHaveLength(2);
    expect(await escrowHeld(o.orderId)).toBe(PRICE);
    expect(ctx.provider.refunds).toEqual([]);
  });

  it('callback and webhooks arriving at the same time capture exactly once', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    const result = await press(p.providerPaymentId, 'success');
    const [hook, retry] = deliveriesFor(p.providerPaymentId);
    const responses = await Promise.all([
      callback(result),
      deliver(hook!),
      callback(result),
      deliver(retry!),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const outcomes = responses
      .map((r) => r.body.outcome?.outcome ?? r.body.outcome)
      .filter(Boolean);
    expect(outcomes.filter((x) => x === 'captured')).toHaveLength(1);
    expect((await orderRow(o.orderId)).status).toBe('paid_held');
    expect(await ledgerFor(o.orderId)).toHaveLength(2);
    expect(ctx.provider.refunds).toEqual([]);
  });

  it('a signed result whose amount differs from the payment is refused', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    const payload = JSON.stringify({
      providerPaymentId: p.providerPaymentId,
      status: 'captured',
      amountPaise: 100,
    });
    const res = await callback({ payload, signature: sign(SECRET, payload) }).expect(400);
    expect(res.body.error).toBe('amount_mismatch');
    expect((await orderRow(o.orderId)).status).toBe('pending_payment');
  });
});

describe('failed payment, then retry', () => {
  it('a failure leaves the order awaiting payment; a new attempt can pay it', async () => {
    const o = await escrowOrder();
    const first = await checkout(o.orderId);
    const failed = await callback(await press(first.providerPaymentId, 'failure')).expect(200);
    expect(failed.body.outcome).toBe('failed');
    expect(failed.body.order.status).toBe('pending_payment');
    expect((await paymentRow(first.paymentId)).status).toBe('failed');
    // The failure webhook changes nothing further.
    await deliver(deliveriesFor(first.providerPaymentId)[0]!).expect(200);
    expect((await orderRow(o.orderId)).status).toBe('pending_payment');
    expect(await ledgerFor(o.orderId)).toEqual([]);

    const second = await checkout(o.orderId);
    expect(second.paymentId).not.toBe(first.paymentId);
    const paid = await callback(await press(second.providerPaymentId, 'success')).expect(200);
    expect(paid.body.outcome).toBe('captured');
    expect((await orderRow(o.orderId)).status).toBe('paid_held');
    expect((await paymentRow(first.paymentId)).status).toBe('failed');
  });

  it('a late failure report never undoes a capture', async () => {
    const o = await paidOrder();
    const payload = JSON.stringify({
      providerPaymentId: o.providerPaymentId,
      status: 'failed',
      amountPaise: PRICE,
    });
    const res = await callback({ payload, signature: sign(SECRET, payload) }).expect(200);
    expect(res.body.outcome).toBe('ignored');
    expect((await paymentRow(o.paymentId)).status).toBe('captured');
    expect((await orderRow(o.orderId)).status).toBe('paid_held');
  });
});

describe('money that arrives when the order cannot take it', () => {
  it('a payment after the order expired is refunded, not applied', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    await db.order.update({
      where: { id: o.orderId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await runTimeout({ db, config: ctx.config }, 'payment_timeout', o.orderId)).toBe(
      'applied',
    );

    const res = await callback(await press(p.providerPaymentId, 'success')).expect(200);
    expect(res.body.outcome).toBe('refunded');
    expect((await orderRow(o.orderId)).status).toBe('expired');
    expect(await db.listing.findUniqueOrThrow({ where: { id: o.listingId } })).toMatchObject({
      status: 'ACTIVE',
    });

    const payment = await paymentRow(p.paymentId);
    expect(payment).toMatchObject({ status: 'refunded', providerRefundId: expect.any(String) });
    expect(ctx.provider.refunds).toEqual([
      { providerPaymentId: p.providerPaymentId, amountPaise: PRICE },
    ]);

    // The ledger shows the money came in and went back out.
    const rows = await expectBalanced(o.orderId);
    expect(rows.map((r) => r.entryType)).toEqual([
      'PAYMENT_CAPTURED',
      'PAYMENT_CAPTURED',
      'REFUND_TO_BUYER',
      'REFUND_TO_BUYER',
    ]);
    expect(await escrowHeld(o.orderId)).toBe(0);
    expect(
      await db.auditLog.count({
        where: { orderId: o.orderId, event: 'unapplied_payment_refunded' },
      }),
    ).toBe(1);

    // The webhooks for it afterwards change nothing and refund nothing twice.
    for (const d of deliveriesFor(p.providerPaymentId)) await deliver(d).expect(200);
    expect(await ledgerFor(o.orderId)).toHaveLength(4);
    expect(ctx.provider.refunds).toHaveLength(1);
  });

  it('a second checkout paid for an order that is already paid is refunded', async () => {
    const o = await escrowOrder();
    const a = await checkout(o.orderId);
    const b = await checkout(o.orderId);
    const resultA = await press(a.providerPaymentId, 'success');
    const resultB = await press(b.providerPaymentId, 'success');
    expect((await callback(resultA).expect(200)).body.outcome).toBe('captured');
    expect((await callback(resultB).expect(200)).body.outcome).toBe('refunded');
    expect((await paymentRow(a.paymentId)).status).toBe('captured');
    expect((await paymentRow(b.paymentId)).status).toBe('refunded');
    await expectBalanced(o.orderId);
    expect(await escrowHeld(o.orderId)).toBe(PRICE);
  });

  it('a payment for an order the buyer cancelled is refunded', async () => {
    const o = await escrowOrder();
    const p = await checkout(o.orderId);
    await request(ctx.app)
      .post(`/orders/${o.orderId}/events`)
      .set(auth(buyer))
      .send({ event: 'cancel' })
      .expect(200);
    const hook =
      (await press(p.providerPaymentId, 'success'), deliveriesFor(p.providerPaymentId)[0]!);
    const res = await deliver(hook).expect(200);
    expect(res.body.outcome.outcome).toBe('refunded');
    expect((await orderRow(o.orderId)).status).toBe('cancelled');
  });
});

describe('refunds through the provider', () => {
  it.each(['buyer', 'seller'] as const)(
    'cancelling a paid order before handover (%s) refunds it',
    async (who) => {
      const o = await paidOrder();
      const res = await request(ctx.app)
        .post(`/orders/${o.orderId}/events`)
        .set(auth(who === 'buyer' ? buyer : seller))
        .send({ event: 'cancel' })
        .expect(200);
      expect(res.body.order.status).toBe('refunded');
      expect((await paymentRow(o.paymentId)).status).toBe('refunded');
      expect(ctx.provider.refunds).toEqual([
        { providerPaymentId: o.providerPaymentId, amountPaise: PRICE },
      ]);
      const rows = await expectBalanced(o.orderId);
      expect(rows.at(-1)).toMatchObject({
        entryType: 'REFUND_TO_BUYER',
        account: 'BUYER',
        direction: 'CREDIT',
      });
      expect(await escrowHeld(o.orderId)).toBe(0);
      expect((await db.listing.findUniqueOrThrow({ where: { id: o.listingId } })).status).toBe(
        'ACTIVE',
      );
    },
  );

  it('a refund the provider refuses waits in refund_pending and is retried', async () => {
    const o = await paidOrder();
    ctx.provider.failRefunds = true;
    await request(ctx.app)
      .post(`/orders/${o.orderId}/events`)
      .set(auth(buyer))
      .send({ event: 'cancel' })
      .expect(200);
    // The order and the ledger already say refunded; only the provider call is owed.
    expect((await orderRow(o.orderId)).status).toBe('refunded');
    expect((await paymentRow(o.paymentId)).status).toBe('refund_pending');
    expect(await escrowHeld(o.orderId)).toBe(0);

    ctx.provider.failRefunds = false;
    expect(await ctx.payments.processRefunds()).toMatchObject({ refunded: 1 });
    expect((await paymentRow(o.paymentId)).status).toBe('refunded');
    expect(await ctx.payments.processRefunds({ orderId: o.orderId })).toEqual({
      pending: 0,
      refunded: 0,
    });
    expect(ctx.provider.refunds).toHaveLength(1);
  });
});

describe('handover code', () => {
  function issue(orderId: string, who = buyer) {
    return request(ctx.app).post(`/orders/${orderId}/handover-code`).set(auth(who));
  }
  function enter(orderId: string, code: string, who = seller) {
    return request(ctx.app).post(`/orders/${orderId}/handover`).set(auth(who)).send({ code });
  }
  const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  it('the buyer gets a 6-digit code; only its hash is stored', async () => {
    const o = await paidOrder();
    const res = await issue(o.orderId).expect(201);
    expect(res.body).toMatchObject({ code: expect.stringMatching(/^\d{6}$/), maxAttempts: 5 });
    expect(res.headers['cache-control']).toBe('no-store');
    const row = await db.handoverCode.findUniqueOrThrow({ where: { orderId: o.orderId } });
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.codeHash).not.toContain(res.body.code);
  });

  it('only the buyer can get the code, and only while the order is paid_held', async () => {
    const o = await paidOrder();
    expect((await issue(o.orderId, seller).expect(403)).body.error).toBe('only_buyer_has_code');
    await issue(o.orderId, stranger).expect(404);
    const unpaid = await escrowOrder();
    expect((await issue(unpaid.orderId).expect(409)).body.error).toBe('handover_not_open');
  });

  it('the right code completes the order and releases the escrow to the seller', async () => {
    const o = await paidOrder();
    const { code } = (await issue(o.orderId)).body;
    const res = await enter(o.orderId, code).expect(200);
    expect(res.body.order.status).toBe('completed');
    expect((await db.listing.findUniqueOrThrow({ where: { id: o.listingId } })).status).toBe(
      'SOLD',
    );

    const rows = await expectBalanced(o.orderId);
    expect(rows.slice(2).map((r) => [r.entryType, r.account, r.direction, r.amountPaise])).toEqual([
      ['RELEASE_TO_SELLER', 'ESCROW_HELD', 'DEBIT', PRICE],
      ['RELEASE_TO_SELLER', 'SELLER_PAYABLE', 'CREDIT', PRICE],
    ]);
    expect(await escrowHeld(o.orderId)).toBe(0);
    expect(
      (await db.handoverCode.findUniqueOrThrow({ where: { orderId: o.orderId } })).consumedAt,
    ).not.toBeNull();
    const audit = await db.auditLog.findFirstOrThrow({
      where: { orderId: o.orderId, event: 'confirm_handover' },
    });
    expect(audit).toMatchObject({ actorType: 'seller', toStatus: 'completed' });

    const earnings = await request(ctx.app).get('/earnings').set(auth(seller)).expect(200);
    expect(earnings.body).toMatchObject({
      releasedPaise: PRICE,
      heldPaise: 0,
      payoutsSimulated: true,
    });
    expect(earnings.body.entries[0]).toMatchObject({ orderId: o.orderId, amountPaise: PRICE });

    // Done is done.
    expect((await enter(o.orderId, code).expect(409)).body.error).toBe('handover_not_open');
  });

  it('a wrong code costs an attempt; at the limit the code locks until the buyer issues a new one', async () => {
    const o = await paidOrder();
    const { code } = (await issue(o.orderId)).body;
    for (let left = 4; left >= 0; left--) {
      const res = await enter(o.orderId, wrong(code)).expect(400);
      expect(res.body).toEqual({ error: 'wrong_handover_code', attemptsLeft: left });
    }
    // Locked: even the right code is refused now.
    expect((await enter(o.orderId, code).expect(423)).body.error).toBe('handover_locked');
    expect((await orderRow(o.orderId)).status).toBe('paid_held');

    const fresh = (await issue(o.orderId)).body.code;
    if (fresh !== code) {
      // The old code died with the new one.
      expect((await enter(o.orderId, code).expect(400)).body.attemptsLeft).toBe(4);
    }
    expect((await enter(o.orderId, fresh).expect(200)).body.order.status).toBe('completed');
  });

  it('parallel guesses cannot exceed the limit', async () => {
    const o = await paidOrder();
    const { code } = (await issue(o.orderId)).body;
    const results = await Promise.all(
      Array.from({ length: 8 }, () => enter(o.orderId, wrong(code))),
    );
    expect(results.filter((r) => r.status === 400)).toHaveLength(5);
    expect(results.filter((r) => r.status === 423)).toHaveLength(3);
    expect(
      (await db.handoverCode.findUniqueOrThrow({ where: { orderId: o.orderId } })).attempts,
    ).toBe(5);
  });

  it('only the seller can enter it; strangers cannot burn attempts', async () => {
    const o = await paidOrder();
    const { code } = (await issue(o.orderId)).body;
    expect((await enter(o.orderId, code, buyer).expect(403)).body.error).toBe(
      'only_seller_enters_code',
    );
    await enter(o.orderId, wrong(code), stranger).expect(404);
    expect(
      (await db.handoverCode.findUniqueOrThrow({ where: { orderId: o.orderId } })).attempts,
    ).toBe(0);
  });

  it('the generic events endpoint cannot complete an escrow order without the code', async () => {
    const o = await paidOrder();
    const res = await request(ctx.app)
      .post(`/orders/${o.orderId}/events`)
      .set(auth(seller))
      .send({ event: 'confirm_handover' })
      .expect(409);
    expect(res.body.error).toBe('handover_code_required');
    expect((await orderRow(o.orderId)).status).toBe('paid_held');
  });
});

describe('auto-release', () => {
  const tctx = () => ({ db, config: ctx.config });
  const closeWindow = (orderId: string) =>
    db.order.update({
      where: { id: orderId },
      data: { disputeDeadlineAt: new Date(Date.now() - 1000) },
    });

  it('does nothing inside the dispute window', async () => {
    const o = await paidOrder();
    expect(await runTimeout(tctx(), 'auto_release', o.orderId)).toBe('skipped');
    expect((await orderRow(o.orderId)).status).toBe('paid_held');
  });

  it('releases to the seller once the window closes, exactly once', async () => {
    const o = await paidOrder();
    await closeWindow(o.orderId);
    expect(await runTimeout(tctx(), 'auto_release', o.orderId)).toBe('applied');
    expect(await runTimeout(tctx(), 'auto_release', o.orderId)).toBe('skipped');
    expect((await orderRow(o.orderId)).status).toBe('completed');
    const rows = await expectBalanced(o.orderId);
    expect(rows.filter((r) => r.entryType === 'RELEASE_TO_SELLER')).toHaveLength(2);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { orderId: o.orderId, event: 'auto_release' },
    });
    expect(audit.actorType).toBe('system');
  });

  it('the sweep releases an order whose job was lost', async () => {
    const o = await paidOrder();
    await closeWindow(o.orderId);
    const swept = await sweepOverdueOrders(tctx());
    expect(swept.applied).toBeGreaterThanOrEqual(1);
    expect((await orderRow(o.orderId)).status).toBe('completed');
  });

  it('a disputed order is never auto-released', async () => {
    const o = await paidOrder();
    await request(ctx.app)
      .post(`/orders/${o.orderId}/dispute`)
      .set(auth(buyer))
      .send({ reason: 'The fridge does not cool at all.' })
      .expect(200);
    await closeWindow(o.orderId);
    expect(await runTimeout(tctx(), 'auto_release', o.orderId)).toBe('skipped');
    await sweepOverdueOrders(tctx());
    expect((await orderRow(o.orderId)).status).toBe('disputed');
  });
});

describe('disputes', () => {
  async function disputed() {
    const o = await paidOrder();
    await request(ctx.app)
      .post(`/orders/${o.orderId}/dispute`)
      .set(auth(buyer))
      .send({ reason: 'Compressor is dead, seller said it worked.' })
      .expect(200);
    return o;
  }
  function resolve(orderId: string, decision: 'refund' | 'release', who = admin) {
    return request(ctx.app)
      .post(`/admin/disputes/${orderId}/resolve`)
      .set(auth(who))
      .send({ decision, note: 'Checked photos from both sides.' });
  }

  it('the buyer can dispute inside the window, with a reason; the seller cannot', async () => {
    const o = await paidOrder();
    const sellerTry = await request(ctx.app)
      .post(`/orders/${o.orderId}/dispute`)
      .set(auth(seller))
      .send({ reason: 'I want to dispute this.' })
      .expect(403);
    expect(sellerTry.body.error).toBe('actor_not_allowed');

    await db.order.update({
      where: { id: o.orderId },
      data: { disputeDeadlineAt: new Date(Date.now() - 1) },
    });
    const late = await request(ctx.app)
      .post(`/orders/${o.orderId}/dispute`)
      .set(auth(buyer))
      .send({ reason: 'Too late but trying anyway.' })
      .expect(409);
    expect(late.body.error).toBe('dispute_window_closed');
  });

  it('admins see open disputes with the reason; students cannot', async () => {
    const o = await disputed();
    const res = await request(ctx.app).get('/admin/disputes').set(auth(admin)).expect(200);
    const item = res.body.items.find((i: { order: { id: string } }) => i.order.id === o.orderId);
    expect(item).toMatchObject({
      reason: 'Compressor is dead, seller said it worked.',
      order: { amountPaise: PRICE, listing: { title: 'Mini fridge' } },
    });
    await request(ctx.app).get('/admin/disputes').set(auth(buyer)).expect(403);
    await resolve(o.orderId, 'refund', seller).expect(403);
  });

  it('resolved as refund: buyer refunded through the provider, audited with the note', async () => {
    const o = await disputed();
    const res = await resolve(o.orderId, 'refund').expect(200);
    expect(res.body.order.status).toBe('refunded');
    expect((await paymentRow(o.paymentId)).status).toBe('refunded');
    expect(ctx.provider.refunds).toEqual([
      { providerPaymentId: o.providerPaymentId, amountPaise: PRICE },
    ]);
    await expectBalanced(o.orderId);
    expect(await escrowHeld(o.orderId)).toBe(0);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { orderId: o.orderId, event: 'admin_refund' },
    });
    expect(audit).toMatchObject({
      actorType: 'admin',
      actorId: admin.userId,
      fromStatus: 'disputed',
      toStatus: 'refunded',
      metadata: expect.objectContaining({ note: 'Checked photos from both sides.' }),
    });
  });

  it('resolved as release: seller paid from escrow, audited', async () => {
    const o = await disputed();
    const res = await resolve(o.orderId, 'release').expect(200);
    expect(res.body.order.status).toBe('completed');
    expect(ctx.provider.refunds).toEqual([]);
    await expectBalanced(o.orderId);
    expect(await balance(db, 'SELLER_PAYABLE', { orderId: o.orderId })).toBe(PRICE);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { orderId: o.orderId, event: 'admin_release' },
    });
    expect(audit).toMatchObject({ actorType: 'admin', toStatus: 'completed' });
    // Decided once: a second decision is illegal.
    expect((await resolve(o.orderId, 'refund').expect(409)).body.error).toBe('illegal_transition');
  });
});

describe('ledger', () => {
  it('takes the platform fee on release when one is configured', async () => {
    const feeApp = createTestApp(db, { PLATFORM_FEE_BPS: '500' });
    const o = await paidOrder(feeApp);
    await db.order.update({
      where: { id: o.orderId },
      data: { disputeDeadlineAt: new Date(Date.now() - 1000) },
    });
    await runTimeout({ db, config: feeApp.config }, 'auto_release', o.orderId);
    const rows = await expectBalanced(o.orderId);
    const release = rows.filter((r) => r.entryType !== 'PAYMENT_CAPTURED');
    expect(release.map((r) => [r.entryType, r.account, r.direction, r.amountPaise])).toEqual([
      ['RELEASE_TO_SELLER', 'ESCROW_HELD', 'DEBIT', PRICE],
      ['RELEASE_TO_SELLER', 'SELLER_PAYABLE', 'CREDIT', PRICE * 0.95],
      ['PLATFORM_FEE', 'PLATFORM_REVENUE', 'CREDIT', PRICE * 0.05],
    ]);
    expect(new Set(release.map((r) => r.groupId)).size).toBe(1);
  });

  it('debits equal credits in every group the payments flows wrote', async () => {
    const groups = await db.ledgerEntry.groupBy({
      by: ['groupId', 'direction'],
      _sum: { amountPaise: true },
    });
    const net = new Map<string, number>();
    for (const g of groups) {
      const v = g._sum.amountPaise ?? 0;
      net.set(g.groupId, (net.get(g.groupId) ?? 0) + (g.direction === 'DEBIT' ? v : -v));
    }
    expect(net.size).toBeGreaterThan(10);
    for (const v of net.values()) expect(v).toBe(0);
  });

  it('a seller balance is a sum over the ledger, held and released apart', async () => {
    const held = await paidOrder();
    const released = await paidOrder();
    const { code } = (
      await request(ctx.app).post(`/orders/${released.orderId}/handover-code`).set(auth(buyer))
    ).body;
    await request(ctx.app)
      .post(`/orders/${released.orderId}/handover`)
      .set(auth(seller))
      .send({ code })
      .expect(200);
    const res = await request(ctx.app).get('/earnings').set(auth(seller)).expect(200);
    expect(res.body).toMatchObject({ releasedPaise: PRICE, heldPaise: PRICE, feesPaise: 0 });
    expect(held.orderId).not.toBe(released.orderId);
    // The buyer sold nothing.
    const buyerView = await request(ctx.app).get('/earnings').set(auth(buyer)).expect(200);
    expect(buyerView.body).toMatchObject({ releasedPaise: 0, heldPaise: 0, entries: [] });
  });
});
