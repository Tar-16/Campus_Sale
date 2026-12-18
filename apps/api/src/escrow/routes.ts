import { type Request, Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { notFound } from '../lib/httpError.js';
import { orderInclude, loadVisibleOrder, serializeOrder } from '../orders/serialize.js';
import { type Actor, orderTransition } from '../orders/stateMachine.js';
import { sellerEarnings } from '../payments/ledger.js';
import type { PaymentService } from '../payments/service.js';
import type { StorageProvider } from '../storage/provider.js';
import { issueHandoverCode, submitHandoverCode } from './handover.js';

const uuidParam = z.uuid();
const codeBody = z.object({ code: z.string().regex(/^\d{6}$/, 'code must be 6 digits') });
const disputeBody = z.object({ reason: z.string().trim().min(10).max(1000) });
const resolveBody = z.object({
  decision: z.enum(['refund', 'release']),
  note: z.string().trim().min(3).max(1000),
});

export function escrowRouter(deps: {
  config: Config;
  db: Db;
  storage: StorageProvider;
  payments: PaymentService;
}): Router {
  const { config, db, storage, payments } = deps;
  const ctx = { db, config };
  const router = Router();
  const auth = requireAuth(config, db);

  const userActor = (req: Request) =>
    ({
      type: 'user',
      userId: req.auth!.userId,
      isAdmin: req.auth!.role === 'ADMIN',
    }) satisfies Actor;

  async function respond(res: import('express').Response, id: string, actor: Actor) {
    res.json({ order: serializeOrder(await loadVisibleOrder(db, id, actor), actor, storage) });
  }

  // --- Handover ---------------------------------------------------------------

  /** Buyer: issue (or re-issue) the code to show the seller. */
  router.post('/orders/:id/handover-code', auth, async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const issued = await issueHandoverCode(ctx, id, req.auth!.userId);
    // Never cached: the code is a secret and a new one replaces it.
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(issued);
  });

  /** Seller: enter the buyer's code to complete the order and release the funds. */
  router.post('/orders/:id/handover', auth, async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const { code } = codeBody.parse(req.body);
    const actor = userActor(req);
    await submitHandoverCode(ctx, id, actor, code);
    await respond(res, id, actor);
  });

  // --- Disputes ---------------------------------------------------------------

  /** Buyer: raise a dispute inside the window, with a reason for the admin. */
  router.post('/orders/:id/dispute', auth, async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const { reason } = disputeBody.parse(req.body);
    const actor = userActor(req);
    await loadVisibleOrder(db, id, actor);
    await orderTransition(ctx, id, 'raise_dispute', actor, { metadata: { reason } });
    await respond(res, id, actor);
  });

  router.get('/admin/disputes', auth, requireRole('ADMIN'), async (_req, res) => {
    const orders = await db.order.findMany({
      where: { status: 'disputed' },
      include: {
        ...orderInclude,
        auditLog: { where: { event: 'raise_dispute' }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { updatedAt: 'asc' },
      take: 100,
    });
    res.json({
      items: orders.map((o) => {
        const raised = o.auditLog[0];
        const meta = (raised?.metadata ?? {}) as { reason?: string };
        return {
          order: {
            id: o.id,
            amountPaise: o.amountPaise,
            listing: { id: o.listing.id, title: o.listing.title },
            buyer: o.buyer,
            seller: o.seller,
          },
          reason: meta.reason ?? null,
          raisedAt: raised?.createdAt.toISOString() ?? null,
        };
      }),
    });
  });

  /** Admin: decide a dispute. Goes through orderTransition, so it is audited. */
  router.post('/admin/disputes/:id/resolve', auth, requireRole('ADMIN'), async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const { decision, note } = resolveBody.parse(req.body);
    const actor = userActor(req);
    const order = await db.order.findUnique({ where: { id } });
    if (!order) throw notFound('order_not_found');
    await orderTransition(
      ctx,
      id,
      decision === 'refund' ? 'admin_refund' : 'admin_release',
      actor,
      { metadata: { note } },
    );
    await payments.processRefunds({ orderId: id });
    await respond(res, id, actor);
  });

  // --- Earnings ---------------------------------------------------------------

  /** The seller's money, derived from the ledger alone. */
  router.get('/earnings', auth, async (req, res) => {
    const sellerId = req.auth!.userId;
    const [totals, recent] = await Promise.all([
      sellerEarnings(db, sellerId),
      db.ledgerEntry.findMany({
        where: { account: 'SELLER_PAYABLE', order: { sellerId } },
        include: { order: { select: { id: true, listing: { select: { title: true } } } } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    res.json({
      ...totals,
      payoutsSimulated: true,
      entries: recent.map((e) => ({
        id: e.id,
        orderId: e.order.id,
        listingTitle: e.order.listing.title,
        amountPaise: e.direction === 'CREDIT' ? e.amountPaise : -e.amountPaise,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  });

  return router;
}
