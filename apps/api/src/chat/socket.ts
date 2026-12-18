import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { checkAccess } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { HttpError } from '../lib/httpError.js';
import { realtime } from '../realtime/bus.js';
import type { PublicNotification } from '../notifications/serialize.js';
import type { PublicMessage } from './serialize.js';
import type { ChatService } from './service.js';

// The realtime side: one Socket.IO server on the API's HTTP server.
//
// Authentication: the client sends its access token in the handshake
// (`auth: { token }`). The same check as the REST API runs (signature, expiry,
// account not banned). Failures reach the client as a connect_error whose
// message is the code: `token_expired` means "refresh and reconnect",
// `account_banned` and `unauthorized` mean stop.
//
// Expiry while connected: an access token lives for minutes, a socket for
// hours. When the token the socket was opened with expires, the server emits
// `auth_expired` and disconnects; the client refreshes and reconnects with the
// new token. Every event also re-checks the expiry, so nothing slips through
// between the timer and the disconnect.
//
// Rooms: `user:<id>` (joined automatically) receives notifications;
// `conversation:<id>` receives messages and is joined only after
// ChatService confirms the user is a participant.

export interface ServerToClient {
  'message:new': (message: PublicMessage) => void;
  'notification:new': (notification: PublicNotification) => void;
  auth_expired: () => void;
  account_banned: () => void;
}

type Ack = (response: { ok: true; [k: string]: unknown } | AckError) => void;
interface AckError {
  ok: false;
  error: string;
  [k: string]: unknown;
}

export interface ClientToServer {
  'conversation:join': (payload: { conversationId: string }, ack: Ack) => void;
  'conversation:leave': (payload: { conversationId: string }, ack?: Ack) => void;
  'message:send': (payload: { conversationId: string; body: string }, ack: Ack) => void;
}

interface SocketData {
  userId: string;
  expiresAt: number;
}

type ChatSocket = Socket<ClientToServer, ServerToClient, Record<string, never>, SocketData>;

const userRoom = (id: string) => `user:${id}`;
const conversationRoom = (id: string) => `conversation:${id}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toAckError(e: unknown): AckError {
  if (e instanceof HttpError) return { ok: false, error: e.code, ...e.extra };
  console.error('socket handler failed:', e);
  return { ok: false, error: 'internal_error' };
}

/** setTimeout cannot wait longer than ~24.8 days; tokens never live that long. */
const MAX_TIMER = 2 ** 31 - 1;

export function attachChatSocket(
  httpServer: HttpServer,
  deps: { config: Config; db: Db; chat: ChatService },
) {
  const { config, db, chat } = deps;
  const io = new Server<ClientToServer, ServerToClient, Record<string, never>, SocketData>(
    httpServer,
    {
      cors: { origin: config.webOrigin, credentials: true },
      // Messages are small; refuse anything that is not.
      maxHttpBufferSize: 16_000,
    },
  );

  io.use(async (socket, next) => {
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof token !== 'string' || token.length === 0) {
      next(Object.assign(new Error('unauthorized'), { data: { code: 'unauthorized' } }));
      return;
    }
    try {
      const access = await checkAccess(config, db, token);
      if (!access.ok) {
        next(Object.assign(new Error(access.code), { data: { code: access.code } }));
        return;
      }
      socket.data.userId = access.claims.userId;
      socket.data.expiresAt = access.expiresAt.getTime();
      next();
    } catch (e) {
      console.error('socket auth failed:', e);
      next(Object.assign(new Error('internal_error'), { data: { code: 'internal_error' } }));
    }
  });

  io.on('connection', (socket: ChatSocket) => {
    const { userId } = socket.data;
    void socket.join(userRoom(userId));

    const expire = () => {
      socket.emit('auth_expired');
      socket.disconnect(true);
    };
    const timer = setTimeout(expire, Math.min(socket.data.expiresAt - Date.now(), MAX_TIMER));
    socket.on('disconnect', () => clearTimeout(timer));

    /** Wraps a handler: validates the ack, the expiry and turns throws into acks. */
    const handle =
      <P>(fn: (payload: P) => Promise<Record<string, unknown>>) =>
      async (payload: P, ack?: Ack) => {
        const reply: Ack = typeof ack === 'function' ? ack : () => {};
        if (Date.now() >= socket.data.expiresAt) {
          reply({ ok: false, error: 'token_expired' });
          expire();
          return;
        }
        try {
          reply({ ok: true, ...(await fn(payload)) });
        } catch (e) {
          reply(toAckError(e));
        }
      };

    const conversationIdOf = (payload: unknown): string => {
      const id = (payload as { conversationId?: unknown } | null)?.conversationId;
      if (typeof id !== 'string' || !UUID.test(id)) {
        throw new HttpError('invalid_request', 400);
      }
      return id;
    };

    socket.on(
      'conversation:join',
      handle(async (payload) => {
        const id = conversationIdOf(payload);
        await chat.loadForParticipant(id, userId);
        await socket.join(conversationRoom(id));
        return {};
      }),
    );

    socket.on(
      'conversation:leave',
      handle(async (payload) => {
        await socket.leave(conversationRoom(conversationIdOf(payload)));
        return {};
      }),
    );

    socket.on(
      'message:send',
      handle(async (payload) => {
        const id = conversationIdOf(payload);
        const message = await chat.send(id, userId, (payload as { body?: unknown }).body);
        return { message };
      }),
    );
  });

  const onNotification = (userId: string, n: PublicNotification) => {
    io.to(userRoom(userId)).emit('notification:new', n);
  };
  const onMessage = (m: PublicMessage) => {
    io.to(conversationRoom(m.conversationId)).emit('message:new', m);
  };
  const onBanned = (userId: string) => {
    io.to(userRoom(userId)).emit('account_banned');
    io.in(userRoom(userId)).disconnectSockets(true);
  };
  realtime.on('notification', onNotification);
  realtime.on('message', onMessage);
  realtime.on('userBanned', onBanned);

  return {
    io,
    /** Detach from the bus and close every socket (the HTTP server is the caller's). */
    close: async () => {
      realtime.off('notification', onNotification);
      realtime.off('message', onMessage);
      realtime.off('userBanned', onBanned);
      await new Promise<void>((resolve) => {
        io.close(() => resolve());
      });
    },
  };
}
