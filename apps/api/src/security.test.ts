import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from './config.js';
import {
  PNG_BYTES,
  type TestUser,
  authHeader,
  baseEnv,
  createListing,
  createTestApp,
  createTestDb,
  signIn,
} from './test/helpers.js';

// Cross-cutting hardening: response headers, the proxy setting, and that no
// route turns malformed input into a 500.

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
let ctx: ReturnType<typeof createTestApp>;
let admin: TestUser;
let student: TestUser;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  ctx = createTestApp(db, { RATE_LIMIT_MAX_REQUESTS: '100000', CHAT_RATE_LIMIT_MAX: '100000' });
  admin = await signIn(ctx, db, { admin: true });
  student = await signIn(ctx, db);
});
afterAll(() => close());

describe('response headers', () => {
  it('sends the security headers and hides the framework', async () => {
    const { headers } = await request(ctx.app).get('/health').expect(200);
    expect(headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['x-powered-by']).toBeUndefined();
    expect(headers['strict-transport-security']).toBeUndefined();
  });

  it('sends HSTS in production', async () => {
    const prod = createTestApp(db, { NODE_ENV: 'production' });
    const { headers } = await request(prod.app).get('/health');
    expect(headers['strict-transport-security']).toMatch(/max-age=\d+/);
  });
});

describe('TRUST_PROXY', () => {
  const hits = async (env: Record<string, string>) => {
    const { app } = createTestApp(db, { ...env, RATE_LIMIT_MAX_REQUESTS: '1' });
    const statuses: number[] = [];
    for (const ip of ['203.0.113.1', '203.0.113.2']) {
      const res = await request(app).post('/auth/logout').set('X-Forwarded-For', ip);
      statuses.push(res.status);
    }
    return statuses;
  };

  it('ignores X-Forwarded-For by default, so it cannot dodge the rate limit', async () => {
    expect(await hits({})).toEqual([204, 429]);
  });

  it('counts each client separately behind a trusted proxy', async () => {
    expect(await hits({ TRUST_PROXY: '1' })).toEqual([204, 204]);
    expect(await hits({ TRUST_PROXY: 'loopback' })).toEqual([204, 204]);
  });

  it('accepts hop counts and addresses, and refuses to trust everyone', () => {
    const parse = (TRUST_PROXY: string) => loadConfig({ ...baseEnv, TRUST_PROXY }).trustProxy;
    expect(parse('0')).toBe(false);
    expect(parse('2')).toBe(2);
    expect(parse('10.0.0.0/8, ::1')).toEqual(['10.0.0.0/8', '::1']);
    for (const bad of ['true', '10.0.0.0/99', 'proxy.internal']) {
      expect(() => parse(bad)).toThrow(/TRUST_PROXY/);
    }
  });
});

describe('configuration', () => {
  it('refuses the placeholder secrets from .env.example', () => {
    const placeholder = 'REPLACE_WITH_DIFFERENT_RANDOM_32+_CHARS';
    for (const name of ['JWT_SECRET', 'AUTH_HASH_SECRET', 'MOCK_WEBHOOK_SECRET']) {
      expect(() => loadConfig({ ...baseEnv, [name]: placeholder })).toThrow(/placeholder/);
    }
  });

  it('reduces WEB_ORIGIN to an origin, so a trailing slash does not break CORS', () => {
    const config = loadConfig({ ...baseEnv, WEB_ORIGIN: 'https://sale.example.edu/' });
    expect(config.webOrigin).toBe('https://sale.example.edu');
  });
});

describe('malformed requests', () => {
  it('answers 4xx, in the API error shape, to requests Express itself rejects', async () => {
    const json = { 'Content-Type': 'application/json', ...authHeader(student.accessToken) };
    const tooBig = await request(ctx.app)
      .post('/listings')
      .set(json)
      .send(JSON.stringify({ description: 'x'.repeat(40_000) }));
    expect([tooBig.status, tooBig.body]).toEqual([413, { error: 'payload_too_large' }]);

    const notJson = await request(ctx.app).post('/listings').set(json).send('{"title":');
    expect([notJson.status, notJson.body]).toEqual([400, { error: 'invalid_request' }]);

    const badEscape = await request(ctx.app)
      .get('/orders/%E0%A4%A')
      .set(authHeader(student.accessToken));
    expect([badEscape.status, badEscape.body]).toEqual([400, { error: 'invalid_request' }]);

    const unknown = await request(ctx.app).get('/nope').set(authHeader(student.accessToken));
    expect([unknown.status, unknown.body]).toEqual([404, { error: 'not_found' }]);
  });

  it('treats a JSON cookie as no refresh token', async () => {
    const cookie = `refresh_token=${encodeURIComponent('j:{"a":1}')}`;
    await request(ctx.app).post('/auth/refresh').set('Cookie', cookie).expect(401);
    await request(ctx.app).post('/auth/logout').set('Cookie', cookie).expect(204);
  });

  it('refuses dates that do not exist', async () => {
    const res = await request(ctx.app).post('/listings').set(authHeader(student.accessToken)).send({
      title: 'Desk lamp',
      description: 'Works fine, warm light.',
      pricePaise: 30000,
      categorySlug: 'other',
      condition: 'GOOD',
      location: 'Hostel 5',
      sellBy: '2099-02-31',
    });
    expect(res.status).toBe(400);
  });

  it("refuses photos for someone else's listing before reading them", async () => {
    const listing = await createListing(db, admin.userId);
    // Too large as well: a 413 would mean the upload was read first.
    const small = createTestApp(db, { UPLOAD_MAX_BYTES: '10' });
    const res = await request(small.app)
      .post(`/listings/${listing.id}/images`)
      .set(authHeader(student.accessToken))
      .attach('images', PNG_BYTES, 'a.png');
    expect([res.status, res.body.error]).toEqual([403, 'not_listing_owner']);
  });
});

