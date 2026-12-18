import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { ApiClient } from './lib/api';
import { renderPage, stubApi } from './test/render';

/** A visitor with no session: the first refresh is refused. */
function signedOutApi(): ApiClient {
  return new ApiClient({
    baseUrl: 'http://api.test',
    fetchImpl: vi.fn(async () => new Response('{"error":"unauthorized"}', { status: 401 })),
  });
}

describe('App routes', () => {
  it('shows a signed-out visitor the landing page with the four escrow steps', async () => {
    renderPage(<App />, { api: signedOutApi() });

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: /paid when the item is in your hands/i,
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(
      screen.getByRole('link', { name: /sign in with your college email/i }).getAttribute('href'),
    ).toBe('/login');
  });

  it('shows a signed-in user the listings at the same address', async () => {
    const api = stubApi();
    vi.spyOn(api, 'listings').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(api, 'unreadNotificationCount').mockResolvedValue({ count: 0 });
    renderPage(<App />, { api });

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: "Stuff your seniors don't need anymore",
      }),
    ).toBeTruthy();
    expect(document.title).toMatch(/^Browse/);
  });

  it('sends a signed-out visitor from a private page to sign in', async () => {
    renderPage(<App />, { api: signedOutApi(), route: '/orders' });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
  });

  it('shows the 404 page for an unknown address instead of redirecting', async () => {
    renderPage(<App />, { api: signedOutApi(), route: '/no/such/page' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
    expect(document.title).toMatch(/^Page not found/);
  });
});
