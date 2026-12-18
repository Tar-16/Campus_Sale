import express, { type Request, Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { Payment } from '../generated/prisma/client.js';
import { badRequest, notFound } from '../lib/httpError.js';
import { loadVisibleOrder, serializeOrder } from '../orders/serialize.js';
import type { Actor } from '../orders/stateMachine.js';
import type { StorageProvider } from '../storage/provider.js';
import type { MockGateway } from './mock/gateway.js';
import { MOCK_SIGNATURE_HEADER } from './mock/provider.js';
import type { PaymentService } from './service.js';

const uuidParam = z.uuid();
// Clients send a fresh random key per attempt (crypto.randomUUID in the web app).
const idempotencyKey = z
  .string()
  .min(8)
  .max(200)
  .regex(/^[\w.:-]+$/);
const providerPaymentIdParam = z.string().regex(/^[\w-]{1,100}$/);
const checkoutResultBody = z.object({ result: z.unknown() });
const completeBody = z.object({ outcome: z.enum(['success', 'failure']) });

const actorFor = (req: Request): Actor => ({
  type: 'user',
  userId: req.auth!.userId,
  isAdmin: req.auth!.role === 'ADMIN',
});

const serializePayment = (p: Payment) => ({
  id: p.id,
  orderId: p.orderId,
  status: p.status,
  amountPaise: p.amountPaise,
  provider: p.provider,
});

export function paymentsRouter(deps: {
  config: Config;
  db: Db;
  storage: StorageProvider;
  payments: PaymentService;
}): Router {
  const { config, db, storage, payments } = deps;
  const router = Router();
  const auth = requireAuth(config, db);

  // Declared before /payments/:orderId so "checkout-result" is not read as an id.
  router.post('/payments/checkout-result', auth, async (req, res) => {
    const { result } = checkoutResultBody.parse(req.body);
    const applied = await payments.confirmCheckout(result);
    const actor = actorFor(req);
    const order = await loadVisibleOrder(db, applied.payment.orderId, actor);
    res.json({
      outcome: applied.outcome,
      payment: serializePayment(applied.payment),
      order: serializeOrder(order, actor, storage),
    });
  });

  router.post('/payments/:orderId', auth, async (req, res) => {
    const orderId = uuidParam.parse(req.params.orderId);
    const key = idempotencyKey.safeParse(req.header('idempotency-key'));
    if (!key.success) throw badRequest('idempotency_key_required');
    const { payment, created } = await payments.createPayment(orderId, req.auth!.userId, key.data);
    res.status(created ? 201 : 200).json({
      payment: serializePayment(payment),
      checkout: { provider: payment.provider, url: payment.checkoutUrl },
    });
  });

  return router;
}

/**
 * POST /webhooks/payments. Mounted BEFORE express.json(): the signature covers
 * the exact bytes the provider sent, so the body must reach the handler raw.
 */
export function webhooksRouter(payments: PaymentService): Router {
  const router = Router();
  router.post(
    '/webhooks/payments',
    express.raw({ type: () => true, limit: '64kb' }),
    async (req, res) => {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      // Razorpay names its header x-razorpay-signature; each provider reads its own.
      const signature = req.header(MOCK_SIGNATURE_HEADER) ?? req.header('x-razorpay-signature');
      const result = await payments.handleWebhook(raw, signature);
      res.json({ ok: true, ...result });
    },
  );
  return router;
}

/**
 * The mock provider's "hosted checkout": what Razorpay's page would do in the
 * buyer's browser. Mounted only when PAYMENT_PROVIDER=mock.
 */
export function mockGatewayRouter(deps: { config: Config; db: Db; gateway: MockGateway }): Router {
  const { config, db, gateway } = deps;
  const router = Router();
  const auth = requireAuth(config, db);

  async function load(req: Request) {
    const providerPaymentId = providerPaymentIdParam.parse(req.params.providerPaymentId);
    const payment = await db.payment.findUnique({
      where: { provider_providerPaymentId: { provider: 'mock', providerPaymentId } },
      include: { order: { include: { listing: { select: { title: true } } } } },
    });
    // Only the buyer sees their checkout.
    if (!payment || payment.order.buyerId !== req.auth!.userId) throw notFound('payment_not_found');
    return payment;
  }

  router.get('/mock-gateway/payments/:providerPaymentId', auth, async (req, res) => {
    const p = await load(req);
    res.json({
      payment: {
        providerPaymentId: p.providerPaymentId,
        orderId: p.orderId,
        amountPaise: p.amountPaise,
        status: p.status,
        listingTitle: p.order.listing.title,
        orderStatus: p.order.status,
        orderExpiresAt: p.order.expiresAt?.toISOString() ?? null,
      },
    });
  });

  router.post('/mock-gateway/payments/:providerPaymentId/complete', auth, async (req, res) => {
    const p = await load(req);
    const { outcome } = completeBody.parse(req.body);
    const result = gateway.complete(
      {
        providerPaymentId: p.providerPaymentId,
        status: outcome === 'success' ? 'captured' : 'failed',
        amountPaise: p.amountPaise,
      },
      p.orderId,
    );
    res.json({ result });
  });

  return router;
}
