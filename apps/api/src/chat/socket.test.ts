import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import { type Socket, io as connectClient } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type TestUser,
  authHeader,
  createListing,
  createTestApp,
  createTestDb,
  signIn,
} from '../test/helpers.js';
import { attachChatSocket } from './socket.js';

// The Socket.IO transport on a real HTTP server: handshake auth, token expiry,
// room permissions, live delivery, and a ban cutting off a connected user.

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let closeDb: () => Promise<void>;
let ctx: ReturnType<typeof createTestApp>;
let server: Server;
let sockets: ReturnType<typeof attachChatSocket>;
let url: string;
const open: Socket[] = [];

let seller: TestUser;
let buyer: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  ({ db, close: closeDb } = await createTestDb());
  ctx = createTestApp(db);
  server = createServer(ctx.app);
  sockets = attachChatSocket(server, { config: ctx.config, db, chat: ctx.chat });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await sockets.close();
  await db.$disconnect();
  await closeDb();
});
beforeEach(async () => {
  seller = await signIn(ctx, db, { name: 'Sam Seller' });
  buyer = await signIn(ctx, db, { name: 'Bea Buyer' });
  stranger = await signIn(ctx, db, { name: 'Stan Stranger' });
});
afterEach(() => {
  for (const s of open.splice(0)) s.disconnect();
});

