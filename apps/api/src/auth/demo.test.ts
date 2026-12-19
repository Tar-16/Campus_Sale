import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import {
  authHeader,
  baseEnv,
  cookieValue,
  createTestApp,
  createTestDb,
  setCookieLine,
} from '../test/helpers.js';
import { DEMO_ROLES, demoEmail } from './demo.js';

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let demo: ReturnType<typeof createTestApp>;

// The seeded accounts exist for every test, demo mode on or off: what must stop
// a sign-in is the mode, not a missing user.
beforeAll(async () => {
  testDb = await createTestDb();
  demo = createTestApp(testDb.db, { DEMO_MODE: 'true' });
  for (const role of DEMO_ROLES) {
    await testDb.db.user.create({
      data: {
        email: demoEmail(demo.config, role),
        name: role,
        role: role === 'admin' ? 'ADMIN' : 'STUDENT',
      },
    });
  }
});
afterAll(() => testDb.close());

const demoLogin = (app: typeof demo.app, role: unknown) =>
  request(app).post('/auth/demo-login').send({ role });

describe('with DEMO_MODE off', () => {
  it.each([
    ['not set', {}],
    ['empty', { DEMO_MODE: '' }],
    ['false', { DEMO_MODE: 'false' }],
    ['not set, in production', { NODE_ENV: 'production' }],
  ] as [string, Record<string, string>][])('there is no demo login (%s)', async (_what, env) => {
    const { app, config } = createTestApp(testDb.db, env);
    expect(config.demoMode).toBe(false);
    for (const role of DEMO_ROLES) {
      const res = await demoLogin(app, role);
      // Exactly what a path that was never a route answers.
      const unknown = await request(app).post('/auth/no-such-route').send({ role });
      expect([res.status, res.body]).toEqual([unknown.status, unknown.body]);
      expect([res.status, res.body]).toEqual([401, { error: 'unauthorized' }]);
      expect(res.headers['set-cookie']).toBeUndefined();

      // Signed in, where the API would reveal a route, there is none either.
      const { accessToken } = (await demoLogin(demo.app, 'buyer')).body;
      const asUser = await request(app)
        .post('/auth/demo-login')
        .set(authHeader(accessToken))
        .send({ role });
      expect([asUser.status, asUser.body]).toEqual([404, { error: 'not_found' }]);
    }
    expect((await request(app).get('/config')).body).toEqual({ demoMode: false });
  });

  it.each(['1', 'yes', 'on', 'TRUE', 'True', ' true', 'true '])(
    'the API does not start with DEMO_MODE="%s"',
    (DEMO_MODE) => {
      expect(() => loadConfig({ ...baseEnv, DEMO_MODE })).toThrow(/DEMO_MODE/);
    },
  );

  it('codes are still emailed', async () => {
    const { app, emailSender } = createTestApp(testDb.db);
    const email = 'someone@college.edu';
    await request(app).post('/auth/request-otp').send({ email }).expect(202);
    expect(emailSender.lastCodeFor(email)).toMatch(/^\d{6}$/);
  });
});

