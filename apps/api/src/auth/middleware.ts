import type { RequestHandler } from 'express';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { type AccessClaims, type Role, verifyAccessTokenDetailed } from './jwt.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AccessClaims;
    }
  }
}

export type AccessCheck =
  | { ok: true; claims: AccessClaims; expiresAt: Date }
  | { ok: false; status: 401 | 403; code: 'unauthorized' | 'token_expired' | 'account_banned' };

/**
 * Checks an access token AND the account behind it. Shared by HTTP routes and
 * the chat socket, so both cut off a banned user the same way.
 *
 * Access tokens are stateless and live for minutes; without this lookup a
 * banned user would keep working until theirs expired. One primary-key read
 * per request is the price of cutting a session off immediately.
 */
export async function checkAccess(config: Config, db: Db, token: string): Promise<AccessCheck> {
  const verified = await verifyAccessTokenDetailed(config, token);
  if (!verified.ok) {
    return {
      ok: false,
      status: 401,
      code: verified.reason === 'expired' ? 'token_expired' : 'unauthorized',
    };
  }
  const user = await db.user.findUnique({
    where: { id: verified.claims.userId },
    select: { bannedAt: true },
  });
  if (!user) return { ok: false, status: 401, code: 'unauthorized' };
  if (user.bannedAt) return { ok: false, status: 403, code: 'account_banned' };
  return verified;
}

/**
 * Requires `Authorization: Bearer <access token>` from a user who is not banned;
 * sets req.auth. An expired or bad token is a 401 (the web app refreshes and
 * retries); a banned account is a 403 the client must not retry.
 */
export function requireAuth(config: Config, db: Db): RequestHandler {
  return async (req, res, next) => {
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const access = await checkAccess(config, db, token);
    if (!access.ok) {
      // The web client keys its refresh-and-retry on 401 alone, so an expired
      // token keeps the plain `unauthorized` code it always had.
      res.status(access.status).json({
        error: access.code === 'token_expired' ? 'unauthorized' : access.code,
      });
      return;
    }
    req.auth = access.claims;
    next();
  };
}

/** Use AFTER requireAuth. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, res, next) => {
    if (!req.auth) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    next();
  };
}