function client(token: unknown): Socket {
  const s = connectClient(url, {
    auth: token === undefined ? {} : { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  open.push(s);
  return s;
}

/** Resolves once connected; rejects with the server's error code. */
function connect(token: unknown): Promise<Socket> {
  const s = client(token);
  return new Promise((resolve, reject) => {
    s.once('connect', () => resolve(s));
    s.once('connect_error', (e) => reject(new Error(e.message)));
  });
}

function emit<T = Record<string, unknown>>(s: Socket, event: string, payload: unknown) {
  return s.emitWithAck(event, payload) as Promise<{ ok: boolean; error?: string } & T>;
}

function next<T>(s: Socket, event: string, timeoutMs = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no ${event} within ${timeoutMs}ms`)), timeoutMs);
    s.once(event, (payload: T) => {
      clearTimeout(t);
      resolve(payload);
    });
  });
}

/** Collects every `event` the socket receives, for asserting on absence. */
function record<T>(s: Socket, event: string): T[] {
  const seen: T[] = [];
  s.on(event, (p: T) => seen.push(p));
  return seen;
}

const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));

/** An access token signed with the real secret, expiring `seconds` from now. */
function tokenExpiringIn(userId: string, seconds: number) {
  return new SignJWT({ role: 'STUDENT' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer('campus-sale-api')
    .setIssuedAt(Math.floor(Date.now() / 1000) - 60)
    .setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .sign(new TextEncoder().encode(ctx.config.jwt.secret));
}

async function conversation() {
  const listing = await createListing(db, seller.userId);
  const res = await request(ctx.app)
    .post(`/conversations/listing/${listing.id}`)
    .set(authHeader(buyer.accessToken))
    .expect(200);
  return res.body.conversation.id as string;
}

describe('handshake authentication', () => {
  it('refuses a missing, malformed or forged token', async () => {
    await expect(connect(undefined)).rejects.toThrow('unauthorized');
    await expect(connect('junk')).rejects.toThrow('unauthorized');
    const forged = await new SignJWT({ role: 'STUDENT' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(buyer.userId)
      .setIssuer('campus-sale-api')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('x'.repeat(40)));
    await expect(connect(forged)).rejects.toThrow('unauthorized');
  });

  it('tells an expired token apart, so the client knows to refresh', async () => {
    await expect(connect(await tokenExpiringIn(buyer.userId, -5))).rejects.toThrow('token_expired');
  });

  it('refuses a banned user even with a valid token', async () => {
    await db.user.update({ where: { id: buyer.userId }, data: { bannedAt: new Date() } });
    await expect(connect(buyer.accessToken)).rejects.toThrow('account_banned');
  });

  it('accepts a valid token', async () => {
    const s = await connect(buyer.accessToken);
    expect(s.connected).toBe(true);
  });
});

describe('token expiry while connected', () => {
  /**
   * Connects with a token that expires ~2s from now, with the expiry listeners
   * attached BEFORE the handshake, so a fast expiry cannot fire unobserved.
   * (JWT `exp` has one-second resolution, so 2s is the shortest safe margin.)
   */
  async function connectShortLived() {
    const s = client(await tokenExpiringIn(buyer.userId, 2));
    const expired = next(s, 'auth_expired', 5000);
    const gone = next<string>(s, 'disconnect', 5000);
    await new Promise<void>((resolve, reject) => {
      s.once('connect', () => resolve());
      s.once('connect_error', (e) => reject(new Error(e.message)));
    });
    return { s, expired, gone };
  }

  it('emits auth_expired and disconnects when the token runs out', async () => {
    const { expired, gone } = await connectShortLived();
    await expired;
    expect(await gone).toBe('io server disconnect');
  });

  it('a reconnect with a fresh token works again', async () => {
    const id = await conversation();
    const { expired } = await connectShortLived();
    await expired;
    const again = await connect(buyer.accessToken);
    expect((await emit(again, 'conversation:join', { conversationId: id })).ok).toBe(true);
  });
});

describe('room permissions', () => {
  it('only participants can join a conversation', async () => {
    const id = await conversation();
    const outsider = await connect(stranger.accessToken);
    expect(await emit(outsider, 'conversation:join', { conversationId: id })).toEqual({
      ok: false,
      error: 'conversation_not_found',
    });
    const insider = await connect(seller.accessToken);
    expect(await emit(insider, 'conversation:join', { conversationId: id })).toEqual({ ok: true });
  });

  it('validates the payload', async () => {
    const s = await connect(buyer.accessToken);
    expect((await emit(s, 'conversation:join', { conversationId: 'nope' })).error).toBe(
      'invalid_request',
    );
    expect((await emit(s, 'conversation:join', null)).error).toBe('invalid_request');
  });

  it('an outsider cannot send into a conversation', async () => {
    const id = await conversation();
    const outsider = await connect(stranger.accessToken);
    const res = await emit(outsider, 'message:send', { conversationId: id, body: 'hi' });
    expect(res).toEqual({ ok: false, error: 'conversation_not_found' });
    expect(await db.message.count({ where: { conversationId: id } })).toBe(0);
  });

  it('messages reach the room, are persisted, and never reach outsiders', async () => {
    const id = await conversation();
    const b = await connect(buyer.accessToken);
    const s = await connect(seller.accessToken);
    const outsider = await connect(stranger.accessToken);
    await emit(b, 'conversation:join', { conversationId: id });
    await emit(s, 'conversation:join', { conversationId: id });
    await emit(outsider, 'conversation:join', { conversationId: id });
    const leaked = record(outsider, 'message:new');

    const arrives = next<{ body: string; senderId: string }>(s, 'message:new');
    const ack = await emit<{ message: { id: string } }>(b, 'message:send', {
      conversationId: id,
      body: 'Still available?',
    });
    expect(ack.ok).toBe(true);
    expect(await arrives).toMatchObject({ body: 'Still available?', senderId: buyer.userId });
    expect(await db.message.findUnique({ where: { id: ack.message.id } })).not.toBeNull();

    await settle();
    expect(leaked).toEqual([]);
  });

  it('rejects invalid messages over the socket too', async () => {
    const id = await conversation();
    const b = await connect(buyer.accessToken);
    expect((await emit(b, 'message:send', { conversationId: id, body: '  ' })).error).toBe(
      'message_empty',
    );
    const long = await emit(b, 'message:send', {
      conversationId: id,
      body: 'x'.repeat(ctx.config.chat.messageMaxLength + 1),
    });
    expect(long.error).toBe('message_too_long');
  });
});

describe('notifications over the socket', () => {
  it('pushes a new-message notification to the recipient, whether or not they joined', async () => {
    const id = await conversation();
    const s = await connect(seller.accessToken);
    const b = await connect(buyer.accessToken);
    const bell = next<{ type: string; conversationId: string }>(s, 'notification:new');
    await emit(b, 'message:send', { conversationId: id, body: 'hello' });
    expect(await bell).toMatchObject({ type: 'NEW_MESSAGE', conversationId: id });
  });

  it('pushes order status changes', async () => {
    const s = await connect(seller.accessToken);
    const bell = next<{ type: string; link: string }>(s, 'notification:new');
    const listing = await createListing(db, seller.userId);
    const res = await request(ctx.app)
      .post('/orders')
      .set(authHeader(buyer.accessToken))
      .send({ listingId: listing.id, paymentMode: 'ESCROW' })
      .expect(201);
    expect(await bell).toMatchObject({
      type: 'ORDER_STATUS',
      link: `/orders/${res.body.order.id}`,
    });
  });
});

describe('ban', () => {
  it("cuts off a banned user's open socket and their next connect", async () => {
    const admin = await signIn(ctx, db, { admin: true });
    const id = await conversation();
    const b = await connect(buyer.accessToken);
    await emit(b, 'conversation:join', { conversationId: id });

    const told = next(b, 'account_banned');
    const gone = next<string>(b, 'disconnect');
    await request(ctx.app)
      .post(`/admin/users/${buyer.userId}/ban`)
      .set(authHeader(admin.accessToken))
      .send({ reason: 'Scamming buyers' })
      .expect(204);
    await told;
    expect(await gone).toBe('io server disconnect');

    // The same, still unexpired access token no longer gets a socket.
    await expect(connect(buyer.accessToken)).rejects.toThrow('account_banned');
  });
});
