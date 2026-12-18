import { EventEmitter } from 'node:events';
import type { PublicMessage } from '../chat/serialize.js';
import type { PublicNotification } from '../notifications/serialize.js';

/**
 * In-process fan-out from the code that changes things (order transitions,
 * chat sends, bans) to the socket server that tells browsers about them.
 *
 * Producers emit only AFTER their transaction has committed, so a listener
 * never announces something that was rolled back. Delivery is best effort: the
 * rows are already in Postgres and the REST endpoints serve them, so a client
 * that misses an event (offline, reconnecting) loses nothing.
 *
 * One process today. Running several API instances needs this to go through
 * Redis (the Socket.IO Redis adapter) instead; see ADR 0003.
 */
interface RealtimeEvents {
  notification: [userId: string, notification: PublicNotification];
  message: [message: PublicMessage];
  /** A user was banned: drop their sockets now. */
  userBanned: [userId: string];
}

export class RealtimeBus extends EventEmitter<RealtimeEvents> {}

/** The process-wide bus. Tests attach and detach their own socket servers. */
export const realtime = new RealtimeBus();
// Each test app attaches a listener; the default cap of 10 is only a leak hint.
realtime.setMaxListeners(100);
