import { type Request, Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { PaymentService } from '../payments/service.js';
import type { StorageProvider } from '../storage/provider.js';
import {
  type OrderWithRelations,
  loadVisibleOrder,
  orderInclude,
  serializeOrder,
} from './serialize.js';
import { createOrder } from './service.js';
import { type Actor, ORDER_EVENTS, orderTransition } from './stateMachine.js';
import { type OrderScheduler, timeoutFor } from './timeouts.js';

const createOrderBody = z.object({
  listingId: z.uuid(),
  paymentMode: z.enum(['ESCROW', 'CASH']),
  acceptCashDisclaimer: z.boolean().optional(),
});

/**
 * Events a user may send. The system events (payment capture, timeouts,
 * auto-release) are accepted by the schema too and then refused by the state
 * machine's actor check, so "who may do what" lives in exactly one place.
 */
const eventBody = z.object({ event: z.enum(ORDER_EVENTS) });
const listQuery = z.object({ role: z.enum(['buying', 'selling']).default('buying') });
const uuidParam = z.uuid();

export function ordersRouter(deps: {
  config: Config;
  db: Db;
  storage: StorageProvider;
  scheduler: OrderScheduler;
  payments: PaymentService;
}): Router {
  const { config, db, storage, scheduler, payments } = deps;
  const ctx = { db, config };
  const router = Router();
  router.use('/orders', requireAuth(config, db));

  const actorFor = (req: Request): Actor => ({
    type: 'user',
    userId: req.auth!.userId,
    isAdmin: req.auth!.role === 'ADMIN',
  });

  const serialize = (order: OrderWithRelations, actor: Actor) =>
    serializeOrder(order, actor, storage);
  const loadVisible = (id: string, actor: Actor) => loadVisibleOrder(db, id, actor);

  router.post('/orders', async (req, res) => {
    const body = createOrderBody.parse(req.body);
    const order = await createOrder(ctx, {
      listingId: body.listingId,
      buyerId: req.auth!.userId,
      paymentMode: body.paymentMode,
      acceptCashDisclaimer: body.acceptCashDisclaimer,
    });

    // After commit, and best effort: if Redis is down the order still stands and
    // the periodic sweep times it out instead.
    try {
      await scheduler.schedule(timeoutFor(order), order.id, order.expiresAt!);
    } catch (e) {
      console.error(`could not schedule timeout for order ${order.id}:`, (e as Error).message);
    }

    const actor = actorFor(req);
    res.status(201).json({ order: serialize(await loadVisible(order.id, actor), actor) });
  });

  router.get('/orders', async (req, res) => {
    const { role } = listQuery.parse(req.query);
    const userId = req.auth!.userId;
    const orders = await db.order.findMany({
      where: role === 'buying' ? { buyerId: userId } : { sellerId: userId },
      include: orderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    const actor = actorFor(req);
    res.json({ items: orders.map((o) => serialize(o, actor)) });
  });

  router.get('/orders/:id', async (req, res) => {
    const actor = actorFor(req);
    const order = await loadVisible(uuidParam.parse(req.params.id), actor);
    res.json({ order: serialize(order, actor) });
  });

  router.post('/orders/:id/events', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const { event } = eventBody.parse(req.body);
    const actor = actorFor(req);
    await loadVisible(id, actor);
    await orderTransition(ctx, id, event, actor);
    // A cancellation of a paid order left its payment refund_pending; ask the
    // provider now rather than waiting for the sweep.
    await payments.processRefunds({ orderId: id });
    res.json({ order: serialize(await loadVisible(id, actor), actor) });
  });

  return router;
}
