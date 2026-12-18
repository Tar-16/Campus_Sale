import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AppNotification } from '../lib/trust';
import { renderPage, stubApi } from '../test/render';
import { NotificationBell } from './NotificationBell';

const note = (overrides: Partial<AppNotification> = {}): AppNotification => ({
  id: 'n1',
  type: 'ORDER_STATUS',
  body: '“Cycle” has been paid for. Arrange the handover with the buyer.',
  link: '/orders/o1',
  orderId: 'o1',
  conversationId: null,
  read: false,
  createdAt: new Date().toISOString(),
  ...overrides,
});

describe('NotificationBell', () => {
  it('shows the unread count from the API in its accessible name', async () => {
    const api = stubApi();
    vi.spyOn(api, 'unreadNotificationCount').mockResolvedValue({ count: 3 });
    renderPage(<NotificationBell />, { api });
    expect(await screen.findByRole('button', { name: 'Notifications, 3 unread' })).toBeTruthy();
  });

  it('opens the list, and "Mark all read" clears it', async () => {
    const api = stubApi();
    const count = vi
      .spyOn(api, 'unreadNotificationCount')
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 });
    vi.spyOn(api, 'notifications').mockResolvedValue({ items: [note()], nextCursor: null });
    const readAll = vi.spyOn(api, 'markAllNotificationsRead').mockResolvedValue(undefined);
    const u = userEvent.setup();
    renderPage(<NotificationBell />, { api });

    await u.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    expect(await screen.findByText(/has been paid for/)).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(readAll).toHaveBeenCalled());
    await waitFor(() => expect(count).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeTruthy();
  });

  it('clicking an unread notification marks it read', async () => {
    const api = stubApi();
    vi.spyOn(api, 'unreadNotificationCount').mockResolvedValue({ count: 1 });
    vi.spyOn(api, 'notifications').mockResolvedValue({ items: [note()], nextCursor: null });
    const readOne = vi.spyOn(api, 'markNotificationRead').mockResolvedValue(undefined);
    const u = userEvent.setup();
    renderPage(<NotificationBell />, { api });
    await u.click(await screen.findByRole('button', { name: /Notifications/ }));
    await u.click(await screen.findByText(/has been paid for/));
    await waitFor(() => expect(readOne).toHaveBeenCalledWith('n1'));
  });

  it('says so when there is nothing', async () => {
    const api = stubApi();
    vi.spyOn(api, 'unreadNotificationCount').mockResolvedValue({ count: 0 });
    vi.spyOn(api, 'notifications').mockResolvedValue({ items: [], nextCursor: null });
    const u = userEvent.setup();
    renderPage(<NotificationBell />, { api });
    await u.click(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText('Nothing yet.')).toBeTruthy();
  });
});
