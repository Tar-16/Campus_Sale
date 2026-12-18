import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, PublicUser } from '../lib/api';
import type { Dispute } from '../lib/payments';
import { order } from '../test/orders';
import { renderPage, stubApi, testUser } from '../test/render';
import { AdminDisputesPage } from './AdminDisputesPage';

afterEach(() => vi.restoreAllMocks());

const dispute: Dispute = {
  order: {
    id: 'o1',
    amountPaise: 420000,
    listing: { id: 'l1', title: 'Hero Sprint Pro cycle' },
    buyer: { id: 'u1', name: 'Asha Rao' },
    seller: { id: 'u2', name: 'Rohan Mehta' },
  },
  reason: 'Frame is cracked, not mentioned in the listing.',
  raisedAt: new Date().toISOString(),
};

function asUser(api: ApiClient, user: PublicUser) {
  vi.spyOn(api, 'refresh').mockImplementation(async () => {
    (api as unknown as { emitSession: (u: PublicUser) => void }).emitSession(user);
    return 'tok';
  });
}

describe('AdminDisputesPage', () => {
  it('is for admins only', async () => {
    const api = stubApi();
    const list = vi.spyOn(api, 'adminDisputes');
    renderPage(<AdminDisputesPage />, { api });
    expect(await screen.findByText('Admins only')).toBeTruthy();
    expect(list).not.toHaveBeenCalled();
  });

  it.each([
    ['Refund buyer', 'refund'],
    ['Release to seller', 'release'],
  ] as const)('%s sends the decision with the note', async (button, decision) => {
    const api = stubApi();
    asUser(api, { ...testUser, role: 'ADMIN' });
    vi.spyOn(api, 'adminDisputes').mockResolvedValue({ items: [dispute] });
    const resolve = vi
      .spyOn(api, 'resolveDispute')
      .mockResolvedValue({ order: order({ status: 'refunded', paymentMode: 'ESCROW' }) });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const u = userEvent.setup();
    renderPage(<AdminDisputesPage />, { api });

    expect(await screen.findByText(dispute.reason!)).toBeTruthy();
    expect(screen.getByRole('button', { name: button })).toHaveProperty('disabled', true);
    await u.type(screen.getByLabelText('Decision note'), 'Photos show the crack.');
    await u.click(screen.getByRole('button', { name: button }));
    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith('o1', decision, 'Photos show the crack.'),
    );
  });
});
