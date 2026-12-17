import type { RequestHandler } from 'express';
import type { Config } from '../config.js';
import { type AccessClaims, type Role, verifyAccessToken } from './jwt.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AccessClaims;
    }
  }
}

/** Requires `Authorization: Bearer <access token>`; sets req.auth. */
export function requireAuth(config: Config): RequestHandler {
  return async (req, res, next) => {
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    const claims = scheme === 'Bearer' && token ? await verifyAccessToken(config, token) : null;
    if (!claims) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    req.auth = claims;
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