interface Layer {
  slash?: boolean;
  route?: { path: string; methods: Record<string, boolean> };
  handle: { stack?: Layer[] };
}

/** Every route the app has registered, so a new one is covered without being listed here. */
function listRoutes(app: Express) {
  const found: { method: 'get' | 'post' | 'put' | 'patch' | 'delete'; path: string }[] = [];
  const walk = (stack: Layer[], prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          found.push({ method: method as 'get', path: prefix + layer.route.path });
        }
      } else if (layer.handle.stack) {
        // authRouter is the only router mounted on a path of its own.
        walk(layer.handle.stack, layer.slash ? prefix : '/auth');
      }
    }
  };
  walk((app.router as unknown as { stack: Layer[] }).stack, '');
  return found;
}

describe('input validation on every route', () => {
  const NUL = 'nul\u0000byte text';
  const bodies: unknown[] = [
    undefined,
    [],
    ['x'],
    { unexpected: true },
    // Every field name any route reads, holding the wrong type...
    ...[null, 7, -1, {}, [NUL], 'x', NUL, 'x'.repeat(1_100)].map((v) => ({
      email: v,
      code: v,
      name: v,
      title: v,
      description: v,
      pricePaise: v,
      categorySlug: v,
      condition: v,
      location: v,
      sellBy: v,
      cashEnabled: v,
      acceptCashDisclaimer: v,
      listingId: v,
      paymentMode: v,
      event: v,
      reason: v,
      decision: v,
      note: v,
      result: v,
      outcome: v,
      body: v,
      targetType: v,
      targetId: v,
      details: v,
      rating: v,
      text: v,
    })),
    // ...and bodies that are valid except for a NUL in the free text.
    { title: NUL },
    { reason: NUL },
    { decision: 'refund', note: NUL },
    { rating: 5, text: NUL },
    { targetType: 'USER', targetId: randomUUID(), reason: 'SPAM', details: NUL },
    { email: 'nul@college.edu', code: '123456', name: NUL },
  ];
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const t = '2026-01-01T00:00:00.000Z';
  const queries = [
    '',
    'q=%00',
    'cursor=garbage',
    `cursor=${b64(null)}`,
    `cursor=${b64({ t: 'never', id: randomUUID() })}`,
    `cursor=${b64({ t, id: 'not-a-uuid' })}`,
    `sort=newest&cursor=${b64({ sort: 'newest', k: t, t, id: 'not-a-uuid' })}`,
    `sort=price_asc&cursor=${b64({ sort: 'price_asc', k: 1.5, t, id: randomUUID() })}`,
    `sort=price_asc&cursor=${b64({ sort: 'price_asc', k: 'x', t, id: randomUUID() })}`,
    'limit=-1&minPrice=abc&condition=BROKEN&role=nobody&status=LOST',
    'limit=1&limit=2&q=a&q=b&cursor=a&cursor=b',
  ];

  it('never answers malformed input with a 500', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const routes = listRoutes(ctx.app);
    // A guard on the guard: if the walk above ever stops finding routes, fail.
    expect(routes.length).toBeGreaterThan(45);

    const failures: string[] = [];
    for (const { method, path } of routes) {
      const ids = path.includes(':') ? ['not-a-uuid', '%00', randomUUID()] : [''];
      for (const id of ids) {
        const url = path.replace(/:\w+/g, id);
        const inputs =
          method === 'get'
            ? queries.map((query) => ({ query, body: undefined }))
            : bodies.map((body) => ({ query: '', body }));
        for (const { query, body } of inputs) {
          const res = await request(ctx.app)
            [method](query ? `${url}?${query}` : url)
            .set(authHeader(admin.accessToken))
            .send(body as object);
          const tag = `${method.toUpperCase()} ${url}?${query} ${JSON.stringify(body)?.slice(0, 80)}`;
          if (res.status >= 500) failures.push(`${res.status} ${tag}`);
          // A malformed id is the caller's mistake, never a hit and never a lookup.
          if (id !== '' && id !== ids[2] && (res.status < 400 || res.status > 404)) {
            failures.push(`${res.status} ${tag}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
    errors.mockRestore();
  }, 120_000);

  it('needs a session everywhere except login, health, config and webhooks', async () => {
    const open = listRoutes(ctx.app).filter(
      ({ path }) =>
        ['/health', '/config', '/webhooks/payments'].includes(path) || path.startsWith('/auth'),
    );
    const isOpen = new Set(open.map((r) => `${r.method} ${r.path}`));
    expect(isOpen).toEqual(
      new Set([
        'get /health',
        'get /config',
        'post /webhooks/payments',
        'post /auth/request-otp',
        'post /auth/verify-otp',
        'post /auth/refresh',
        'post /auth/logout',
        'get /auth/me',
      ]),
    );
    for (const { method, path } of listRoutes(ctx.app)) {
      if (isOpen.has(`${method} ${path}`)) continue;
      const res = await request(ctx.app)[method](path.replace(/:\w+/g, randomUUID()));
      expect([path, res.status]).toEqual([path, 401]);
    }
  });

  it('needs an admin on every /admin route', async () => {
    const routes = listRoutes(ctx.app).filter((r) => r.path.startsWith('/admin'));
    expect(routes.length).toBeGreaterThan(6);
    for (const { method, path } of routes) {
      const res = await request(ctx.app)
        [method](path.replace(/:\w+/g, randomUUID()))
        .set(authHeader(student.accessToken));
      expect([path, res.status]).toEqual([path, 403]);
    }
  });
});
