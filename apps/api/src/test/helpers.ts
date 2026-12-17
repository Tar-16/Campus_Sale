import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import request from 'supertest';
import { createApp } from '../app.js';
import { type Config, loadConfig } from '../config.js';
import { MemoryEmailSender } from '../email/sender.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { MemoryRateLimitStore } from '../lib/rateLimit.js';

const migrationsDir = fileURLToPath(new URL('../../prisma/migrations/', import.meta.url));

export const baseEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://unused',
  WEB_ORIGIN: 'http://localhost:5173',
  ALLOWED_EMAIL_DOMAINS: 'college.edu',
  JWT_SECRET: 'test-jwt-secret-test-jwt-secret-1234',
  AUTH_HASH_SECRET: 'test-hash-secret-test-hash-secret-12',
  OTP_RESEND_COOLDOWN_SECONDS: '60',
  MOCK_WEBHOOK_SECRET: 'test-mock-webhook-secret',
  RATE_LIMIT_MAX_REQUESTS: '1000',
};

/** In-process Postgres (PGlite) with every migration applied: no Docker needed. */
export async function createTestDb() {
  const pg = new PGlite();
  const dirs = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const d of dirs) await pg.exec(readFileSync(`${migrationsDir}${d}/migration.sql`, 'utf8'));
  const db = new PrismaClient({ adapter: new PrismaPGlite(pg) });
  return { db, close: () => pg.close() };
}

export function createTestApp(db: PrismaClient, env: Record<string, string> = {}) {
  const config: Config = loadConfig({ ...baseEnv, ...env });
  const emailSender = new MemoryEmailSender();
  const app = createApp({ config, db, emailSender, rateLimitStore: new MemoryRateLimitStore() });
  return { app, config, emailSender };
}

let counter = 0;
export const uniqueEmail = (prefix = 'user') => `${prefix}${Date.now()}${counter++}@college.edu`;

/** Value of a cookie from a response's Set-Cookie header. */
export function cookieValue(res: request.Response, name: string): string | undefined {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const line = raw.find((c) => c.startsWith(`${name}=`));
  return line?.split(';')[0]?.slice(name.length + 1) || undefined;
}

export function setCookieLine(res: request.Response, name: string): string {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  return raw.find((c) => c.startsWith(`${name}=`)) ?? '';
}

/** Full OTP login for a new or existing user; returns tokens and the response. */
export async function login(
  ctx: ReturnType<typeof createTestApp>,
  email: string,
  name = 'Test User',
) {
  await request(ctx.app).post('/auth/request-otp').send({ email }).expect(202);
  const code = ctx.emailSender.lastCodeFor(email)!;
  const res = await request(ctx.app)
    .post('/auth/verify-otp')
    .send({ email, code, name })
    .expect(200);
  return {
    res,
    accessToken: res.body.accessToken as string,
    refreshToken: cookieValue(res, ctx.config.cookie.name)!,
  };
}

/** Pretend the previous code for `email` was sent 2 minutes ago (skips the resend cooldown). */
export async function skipCooldown(db: PrismaClient, email: string) {
  await db.emailOtp.updateMany({
    where: { email },
    data: { createdAt: new Date(Date.now() - 120_000) },
  });
}
