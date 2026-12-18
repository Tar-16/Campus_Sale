import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { ChatService } from './service.js';

const uuidParam = z.uuid();
const historyQuery = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
const sendBody = z.object({ body: z.unknown() });

/**
 * Conversations over REST: the inbox, opening a conversation, history, and a
 * send that is the fallback for a client whose socket is down. Live delivery
 * is the socket's job (chat/socket.ts); both go through ChatService.
 */
export function chatRouter(deps: { config: Config; db: Db; chat: ChatService }): Router {
  const { config, db, chat } = deps;
  const router = Router();
  router.use('/conversations', requireAuth(config, db));

  router.get('/conversations', async (req, res) => {
    res.json({ items: await chat.listForUser(req.auth!.userId) });
  });

  router.post('/conversations/listing/:listingId', async (req, res) => {
    const listingId = uuidParam.parse(req.params.listingId);
    res.json({ conversation: await chat.openForListing(listingId, req.auth!.userId) });
  });

  router.post('/conversations/order/:orderId', async (req, res) => {
    const orderId = uuidParam.parse(req.params.orderId);
    res.json({ conversation: await chat.openForOrder(orderId, req.auth!.userId) });
  });

  router.get('/conversations/:id', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    res.json({ conversation: await chat.get(id, req.auth!.userId) });
  });

  router.get('/conversations/:id/messages', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const q = historyQuery.parse(req.query);
    res.json(await chat.history(id, req.auth!.userId, q));
  });

  router.post('/conversations/:id/messages', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const { body } = sendBody.parse(req.body);
    res.status(201).json({ message: await chat.send(id, req.auth!.userId, body) });
  });

  router.post('/conversations/:id/read', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    await chat.markRead(id, req.auth!.userId);
    res.status(204).end();
  });

  return router;
}
