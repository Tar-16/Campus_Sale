import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// vercel.ts runs on Vercel, at build time, with the project's env vars.
const load = async (API_ORIGIN?: string) => {
  vi.stubEnv('API_ORIGIN', API_ORIGIN);
  return (await import('../vercel')).config;
};

describe('vercel.ts', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllEnvs());

  it('forwards /api to the API, and only then falls back to index.html', async () => {
    const { rewrites, buildCommand } = await load('https://sale-api.onrender.com/');
    expect(rewrites[0]).toEqual({
      source: '/api/:path*',
      destination: 'https://sale-api.onrender.com/:path*',
    });
    expect(rewrites[1]!.destination).toBe('/index.html');
    expect(buildCommand).toContain('VITE_API_URL=/api ');
    expect(buildCommand).toContain('VITE_SOCKET_URL=https://sale-api.onrender.com ');
  });

  it.each([undefined, '', 'sale-api.onrender.com', 'http://sale-api.onrender.com'])(
    'fails the build when API_ORIGIN is %s',
    async (value) => {
      await expect(load(value)).rejects.toThrow(/API_ORIGIN/);
    },
  );
});
