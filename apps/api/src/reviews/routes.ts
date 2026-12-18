import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { conflict, notFound } from '../lib/httpError.js';
import { text } from '../lib/text.js';
import { toPublicListing } from '../listings/serialize.js';
import type { StorageProvider } from '../storage/provider.js';
import { sellerRating } from './ratings.js';

const uuidParam = z.uuid();
const reviewBody = z.object({
  rating: z.number().int().min(1).max(5),
  text: text(0, 1000).default(''),
});

const reviewInclude = {
  reviewer: { select: { id: true, name: true } },
  order: { select: { listing: { select: { title: true } } } },
} as const satisfies Prisma.ReviewInclude;

type ReviewWithRelations = Prisma.ReviewGetPayload<{ include: typeof reviewInclude }>;

const serializeReview = (r: ReviewWithRelations) => ({
  id: r.id,
  orderId: r.orderId,
  rating: r.rating,
  text: r.text,
  createdAt: r.createdAt.toISOString(),
  reviewer: r.reviewer,
  revieweeId: r.revieweeId,
  revieweeRole: r.revieweeRole,
  listingTitle: r.order.listing.title,
});

const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

/**
 * Reviews and public profiles.
 *
 * Who may review is decided from the order alone: only its buyer or seller,
 * only once it is completed, and the reviewee and their side are derived from
 * the order rather than taken from the request, so nobody can review a
 * stranger or pose as the other side. The unique key on (order, reviewer)
 * makes "one per side per order" hold even for two simultaneous submits.
 */
export function reviewsRouter(deps: { config: Config; db: Db; storage: StorageProvider }): Router {
  const { config, db, storage } = deps;
  const router = Router();
  const auth = requireAuth(config, db);

  async function loadPartyOrder(orderId: string, userId: string) {
    const order = await db.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.sellerId !== userId)) {
      throw notFound('order_not_found');
    }
    return order;
  }

  router.post('/orders/:id/reviews', auth, async (req, res) => {
    const orderId = uuidParam.parse(req.params.id);
    const body = reviewBody.parse(req.body);
    const userId = req.auth!.userId;
    const order = await loadPartyOrder(orderId, userId);
    if (order.status !== 'completed') {
      throw conflict('order_not_completed', { status: order.status });
    }
    const asBuyer = order.buyerId === userId;
    try {
      const review = await db.review.create({
        data: {
          orderId,
          reviewerId: userId,
          revieweeId: asBuyer ? order.sellerId : order.buyerId,
          revieweeRole: asBuyer ? 'SELLER' : 'BUYER',
          rating: body.rating,
          text: body.text,
        },
        include: reviewInclude,
      });
      res.status(201).json({ review: serializeReview(review) });
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('already_reviewed');
      throw e;
    }
  });

  /** Both sides' reviews of this order, and whether the viewer can still write one. */
  router.get('/orders/:id/reviews', auth, async (req, res) => {
    const orderId = uuidParam.parse(req.params.id);
    const userId = req.auth!.userId;
    const order = await loadPartyOrder(orderId, userId);
    const reviews = await db.review.findMany({
      where: { orderId },
      include: reviewInclude,
      orderBy: { createdAt: 'asc' },
    });
    res.json({
      items: reviews.map(serializeReview),
      canReview: order.status === 'completed' && !reviews.some((r) => r.reviewerId === userId),
    });
  });

  /** A public profile: seller rating, reviews received as a seller, live listings. */
  router.get('/users/:id', auth, async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const user = await db.user.findUnique({
      where: { id },
      select: { id: true, name: true, createdAt: true, bannedAt: true },
    });
    const isAdmin = req.auth!.role === 'ADMIN';
    // A banned account has no public profile; admins still see it to unban.
    if (!user || (user.bannedAt && !isAdmin && id !== req.auth!.userId)) {
      throw notFound('user_not_found');
    }
    const [rating, reviews, listings] = await Promise.all([
      sellerRating(db, id),
      db.review.findMany({
        where: { revieweeId: id, revieweeRole: 'SELLER' },
        include: reviewInclude,
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      db.listing.findMany({
        where: { sellerId: id, status: 'ACTIVE', hiddenAt: null },
        include: {
          seller: { select: { id: true, name: true } },
          category: { select: { slug: true, name: true } },
          images: { select: { id: true, storageKey: true, position: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 24,
      }),
    ]);
    res.json({
      user: {
        id: user.id,
        name: user.name,
        memberSince: user.createdAt.toISOString(),
        ...(isAdmin ? { banned: user.bannedAt !== null } : {}),
      },
      sellerRating: rating,
      reviews: reviews.map(serializeReview),
      listings: listings.map((l) => toPublicListing({ ...l, sellerRating: rating }, storage)),
    });
  });

  return router;
}
