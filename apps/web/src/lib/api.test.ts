import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from './api';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const user = { id: 'u1', email: 'a@college.edu', name: 'A', role: 'STUDENT' as const };

/** Records calls and answers them from a queue keyed by path. */
function fakeFetch(handler: (path: string, init: RequestInit) => Response) {
  const calls: { path: string; init: RequestInit }[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input).replace('http://api.test', '');
    calls.push({ path, init });
    return handler(path, init);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const clientWith = (handler: (path: string, init: RequestInit) => Response) => {
  const { impl, calls } = fakeFetch(handler);
  return { api: new ApiClient({ baseUrl: 'http://api.test', fetchImpl: impl }), calls };
};

describe('ApiClient', () => {
  it('sends credentials and the bearer token', async () => {
    const { api, calls } = clientWith(() => json({ user }));
    api.setAccessToken('tok');
    await api.me();
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(calls[0]!.init.credentials).toBe('include');
    expect(headers['Authorization']).toBe('Bearer tok');
  });

  it('omits the header when there is no token', async () => {
    const { api, calls } = clientWith(() => json({ ok: true }));
    await api.requestOtp('a@college.edu');
    expect((calls[0]!.init.headers as Record<string, string>)['Authorization']).toBeUndefined();
  });

  it('throws ApiError carrying the code and details', async () => {
    const { api } = clientWith(() =>
      json({ error: 'resend_cooldown', retryAfterSeconds: 42 }, 429),
    );
    const err = await api.requestOtp('a@college.edu').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(429);
    expect((err as ApiError).code).toBe('resend_cooldown');
    expect((err as ApiError).retryAfterSeconds).toBe(42);
  });

  it('refreshes once on 401 and replays the request', async () => {
    let refreshed = false;
    const { api, calls } = clientWith((path) => {
      if (path === '/auth/refresh') {
        refreshed = true;
        return json({ accessToken: 'new-tok', user });
      }
      return refreshed ? json({ user }) : json({ error: 'unauthorized' }, 401);
    });
    api.setAccessToken('stale');
    const seen: string[] = [];
    api.subscribe({ onSession: (u) => seen.push(u.id) });

    await expect(api.me()).resolves.toEqual({ user });
    expect(calls.map((c) => c.path)).toEqual(['/auth/me', '/auth/refresh', '/auth/me']);
    // The replay carries the refreshed token, and the UI learned about the user.
    expect((calls[2]!.init.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer new-tok',
    );
    expect(seen).toEqual(['u1']);
  });

  it('shares one refresh between calls that fail together', async () => {
    let refreshed = false;
    const { api, calls } = clientWith((path) => {
      if (path === '/auth/refresh') {
        refreshed = true;
        return json({ accessToken: 'new-tok', user });
      }
      return refreshed ? json({ user }) : json({ error: 'unauthorized' }, 401);
    });
    api.setAccessToken('stale');

    await Promise.all([api.me(), api.me(), api.me()]);
    // Rotation makes a second concurrent refresh look like a replay to the API,
    // so there must be exactly one.
    expect(calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
  });

  it('gives up and signs out when the refresh itself fails', async () => {
    const { api, calls } = clientWith((path) =>
      path === '/auth/refresh'
        ? json({ error: 'refresh_reused' }, 401)
        : json({ error: 'unauthorized' }, 401),
    );
    api.setAccessToken('stale');
    const signedOut = vi.fn();
    api.subscribe({ onSignedOut: signedOut });

    await expect(api.me()).rejects.toBeInstanceOf(ApiError);
    expect(signedOut).toHaveBeenCalledOnce();
    expect(api.hasAccessToken()).toBe(false);
    // One attempt, one refresh, no loop.
    expect(calls.map((c) => c.path)).toEqual(['/auth/me', '/auth/refresh']);
  });

  it('does not retry a request twice', async () => {
    const { api, calls } = clientWith((path) =>
      path === '/auth/refresh'
        ? json({ accessToken: 'new-tok', user })
        : json({ error: 'unauthorized' }, 401),
    );
    api.setAccessToken('stale');
    await expect(api.me()).rejects.toBeInstanceOf(ApiError);
    expect(calls.map((c) => c.path)).toEqual(['/auth/me', '/auth/refresh', '/auth/me']);
  });

  it('treats 204 as an empty success', async () => {
    const { api } = clientWith(() => new Response(null, { status: 204 }));
    await expect(api.logout()).resolves.toBeUndefined();
  });

  it('clears the session on logout even if the call fails', async () => {
    const { api } = clientWith(() => json({ error: 'internal_error' }, 500));
    api.setAccessToken('tok');
    const signedOut = vi.fn();
    api.subscribe({ onSignedOut: signedOut });
    await expect(api.logout()).rejects.toBeInstanceOf(ApiError);
    expect(api.hasAccessToken()).toBe(false);
    expect(signedOut).toHaveBeenCalledOnce();
  });
});

describe('ApiClient and a banned account', () => {
  it('a 403 account_banned ends the session instead of refreshing', async () => {
    const { api, calls } = clientWith(() => json({ error: 'account_banned' }, 403));
    api.setAccessToken('tok');
    const signedOut = vi.fn();
    api.subscribe({ onSignedOut: signedOut });

    await expect(api.me()).rejects.toMatchObject({ status: 403, code: 'account_banned' });
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(api.hasAccessToken()).toBe(false);
    // No refresh attempt: a ban is not an expired token.
    expect(calls.map((c) => c.path)).toEqual(['/auth/me']);
  });

  it('an ordinary 403 leaves the session alone', async () => {
    const { api } = clientWith(() => json({ error: 'forbidden' }, 403));
    api.setAccessToken('tok');
    await expect(api.me()).rejects.toBeInstanceOf(ApiError);
    expect(api.hasAccessToken()).toBe(true);
  });
});