describe('with DEMO_MODE=true', () => {
  it.each(DEMO_ROLES)('signs in as the %s with a working session', async (role) => {
    const res = await demoLogin(demo.app, role).expect(200);
    expect(res.body.user).toMatchObject({
      email: demoEmail(demo.config, role),
      role: role === 'admin' ? 'ADMIN' : 'STUDENT',
    });
    await request(demo.app).get('/auth/me').set(authHeader(res.body.accessToken)).expect(200);
    const cookie = cookieValue(res, demo.config.cookie.name)!;
    await request(demo.app)
      .post('/auth/refresh')
      .set('Cookie', `${demo.config.cookie.name}=${cookie}`)
      .expect(200);
  });

  it.each(['owner', 'aarav', 'admin@college.edu', '__proto__', null, undefined])(
    'refuses the role %s',
    async (role) => {
      expect((await demoLogin(demo.app, role)).status).toBe(400);
    },
  );

  it('sends no emails and says why', async () => {
    const email = 'new.person@college.edu';
    const res = await request(demo.app).post('/auth/request-otp').send({ email });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('demo_mode');
    expect(demo.emailSender.sent).toHaveLength(0);
    expect(await testDb.db.emailOtp.count({ where: { email } })).toBe(0);
  });

  it('tells the web app', async () => {
    expect((await request(demo.app).get('/config')).body).toEqual({ demoMode: true });
  });

  it('says the demo is not ready when its accounts are missing', async () => {
    const { app } = createTestApp(testDb.db, {
      DEMO_MODE: 'true',
      ALLOWED_EMAIL_DOMAINS: 'other.edu',
    });
    const res = await demoLogin(app, 'buyer');
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('demo_not_ready');
  });

  it('a visitor cannot ban the accounts everyone shares', async () => {
    const admin = (await demoLogin(demo.app, 'admin')).body.accessToken as string;
    const seller = await testDb.db.user.findUniqueOrThrow({
      where: { email: demoEmail(demo.config, 'seller') },
    });
    const ban = (app: typeof demo.app, id: string) =>
      request(app)
        .post(`/admin/users/${id}/ban`)
        .set(authHeader(admin))
        .send({ reason: 'just because' });

    const refused = await ban(demo.app, seller.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe('cannot_ban_demo_account');

    // Anyone else can be banned, and so can these once the demo is off.
    const other = await testDb.db.user.create({ data: { email: 'x@college.edu', name: 'X' } });
    expect((await ban(demo.app, other.id)).status).toBe(204);
    expect((await ban(createTestApp(testDb.db).app, seller.id)).status).toBe(204);
    expect((await demoLogin(demo.app, 'seller')).body.error).toBe('account_banned');
  });
});

describe('settings a host needs', () => {
  const config = (env: Record<string, string>) => loadConfig({ ...baseEnv, ...env });

  it('listens on API_PORT, then the host’s PORT, then 4000', () => {
    expect(config({}).port).toBe(4000);
    expect(config({ PORT: '10000' }).port).toBe(10000);
    expect(config({ PORT: '10000', API_PORT: '4100' }).port).toBe(4100);
  });

  it('finds its public URL from Render unless told otherwise', () => {
    const RENDER_EXTERNAL_URL = 'https://api.onrender.com';
    expect(config({}).apiPublicUrl).toBe('http://localhost:4000');
    expect(config({ RENDER_EXTERNAL_URL }).apiPublicUrl).toBe(RENDER_EXTERNAL_URL);
    expect(
      config({ RENDER_EXTERNAL_URL, API_PUBLIC_URL: 'https://api.example.com/' }).apiPublicUrl,
    ).toBe('https://api.example.com');
  });

  it('COOKIE_SECURE overrides the NODE_ENV default', () => {
    expect(config({ NODE_ENV: 'production' }).cookie.secure).toBe(true);
    expect(config({ NODE_ENV: 'production', COOKIE_SECURE: 'false' }).cookie.secure).toBe(false);
    expect(config({ COOKIE_SECURE: 'true' }).cookie.secure).toBe(true);
    expect(() => config({ COOKIE_SECURE: 'no' })).toThrow(/COOKIE_SECURE/);
  });

  it('COOKIE_PATH is used to set the cookie and to clear it', async () => {
    const { app, config: c } = createTestApp(testDb.db, {
      DEMO_MODE: 'true',
      COOKIE_PATH: '/api/auth',
    });
    const name = c.cookie.name;
    expect(setCookieLine(await demoLogin(app, 'buyer'), name)).toContain('Path=/api/auth;');
    const out = await request(app).post('/auth/logout').expect(204);
    expect(setCookieLine(out, name)).toContain('Path=/api/auth;');
    expect(() => config({ COOKIE_PATH: 'api/auth' })).toThrow(/COOKIE_PATH/);
    expect(() => config({ COOKIE_PATH: '/auth; Domain=x' })).toThrow(/COOKIE_PATH/);
  });
});
