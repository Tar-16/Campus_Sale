import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { conflict, forbidden, notFound } from '../lib/httpError.js';
import { text } from '../lib/text.js';
import type { ModerationService } from './service.js';

const uuidParam = z.uuid();
const REASONS = ['SPAM', 'SCAM', 'PROHIBITED_ITEM', 'HARASSMENT', 'OFFENSIVE', 'OTHER'] as const;
const reportBody = z.object({
  targetType: z.enum(['LISTING', 'USER']),
  targetId: z.uuid(),
  reason: z.enum(REASONS),
  details: text(0, 1000).default(''),
});
const reasonBody = z.object({ reason: text(3, 500) });
const reportsQuery = z.object({
  status: z.enum(['OPEN', 'RESOLVED', 'DISMISSED']).default('OPEN'),
});

const reportInclude = {
  reporter: { select: { id: true, name: true } },
  listing: {
    select: {
      id: true,
      title: true,
      hiddenAt: true,
      seller: { select: { id: true, name: true } },
    },
  },
  targetUser: { select: { id: true, name: true, email: true, bannedAt: true } },
} as const satisfies Prisma.ReportInclude;

type ReportWithRelations = Prisma.ReportGetPayload<{ include: typeof reportInclude }>;

const serializeReport = (r: ReportWithRelations) => ({
  id: r.id,
  targetType: r.targetType,
  reason: r.reason,
  details: r.details,
  status: r.status,
  createdAt: r.createdAt.toISOString(),
  resolvedAt: r.resolvedAt?.toISOString() ?? null,
  reporter: r.reporter,
  listing: r.listing
    ? {
        id: r.listing.id,
        title: r.listing.title,
        hidden: r.listing.hiddenAt !== null,
        seller: r.listing.seller,
      }
    : null,
  user: r.targetUser
    ? {
        id: r.targetUser.id,
        name: r.targetUser.name,
        email: r.targetUser.email,
        banned: r.targetUser.bannedAt !== null,
      }
    : null,
});

const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

export function moderationRouter(deps: {
  config: Config;
  db: Db;
  moderation: ModerationService;
}): Router {
  const { config, db, moderation } = deps;
  const router = Router();
  const auth = requireAuth(config, db);
  const admin = [auth, requireRole('ADMIN')];

  // --- Reporting (any signed-in user) ----------------------------------------

  router.post('/reports', auth, async (req, res) => {
    const body = reportBody.parse(req.body);
    const reporterId = req.auth!.userId;

    if (body.targetType === 'LISTING') {
      const listing = await db.listing.findUnique({ where: { id: body.targetId } });
      if (!listing) throw notFound('listing_not_found');
      if (listing.sellerId === reporterId) throw forbidden('cannot_report_own_listing');
    } else {
      if (body.targetId === reporterId) throw forbidden('cannot_report_self');
      const user = await db.user.findUnique({ where: { id: body.targetId } });
      if (!user) throw notFound('user_not_found');
    }

    try {
      const report = await db.report.create({
        data: {
          reporterId,
          targetType: body.targetType,
          listingId: body.targetType === 'LISTING' ? body.targetId : null,
          targetUserId: body.targetType === 'USER' ? body.targetId : null,
          reason: body.reason,
          details: body.details,
        },
      });
      res.status(201).json({ report: { id: report.id, status: report.status } });
    } catch (e) {
      // One open report per reporter and target (partial unique index).
      if (isUniqueViolation(e)) throw conflict('already_reported');
      throw e;
    }
  });

  // --- Admin queue and actions -------------------------------------------------

  router.get('/admin/reports', ...admin, async (req, res) => {
    const { status } = reportsQuery.parse(req.query);
    const reports = await db.report.findMany({
      where: { status },
      include: reportInclude,
      orderBy: [{ createdAt: status === 'OPEN' ? 'asc' : 'desc' }],
      take: 200,
    });
    res.json({ items: reports.map(serializeReport) });
  });

  /** What is currently moderated, so an admin can undo it. */
  router.get('/admin/moderation', ...admin, async (_req, res) => {
    const [listings, users] = await Promise.all([
      db.listing.findMany({
        where: { hiddenAt: { not: null } },
        select: {
          id: true,
          title: true,
          hiddenAt: true,
          hiddenReason: true,
          seller: { select: { id: true, name: true } },
        },
        orderBy: { hiddenAt: 'desc' },
        take: 200,
      }),
      db.user.findMany({
        where: { bannedAt: { not: null } },
        select: { id: true, name: true, email: true, bannedAt: true, banReason: true },
        orderBy: { bannedAt: 'desc' },
        take: 200,
      }),
    ]);
    res.json({
      hiddenListings: listings.map((l) => ({
        id: l.id,
        title: l.title,
        seller: l.seller,
        hiddenAt: l.hiddenAt!.toISOString(),
        reason: l.hiddenReason,
      })),
      bannedUsers: users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        bannedAt: u.bannedAt!.toISOString(),
        reason: u.banReason,
      })),
    });
  });

  router.post('/admin/reports/:id/dismiss', ...admin, async (req, res) => {
    await moderation.dismissReport(uuidParam.parse(req.params.id), req.auth!.userId);
    res.status(204).end();
  });

  router.post('/admin/listings/:id/hide', ...admin, async (req, res) => {
    const { reason } = reasonBody.parse(req.body);
    await moderation.hideListing(uuidParam.parse(req.params.id), req.auth!.userId, reason);
    res.status(204).end();
  });

  router.post('/admin/listings/:id/restore', ...admin, async (req, res) => {
    await moderation.restoreListing(uuidParam.parse(req.params.id));
    res.status(204).end();
  });

  router.post('/admin/users/:id/ban', ...admin, async (req, res) => {
    const { reason } = reasonBody.parse(req.body);
    await moderation.banUser(uuidParam.parse(req.params.id), req.auth!.userId, reason);
    res.status(204).end();
  });

  router.post('/admin/users/:id/unban', ...admin, async (req, res) => {
    await moderation.unbanUser(uuidParam.parse(req.params.id));
    res.status(204).end();
  });

  return router;
}
