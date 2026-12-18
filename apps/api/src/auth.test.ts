import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openForToken } from './auth/crypto.js';
import { requireAuth, requireRole } from './auth/middleware.js';
import { loadConfig } from './config.js';
import {
  baseEnv,
  cookieValue,
  createTestApp,
  createTestDb,
  login,
  setCookieLine,
  skipCooldown,
  uniqueEmail,
} from './test/helpers.js';

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let ctx: ReturnType<typeof createTestApp>;
const COOKIE = 'refresh_token';

beforeAll(async () => {
  testDb = await createTestDb();
  ctx = createTestApp(testDb.db);
});
afterAll(() => testDb.close());

const requestOtp = (email: string) => request(ctx.app).post('/auth/request-otp').send({ email });
const verify = (body: object) => request(ctx.app).post('/auth/verify-otp').send(body);
const wrongCode = (real: string) => (real === '000000' ? '111111' : '000000');
/** Expire any open grace window for a user, so re-presentation counts as replay. */
const closeGraceWindows = (userId: string) =>
  testDb.db.refreshToken.updateMany({
    where: { userId, graceUntil: { not: null } },
    data: { graceUntil: new Date(Date.now() - 1000) },
  });

describe('POST /auth/request-otp', () => {
  it('rejects a domain that is not allowlisted and sends nothing', async () => {
    const email = 'someone@gmail.com';
    const res = await requestOtp(email);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('email_domain_not_allowed');
    expect(ctx.emailSender.lastCodeFor(email)).toBeUndefined();
  });

  it('rejects a subdomain of an allowed domain (exact match only)', async () => {
    expect((await requestOtp('x@evil.college.edu')).status).toBe(400);
  });

  it('trims and lowercases the email, and stores a hash, never the code', async () => {
    const email = uniqueEmail('mixed');
    const res = await requestOtp(`  ${email.toUpperCase()}  `);
    expect(res.status).toBe(202);
    const code = ctx.emailSender.lastCodeFor(email)!;
    expect(code).toMatch(/^\d{6}$/);
    const row = await testDb.db.emailOtp.findFirstOrThrow({ where: { email } });
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.codeHash).not.toContain(code);
  });

  it('responds identically for an existing and a brand-new user', async () => {
    const existing = uniqueEmail('existing');
    await login(ctx, existing);
    await skipCooldown(testDb.db, existing);
    const a = await requestOtp(existing);
    const b = await requestOtp(uniqueEmail('new'));
    expect(a.status).toBe(b.status);
    expect(a.body).toEqual(b.body);
  });

  it('enforces the resend cooldown', async () => {
    const email = uniqueEmail('cool');
    expect((await requestOtp(email)).status).toBe(202);
    const again = await requestOtp(email);
    expect(again.status).toBe(429);
    expect(again.body.error).toBe('resend_cooldown');
    expect(again.body.retryAfterSeconds).toBeGreaterThan(0);

    // Once the cooldown has passed a new code is allowed, and it supersedes the old one.
    const old = ctx.emailSender.lastCodeFor(email)!;
    await testDb.db.emailOtp.updateMany({
      where: { email },
      data: { createdAt: new Date(Date.now() - 120_000), expiresAt: new Date(Date.now() + 60_000) },
    });
    expect((await requestOtp(email)).status).toBe(202);
    const fresh = ctx.emailSender.lastCodeFor(email)!;
    const res = await verify({ email, code: old === fresh ? wrongCode(fresh) : old, name: 'A' });
    expect(res.status).toBe(401);
  });
});

