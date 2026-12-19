import { describe, expect, it } from 'vitest';
import { assertResetAllowed } from './guard.js';

const check =
  (url: string | undefined, env: Record<string, string> = {}) =>
  () =>
    assertResetAllowed({ DATABASE_URL: url, NODE_ENV: 'development', ...env });

const ALLOW = { ALLOW_REMOTE_RESET: 'true' };
const REMOTE = 'postgresql://u:p@ep-demo.neon.tech/campus_sale?sslmode=require';

describe('demo:reset guard', () => {
  it.each([
    'postgresql://campus:campus@localhost:5433/campus_sale?schema=public',
    'postgres://campus:campus@127.0.0.1/campus_sale',
    'postgresql://campus:campus@[::1]:5433/campus_sale',
    'postgresql://campus:campus@LOCALHOST:5433/campus_sale',
  ])('accepts %s', (url) => {
    expect(check(url)()).toMatchObject({ database: 'campus_sale', remote: false });
  });

  it.each([
    ['a remote host', 'postgresql://u:p@db.example.com:5432/campus_sale'],
    ['a private address', 'postgresql://u:p@10.0.0.5:5432/campus_sale'],
    [
      'a host that only starts with localhost',
      'postgresql://u:p@localhost.example.com/campus_sale',
    ],
    ['localhost in the user name', 'postgresql://localhost:x@db.example.com/campus_sale'],
    ['localhost in the password', 'postgresql://u:%40localhost@db.example.com/campus_sale'],
    ['localhost in the path', 'postgresql://u:p@db.example.com/localhost'],
  ])('refuses %s', (_what, url) => {
    expect(check(url)).toThrow(/refuses to run.*not localhost/);
  });

  // ALLOW_REMOTE_RESET is about the host only: these stay refused with it.
  describe.each([
    ['without ALLOW_REMOTE_RESET', {}],
    ['even with ALLOW_REMOTE_RESET=true', ALLOW],
  ])('%s', (_when, env) => {
    it.each([
      ['several hosts', 'postgresql://u:p@localhost,db.example.com/campus_sale'],
      ['a host override', 'postgresql://u:p@localhost/campus_sale?host=db.example.com'],
      ['a hostaddr override', 'postgresql://u:p@localhost/campus_sale?HOSTADDR=10.0.0.5'],
      ['another schema', 'postgresql://u:p@localhost/campus_sale?schema=billing'],
      ['no host', 'postgresql:///campus_sale'],
      ['no database', 'postgresql://u:p@localhost/'],
      ['another protocol', 'mysql://u:p@localhost/campus_sale'],
      ['not a URL', 'localhost'],
      ['an empty string', ''],
      ['nothing', undefined],
    ])('refuses %s', (_what, url) => {
      expect(check(url, env)).toThrow(/refuses to run/);
    });

    it('refuses with NODE_ENV=production', () => {
      const production = { ...env, NODE_ENV: 'production' };
      expect(check('postgresql://u:p@localhost/campus_sale', production)).toThrow(/production/);
      expect(check(REMOTE, production)).toThrow(/production/);
    });
  });

  it('accepts a remote host when ALLOW_REMOTE_RESET=true', () => {
    expect(check(REMOTE, ALLOW)()).toEqual({
      host: 'ep-demo.neon.tech',
      port: '5432',
      database: 'campus_sale',
      remote: true,
    });
  });

  it.each(['', 'false', '1', 'yes', 'TRUE', ' true'])(
    'still refuses a remote host when ALLOW_REMOTE_RESET is "%s"',
    (value) => {
      expect(check(REMOTE, { ALLOW_REMOTE_RESET: value })).toThrow(/ALLOW_REMOTE_RESET/);
    },
  );
});
