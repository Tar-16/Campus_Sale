import { type CookieOptions, type Request, type Response, Router } from 'express';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { text } from '../lib/text.js';
import { DEMO_ROLES, demoEmail } from './demo.js';
import { AuthError } from './errors.js';
import { requireAuth } from './middleware.js';
import type { OtpService } from './otpService.js';
import type { SessionService } from './sessionService.js';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

const requestOtpBody = z.object({ email });
const verifyOtpBody = z.object({
  email,
  code: z.string().regex(/^\d{6}$/, 'code must be 6 digits'),
  name: text(1, 100).optional(),
});

export function authRouter(deps: {
  config: Config;
  db: Db;
  otp: OtpService;
  sessions: SessionService;
}): Router {
  const { config, db, otp, sessions } = deps;
  const router = Router();

  // The refresh cookie is only ever sent to the auth routes, never to the rest of the API.
  const cookieOptions: CookieOptions = {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
    path: config.cookie.path,
  };
  const setRefreshCookie = (res: Response, token: string) =>
    res.cookie(config.cookie.name, token, {
      ...cookieOptions,
      maxAge: config.refresh.ttlDays * 86_400_000,
    });
  // cookie-parser turns a `j:{...}` cookie into an object, so the type is checked.
  const readRefreshCookie = (req: Request): string | undefined => {
    const raw: unknown = req.cookies?.[config.cookie.name];
    return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
  };
  const clearRefreshCookie = (res: Response) => res.clearCookie(config.cookie.name, cookieOptions);
  const publicUser = (u: { id: string; email: string; name: string; role: string }) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
  });

  // Only registered in demo mode: with DEMO_MODE off there is no such route, so
  // no bug in a check can let anyone in without a code.
  if (config.demoMode) {
    router.post('/demo-login', async (req, res) => {
      const { role } = z.object({ role: z.enum(DEMO_ROLES) }).parse(req.body);
      const user = await db.user.findUnique({ where: { email: demoEmail(config, role) } });
      // The demo data is missing, or was seeded for another ALLOWED_EMAIL_DOMAINS.
      if (!user) throw new AuthError('demo_not_ready', 503);
      if (user.bannedAt) throw new AuthError('account_banned', 403);
      const session = await sessions.issue(user);
      setRefreshCookie(res, session.refreshToken);
      res.json({ accessToken: session.accessToken, user: publicUser(user) });
    });
  }

  router.post('/request-otp', async (req, res) => {
    if (config.demoMode) throw new AuthError('demo_mode', 403);
    const body = requestOtpBody.parse(req.body);
    await otp.requestOtp(body.email);
    res.status(202).json({ ok: true }); // same response for new and existing users
  });

  router.post('/verify-otp', async (req, res) => {
    const body = verifyOtpBody.parse(req.body);
    const user = await otp.verifyOtp(body.email, body.code, body.name);
    const session = await sessions.issue(user);
    setRefreshCookie(res, session.refreshToken);
    res.json({ accessToken: session.accessToken, user: publicUser(user) });
  });

  router.post('/refresh', async (req, res) => {
    const raw = readRefreshCookie(req);
    if (!raw) throw new AuthError('refresh_invalid', 401);
    try {
      const result = await sessions.rotate(raw);
      setRefreshCookie(res, result.refreshToken);
      res.json({ accessToken: result.accessToken, user: publicUser(result.user) });
    } catch (err) {
      if (err instanceof AuthError) clearRefreshCookie(res);
      throw err;
    }
  });

  router.post('/logout', async (req, res) => {
    const raw = readRefreshCookie(req);
    if (raw) await sessions.revoke(raw);
    clearRefreshCookie(res);
    res.status(204).end();
  });

  router.get('/me', requireAuth(config, db), async (req, res) => {
    const user = await db.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user) throw new AuthError('unauthorized', 401);
    res.json({ user: publicUser(user) });
  });

  return router;
}
