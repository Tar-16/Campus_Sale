import { describe, expect, it } from 'vitest';
import { assertLocalDatabase } from './guard.js';

const check =
  (url: string | undefined, env = 'development') =>
  () =>
    assertLocalDatabase(url, env);

describe('demo:reset guard', () => {
  it.each([
    'postgresql://campus:campus@localhost:5433/campus_sale?schema=public',
    'postgres://campus:campus@127.0.0.1/campus_sale',
    'postgresql://campus:campus@[::1]:5433/campus_sale',
    'postgresql://campus:campus@LOCALHOST:5433/campus_sale',
  ])('accepts %s', (url) => {
    expect(check(url)().database).toBe('campus_sale');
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
    expect(check(url)).toThrow(/refuses to run/);
  });

  it('refuses in production even on localhost', () => {
    expect(check('postgresql://u:p@localhost/campus_sale', 'production')).toThrow(/production/);
  });
});