describe('POST /auth/verify-otp', () => {
  it('rejects a wrong code and counts the attempt', async () => {
    const email = uniqueEmail('wrong');
    await requestOtp(email);
    const real = ctx.emailSender.lastCodeFor(email)!;
    const res = await verify({ email, code: wrongCode(real), name: 'A' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('otp_invalid');
    const row = await testDb.db.emailOtp.findFirstOrThrow({ where: { email } });
    expect(row.attempts).toBe(1);
  });

  it('locks the code after too many attempts, even for the right code', async () => {
    const email = uniqueEmail('lock');
    await requestOtp(email);
    const real = ctx.emailSender.lastCodeFor(email)!;
    for (let i = 0; i < ctx.config.otp.maxAttempts; i++) {
      expect((await verify({ email, code: wrongCode(real), name: 'A' })).status).toBe(401);
    }
    const res = await verify({ email, code: real, name: 'A' });
    expect(res.status).toBe(429);
    expect(res.body.error).toBe('too_many_attempts');
  });

  it('rejects an expired code', async () => {
    const email = uniqueEmail('expired');
    await requestOtp(email);
    const real = ctx.emailSender.lastCodeFor(email)!;
    await testDb.db.emailOtp.updateMany({
      where: { email },
      data: {
        createdAt: new Date(Date.now() - 20 * 60_000),
        expiresAt: new Date(Date.now() - 10 * 60_000),
      },
    });
    const res = await verify({ email, code: real, name: 'A' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('otp_expired');
  });

  it('requires a name for a new user without consuming the code', async () => {
    const email = uniqueEmail('noname');
    await requestOtp(email);
    const code = ctx.emailSender.lastCodeFor(email)!;
    const first = await verify({ email, code });
    expect(first.status).toBe(400);
    expect(first.body.error).toBe('name_required');
    const second = await verify({ email, code, name: '  Asha  ' });
    expect(second.status).toBe(200);
    expect(second.body.user).toMatchObject({ email, name: 'Asha', role: 'STUDENT' });
  });

  it('creates the user, sets a hardened refresh cookie, and the access token works', async () => {
    const email = uniqueEmail('ok');
    const { res, accessToken } = await login(ctx, email);
    const cookie = setCookieLine(res, COOKIE);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toMatch(/Secure/i); // NODE_ENV=test
    const me = await request(ctx.app).get('/auth/me').set('Authorization', `Bearer ${accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(email);
  });

  it('cannot use the same code twice', async () => {
    const email = uniqueEmail('twice');
    await requestOtp(email);
    const code = ctx.emailSender.lastCodeFor(email)!;
    expect((await verify({ email, code, name: 'A' })).status).toBe(200);
    expect((await verify({ email, code, name: 'A' })).status).toBe(401);
  });

  it('stores only a hash of the refresh token', async () => {
    const { refreshToken } = await login(ctx, uniqueEmail('hash'));
    const rows = await testDb.db.refreshToken.findMany({ where: { tokenHash: refreshToken } });
    expect(rows).toHaveLength(0);
  });
});

describe('cookie Secure flag follows NODE_ENV', () => {
  it('sets Secure in production only', async () => {
    const prod = createTestApp(testDb.db, { NODE_ENV: 'production' });
    expect(prod.config.cookie.secure).toBe(true);
    const { res } = await login(prod, uniqueEmail('prod'));
    expect(setCookieLine(res, COOKIE)).toMatch(/Secure/i);
    expect(ctx.config.cookie.secure).toBe(false);
  });
});

describe('POST /auth/refresh', () => {
  it('rotates: old token revoked and linked to its replacement', async () => {
    const { refreshToken: t1 } = await login(ctx, uniqueEmail('rot'));
    const res = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    expect(res.status).toBe(200);
    const t2 = cookieValue(res, COOKIE)!;
    expect(t2).toBeTruthy();
    expect(t2).not.toBe(t1);
    expect(res.body.accessToken).toBeTruthy();

    const rows = await testDb.db.refreshToken.findMany({
      where: { userId: res.body.user.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.revokedAt).not.toBeNull();
    expect(rows[0]!.replacedById).toBe(rows[1]!.id);
    expect(rows[1]!.revokedAt).toBeNull();
  });

  it('detects reuse of a revoked token and revokes the whole family', async () => {
    const { refreshToken: t1 } = await login(ctx, uniqueEmail('reuse'));
    const r2 = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    const t2 = cookieValue(r2, COOKIE)!;
    const r3 = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t2}`);
    const t3 = cookieValue(r3, COOKIE)!;
    expect(r3.status).toBe(200);

    // Past the grace window, so this is a genuine replay and not a client retry.
    await closeGraceWindows(r3.body.user.id);

    // Attacker (or stale client) replays the long-revoked first token.
    const replay = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    expect(replay.status).toBe(401);
    expect(replay.body.error).toBe('refresh_reused');

    // The legitimate, newest token is now dead too.
    const after = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t3}`);
    expect(after.status).toBe(401);
    const live = await testDb.db.refreshToken.count({
      where: { userId: r3.body.user.id, revokedAt: null },
    });
    expect(live).toBe(0);
  });

  it('returns the SAME replacement when a just-rotated token is presented again', async () => {
    const { refreshToken: t1 } = await login(ctx, uniqueEmail('grace'));
    const first = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    const t2 = cookieValue(first, COOKIE)!;
    expect(first.status).toBe(200);

    // A duplicate or retried refresh inside the window: same token back, no replay.
    const again = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    expect(again.status).toBe(200);
    expect(cookieValue(again, COOKIE)).toBe(t2);
    expect(again.body.error).toBeUndefined();

    // t2 is still the live token afterwards, and still rotates normally.
    const onwards = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t2}`);
    expect(onwards.status).toBe(200);
    expect(cookieValue(onwards, COOKIE)).not.toBe(t2);
  });

  it('treats re-presentation as replay once the grace window has closed', async () => {
    const { refreshToken: t1 } = await login(ctx, uniqueEmail('graceover'));
    const first = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    const t2 = cookieValue(first, COOKIE)!;

    // Backdate the window rather than waiting 30 real seconds.
    await closeGraceWindows(first.body.user.id);

    const late = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    expect(late.status).toBe(401);
    expect(late.body.error).toBe('refresh_reused');
    // The replay still takes the whole family down.
    const after = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t2}`);
    expect(after.status).toBe(401);
  });

  it('serves concurrent refreshes of one token with a single replacement', async () => {
    const { refreshToken: t1 } = await login(ctx, uniqueEmail('concurrent'));
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const tokens = new Set(results.map((r) => cookieValue(r, COOKIE)));
    expect(tokens.size).toBe(1);
    expect(tokens.has(t1)).toBe(false);
  });

  it('stores the grace replacement sealed, not in the clear', async () => {
    const { refreshToken: t1 } = await login(ctx, uniqueEmail('sealed'));
    const res = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    const t2 = cookieValue(res, COOKIE)!;
    const row = await testDb.db.refreshToken.findFirstOrThrow({
      where: { userId: res.body.user.id, graceToken: { not: null } },
    });
    expect(row.graceToken).not.toContain(t2);
    // Only the holder of the raw token can open it.
    expect(openForToken(ctx.config.hashSecret, t1, row.graceToken!)).toBe(t2);
    expect(openForToken(ctx.config.hashSecret, 'some-other-token', row.graceToken!)).toBeNull();
  });

  it('wipes stored grace blobs when a replay revokes the family', async () => {
    const { refreshToken: t1 } = await login(ctx, uniqueEmail('graceclosed'));
    const r2 = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    const t2 = cookieValue(r2, COOKIE)!;
    const userId = r2.body.user.id as string;
    // t2 rotates on, so two rows now carry a sealed replacement.
    await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t2}`);
    const sealed = await testDb.db.refreshToken.count({
      where: { userId, graceToken: { not: null } },
    });
    expect(sealed).toBe(2);

    await closeGraceWindows(userId);
    const replay = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=${t1}`);
    expect(replay.body.error).toBe('refresh_reused');

    // Nothing sealed is left to hand out, and every token is dead.
    const rows = await testDb.db.refreshToken.findMany({ where: { userId } });
    expect(rows.every((r) => r.graceToken === null && r.graceUntil === null)).toBe(true);
    expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
  });

  it('rejects a missing, unknown or expired refresh token', async () => {
    expect((await request(ctx.app).post('/auth/refresh')).status).toBe(401);
    const bogus = await request(ctx.app).post('/auth/refresh').set('Cookie', `${COOKIE}=nope`);
    expect(bogus.status).toBe(401);

    const { refreshToken } = await login(ctx, uniqueEmail('exp'));
    await testDb.db.refreshToken.updateMany({
      data: {
        createdAt: new Date(Date.now() - 10 * 86_400_000),
        expiresAt: new Date(Date.now() - 86_400_000),
      },
    });
    const res = await request(ctx.app)
      .post('/auth/refresh')
      .set('Cookie', `${COOKIE}=${refreshToken}`);
    expect(res.status).toBe(401);
  });
});

describe('POST /auth/logout', () => {
  it('revokes the token and clears the cookie', async () => {
    const { refreshToken } = await login(ctx, uniqueEmail('out'));
    const out = await request(ctx.app)
      .post('/auth/logout')
      .set('Cookie', `${COOKIE}=${refreshToken}`);
    expect(out.status).toBe(204);
    expect(setCookieLine(out, COOKIE)).toMatch(/Expires=Thu, 01 Jan 1970/);
    const after = await request(ctx.app)
      .post('/auth/refresh')
      .set('Cookie', `${COOKIE}=${refreshToken}`);
    expect(after.status).toBe(401);
  });

  it('is idempotent without a cookie', async () => {
    expect((await request(ctx.app).post('/auth/logout')).status).toBe(204);
  });
});

describe('requireAuth / requireRole', () => {
  const guarded = () => {
    const config = loadConfig(baseEnv);
    const app = express();
    app.get('/any', requireAuth(config, testDb.db), (req, res) =>
      res.json({ id: req.auth!.userId }),
    );
    app.get('/admin', requireAuth(config, testDb.db), requireRole('ADMIN'), (_req, res) =>
      res.json({ ok: true }),
    );
    return app;
  };

  it('401 without or with a bad token, 200 with a valid one', async () => {
    const app = guarded();
    expect((await request(app).get('/any')).status).toBe(401);
    expect((await request(app).get('/any').set('Authorization', 'Bearer junk')).status).toBe(401);
    const { accessToken } = await login(ctx, uniqueEmail('auth'));
    expect(
      (await request(app).get('/any').set('Authorization', `Bearer ${accessToken}`)).status,
    ).toBe(200);
  });

  it('403 for a student, 200 for an admin', async () => {
    const app = guarded();
    const email = uniqueEmail('role');
    const { accessToken } = await login(ctx, email);
    expect(
      (await request(app).get('/admin').set('Authorization', `Bearer ${accessToken}`)).status,
    ).toBe(403);

    await testDb.db.user.update({ where: { email }, data: { role: 'ADMIN' } });
    await skipCooldown(testDb.db, email);
    const refreshed = await login(ctx, email); // new login picks up the new role
    expect(
      (await request(app).get('/admin').set('Authorization', `Bearer ${refreshed.accessToken}`))
        .status,
    ).toBe(200);
  });
});

describe('rate limiting and CORS', () => {
  it('returns 429 once the per-IP limit on /auth is exceeded', async () => {
    const limited = createTestApp(testDb.db, { RATE_LIMIT_MAX_REQUESTS: '3' });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await request(limited.app).post('/auth/logout')).status);
    }
    expect(statuses).toEqual([204, 204, 204, 429, 429]);
  });

  it('allows credentialed requests from WEB_ORIGIN only', async () => {
    const ok = await request(ctx.app)
      .options('/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const bad = await request(ctx.app)
      .options('/auth/refresh')
      .set('Origin', 'http://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(bad.headers['access-control-allow-origin']).toBe('http://localhost:5173'); // never echoes the attacker origin
  });
});

describe('config validation', () => {
  it('fails fast on missing or weak settings', () => {
    expect(() => loadConfig({ ...baseEnv, ALLOWED_EMAIL_DOMAINS: '' })).toThrow(
      /ALLOWED_EMAIL_DOMAINS/,
    );
    expect(() => loadConfig({ ...baseEnv, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ ...baseEnv, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...baseEnv, MOCK_WEBHOOK_SECRET: 'tooshort' })).toThrow(
      /MOCK_WEBHOOK_SECRET/,
    );
  });
  it('defaults the payment provider to the mock one', () => {
    expect(loadConfig(baseEnv).payments.provider).toBe('mock');
    expect(loadConfig({ ...baseEnv, PAYMENT_PROVIDER: 'razorpay' }).payments.provider).toBe(
      'razorpay',
    );
    expect(() => loadConfig({ ...baseEnv, PAYMENT_PROVIDER: 'stripe' })).toThrow();
  });
  it('parses the domain allowlist', () => {
    expect(
      loadConfig({ ...baseEnv, ALLOWED_EMAIL_DOMAINS: ' College.edu, @cs.college.edu ' })
        .allowedEmailDomains,
    ).toEqual(['college.edu', 'cs.college.edu']);
  });
});
