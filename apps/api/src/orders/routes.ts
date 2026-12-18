import { type Request, Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { notFound } from '../lib/httpError.js';
import type { StorageProvider } from '../storage/provider.js';
import { createOrder } from './service.js';
import { type Actor, ORDER_EVENTS, allowedEvents, orderTransition } from './stateMachine.js';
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

const orderInclude = {
  buyer: { select: { id: true, name: true } },
  seller: { select: { id: true, name: true } },
  listing: {
    select: {
      id: true,
      title: true,
      location: true,
      category: { select: { slug: true } },
      images: { select: { storageKey: true }, orderBy: { position: 'asc' }, take: 1 },
    },
  },
} as const satisfies Prisma.OrderInclude;

type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function ordersRouter(deps: {
  config: Config;
  db: Db;
  storage: StorageProvider;
  scheduler: OrderScheduler;
}): Router {
  const { config, db, storage, scheduler } = deps;
  const ctx = { db, config };
  const router = Router();
  router.use('/orders', requireAuth(config));

  const actorFor = (req: Request): Actor => ({
    type: 'user',
    userId: req.auth!.userId,
    isAdmin: req.auth!.role === 'ADMIN',
  });

  function serialize(order: OrderWithRelations, actor: Actor) {
    const viewerId = actor.type === 'user' ? actor.userId : null;
    const cover = order.listing.images[0];
    return {
      id: order.id,
      status: order.status,
      paymentMode: order.paymentMode,
      amountPaise: order.amountPaise,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      expiresAt: order.expiresAt?.toISOString() ?? null,
      disputeDeadlineAt: order.disputeDeadlineAt?.toISOString() ?? null,
      buyerConfirmedAt: order.buyerConfirmedAt?.toISOString() ?? null,
      sellerConfirmedAt: order.sellerConfirmedAt?.toISOString() ?? null,
      listing: {
        id: order.listing.id,
        title: order.listing.title,
        location: order.listing.location,
        categorySlug: order.listing.category.slug,
        coverImageUrl: cover ? storage.publicUrl(cover.storageKey) : null,
      },
      buyer: order.buyer,
      seller: order.seller,
      viewerRole:
        viewerId === order.buyerId ? 'buyer' : viewerId === order.sellerId ? 'seller' : 'admin',
      allowedEvents: allowedEvents(order, actor),
    };
  }

  /** The order, if the caller is a party to it or an admin; otherwise 404. */
  async function loadVisible(id: string, actor: Actor) {
    const order = await db.order.findUnique({ where: { id }, include: orderInclude });
    const visible =
      order &&
      actor.type === 'user' &&
      (actor.isAdmin || actor.userId === order.buyerId || actor.userId === order.sellerId);
    // 404, not 403: unlike listings, an order is private to its two parties.
    if (!visible) throw notFound('order_not_found');
    return order;
  }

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
    res.json({ order: serialize(await loadVisible(id, actor), actor) });
  });

  return router;
}
