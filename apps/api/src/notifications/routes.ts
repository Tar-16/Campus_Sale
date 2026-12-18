import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { badRequest } from '../lib/httpError.js';
import { serializeNotification } from './serialize.js';

const listQuery = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const uuidParam = z.uuid();

const encodeCursor = (t: Date, id: string) =>
  Buffer.from(JSON.stringify({ t: t.toISOString(), id })).toString('base64url');

function decodeCursor(raw: string): { t: Date; id: string } {
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      t?: unknown;
      id?: unknown;
    };
    if (typeof c.t !== 'string' || typeof c.id !== 'string') throw new Error();
    const t = new Date(c.t);
    if (Number.isNaN(t.getTime())) throw new Error();
    return { t, id: c.id };
  } catch {
    throw badRequest('invalid_cursor');
  }
}

/**
 * The bell's REST side. Everything the socket pushes is also here, so a user
 * who was offline loses nothing: the web app loads this list and the unread
 * count on start, and refetches when the socket says something new arrived.
 */
export function notificationsRouter(deps: { config: Config; db: Db }): Router {
  const { config, db } = deps;
  const router = Router();
  router.use('/notifications', requireAuth(config, db));

  router.get('/notifications', async (req, res) => {
    const { cursor, limit } = listQuery.parse(req.query);
    const userId = req.auth!.userId;
    const after = cursor ? decodeCursor(cursor) : null;
    const rows = await db.notification.findMany({
      where: {
        userId,
        ...(after
          ? { OR: [{ createdAt: { lt: after.t } }, { createdAt: after.t, id: { lt: after.id } }] }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    res.json({
      items: items.map(serializeNotification),
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    });
  });

  router.get('/notifications/unread-count', async (req, res) => {
    const count = await db.notification.count({
      where: { userId: req.auth!.userId, readAt: null },
    });
    res.json({ count });
  });

  router.post('/notifications/read-all', async (req, res) => {
    await db.notification.updateMany({
      where: { userId: req.auth!.userId, readAt: null },
      data: { readAt: new Date() },
    });
    res.status(204).end();
  });

  router.post('/notifications/:id/read', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    // Scoped to the caller: someone else's id silently matches nothing.
    await db.notification.updateMany({
      where: { id, userId: req.auth!.userId, readAt: null },
      data: { readAt: new Date() },
    });
    res.status(204).end();
  });

  return router;
}
