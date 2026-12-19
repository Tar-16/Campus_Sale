import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import source from '../vercel.ts?raw';

// vercel.ts runs on Vercel: at build time with the project's env vars, and on the
// import screen without them.
const load = async (API_ORIGIN?: string) => {
  vi.stubEnv('API_ORIGIN', API_ORIGIN);
  return (await import('../vercel')).config;
};

const DEFAULT = 'https://campus-sale-api.onrender.com';

describe('vercel.ts', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['not set', undefined, DEFAULT],
    ['empty', '', DEFAULT],
    ['set', 'https://other-api.example.com/', 'https://other-api.example.com'],
  ])('is complete with API_ORIGIN %s', async (_when, value, origin) => {
    const config = await load(value);
    expect(config.rewrites).toEqual([
      { source: '/api/:path*', destination: `${origin}/:path*` },
      // Last, or it would swallow the API's requests.
      { source: '/((?!assets/|demo/).*)', destination: '/index.html' },
    ]);
    expect(config.buildCommand).toBe(`VITE_API_URL=/api VITE_SOCKET_URL=${origin} npm run build`);
  });

  it('spells out every destination, so reading the file without running it finds them', () => {
    const rewrites = /\n {2}rewrites: \[\n(.*?)\n {2}\],/s.exec(source)![1]!;
    const count = (pattern: RegExp) => rewrites.match(pattern)?.length;
    expect(count(/\bsource: '/g)).toBe(2);
    expect(count(/\bdestination: '[^'$]+'/g)).toBe(2);
  });

  it.each(['other-api.example.com', 'http://other-api.example.com'])(
    'fails the build when API_ORIGIN is %s',
    async (value) => {
      await expect(load(value)).rejects.toThrow(/API_ORIGIN/);
    },
  );
});
