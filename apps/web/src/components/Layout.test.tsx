import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, PublicUser } from '../lib/api';
import type { AppNotification } from '../lib/trust';
import { renderPage, stubApi, testUser } from '../test/render';
import { Layout } from './Layout';

const note = (overrides: Partial<AppNotification>): AppNotification => ({
  id: 'n1',
  type: 'NEW_MESSAGE',
  body: 'Rohan: Hi',
  link: '/messages/c1',
  orderId: null,
  conversationId: 'c1',
  read: false,
  createdAt: new Date().toISOString(),
  ...overrides,
});

function render(items: AppNotification[] = [], role: PublicUser['role'] = 'STUDENT'): ApiClient {
  const api = stubApi();
  vi.spyOn(api, 'refresh').mockImplementation(async () => {
    (api as unknown as { emitSession: (u: PublicUser) => void }).emitSession({ ...testUser, role });
    return 'tok';
  });
  vi.spyOn(api, 'unreadNotificationCount').mockResolvedValue({ count: items.length });
  vi.spyOn(api, 'notifications').mockResolvedValue({ items, nextCursor: null });
  renderPage(<Layout />, { api });
  return api;
}

describe('Layout', () => {
  it('counts unread conversations on the Messages tab, and nothing else', async () => {
    render([
      note({ id: 'n1' }),
      note({ id: 'n2', conversationId: 'c2' }),
      note({ id: 'n3', conversationId: 'c3', read: true }),
      note({ id: 'n4', type: 'ORDER_STATUS', conversationId: null }),
    ]);
    expect(await screen.findByRole('link', { name: 'Messages 2 unread' })).toBeTruthy();
  });

  it('shows the admin tabs to admins only', async () => {
    render();
    expect(await screen.findByRole('link', { name: 'Browse' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Moderation' })).toBeNull();
  });

  it('shows an admin the admin tabs', async () => {
    render([], 'ADMIN');
    expect(await screen.findByRole('link', { name: 'Disputes' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Moderation' })).toBeTruthy();
  });

  it('signs out from the account menu, which Escape closes', async () => {
    const api = render();
    const logout = vi.spyOn(api, 'logout').mockResolvedValue(undefined);
    const u = userEvent.setup();
    const account = await screen.findByRole('button', { name: 'Asha account menu' });
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();

    await u.click(account);
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    await u.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(document.activeElement).toBe(account);

    await u.click(account);
    await u.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(logout).toHaveBeenCalled());
  });
});
