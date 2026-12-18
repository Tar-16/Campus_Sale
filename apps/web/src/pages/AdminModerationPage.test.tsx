import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, PublicUser } from '../lib/api';
import type { AdminReport } from '../lib/trust';
import { renderPage, stubApi, testUser } from '../test/render';
import { AdminModerationPage } from './AdminModerationPage';

function asAdmin(api: ApiClient) {
  vi.spyOn(api, 'refresh').mockImplementation(async () => {
    (api as unknown as { emitSession: (u: PublicUser) => void }).emitSession({
      ...testUser,
      role: 'ADMIN',
    });
    return 'tok';
  });
}

const base = {
  details: 'Asked me to pay outside the app',
  status: 'OPEN' as const,
  createdAt: new Date().toISOString(),
  resolvedAt: null,
  reporter: { id: 'u3', name: 'Priya' },
};
const listingReport: AdminReport = {
  ...base,
  id: 'r1',
  targetType: 'LISTING',
  reason: 'SCAM',
  listing: { id: 'l1', title: 'Fake iPhone', hidden: false, seller: { id: 'u2', name: 'Rohan' } },
  user: null,
};
const userReport: AdminReport = {
  ...base,
  id: 'r2',
  targetType: 'USER',
  reason: 'HARASSMENT',
  listing: null,
  user: { id: 'u2', name: 'Rohan', email: 'rohan@college.edu', banned: false },
};

function setup() {
  const api = stubApi();
  asAdmin(api);
  vi.spyOn(api, 'adminReports').mockResolvedValue({ items: [listingReport, userReport] });
  vi.spyOn(api, 'moderationState').mockResolvedValue({
    hiddenListings: [
      {
        id: 'l9',
        title: 'Old hidden',
        seller: { id: 'u5', name: 'X' },
        hiddenAt: new Date().toISOString(),
        reason: 'Spam',
      },
    ],
    bannedUsers: [],
  });
  return api;
}

describe('AdminModerationPage', () => {
  it('is for admins only', async () => {
    const api = stubApi();
    const list = vi.spyOn(api, 'adminReports');
    renderPage(<AdminModerationPage />, { api });
    expect(await screen.findByText('Admins only')).toBeTruthy();
    expect(list).not.toHaveBeenCalled();
  });

  it('hides a reported listing with the recorded reason', async () => {
    const api = setup();
    const hide = vi.spyOn(api, 'hideListing').mockResolvedValue(undefined);
    const u = userEvent.setup();
    renderPage(<AdminModerationPage />, { api });

    await u.click(await screen.findByRole('button', { name: 'Hide listing' }));
    await waitFor(() => expect(hide).toHaveBeenCalledWith('l1', 'Reported: Scam or fraud'));
  });

  it('bans a reported user, dismisses a report, restores a hidden listing', async () => {
    const api = setup();
    const ban = vi.spyOn(api, 'banUser').mockResolvedValue(undefined);
    const dismiss = vi.spyOn(api, 'dismissReport').mockResolvedValue(undefined);
    const restore = vi.spyOn(api, 'restoreListing').mockResolvedValue(undefined);
    const u = userEvent.setup();
    renderPage(<AdminModerationPage />, { api });

    const note = await screen.findAllByLabelText('Reason recorded with the action');
    await u.clear(note[1]!);
    await u.type(note[1]!, 'Repeated abusive messages');
    await u.click(screen.getByRole('button', { name: 'Ban user' }));
    await waitFor(() => expect(ban).toHaveBeenCalledWith('u2', 'Repeated abusive messages'));

    await u.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]!);
    await waitFor(() => expect(dismiss).toHaveBeenCalledWith('r1'));

    await u.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith('l9'));
  });
});
