import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient } from '../lib/api';
import type { Order } from '../lib/orders';
import type { Conversation } from '../lib/trust';
import { order } from '../test/orders';
import { renderPage, stubApi } from '../test/render';
import { OrderPage } from './OrderPage';

let api: ApiClient;
const paid = (overrides: Partial<Order> = {}) =>
  order({
    status: 'paid_held',
    paymentMode: 'ESCROW',
    disputeDeadlineAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    allowedEvents: ['raise_dispute', 'cancel'],
    ...overrides,
  });

beforeEach(() => {
  api = stubApi();
});
afterEach(() => vi.restoreAllMocks());

function render(o: Order) {
  vi.spyOn(api, 'order').mockResolvedValue({ order: o });
  return renderPage(<OrderPage />, { api, route: '/orders/o1', path: '/orders/:id' });
}

describe('OrderPage, buyer', () => {
  it('shows the handover code on request, and a new one replaces it', async () => {
    const issue = vi
      .spyOn(api, 'issueHandoverCode')
      .mockResolvedValueOnce({ code: '042917', maxAttempts: 5 })
      .mockResolvedValueOnce({ code: '881234', maxAttempts: 5 });
    const u = userEvent.setup();
    render(paid());
    await u.click(await screen.findByRole('button', { name: 'Show handover code' }));
    expect((await screen.findByLabelText('Handover code 0 4 2 9 1 7')).textContent).toBe('042917');
    expect(screen.getByText(/never share it before you have the item/i)).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'New code' }));
    expect((await screen.findByLabelText('Handover code 8 8 1 2 3 4')).textContent).toBe('881234');
    expect(issue).toHaveBeenCalledTimes(2);
  });

  it('raises a dispute with a reason', async () => {
    const raise = vi
      .spyOn(api, 'raiseDispute')
      .mockResolvedValue({ order: paid({ status: 'disputed', allowedEvents: [] }) });
    const u = userEvent.setup();
    render(paid());
    await u.click(await screen.findByRole('button', { name: 'Raise dispute' }));
    const submit = screen.getByRole('button', { name: 'Raise dispute' });
    expect(submit).toHaveProperty('disabled', true);
    await u.type(screen.getByLabelText('What went wrong?'), 'The gears slip on every hill.');
    await u.click(submit);
    await waitFor(() => expect(raise).toHaveBeenCalledWith('o1', 'The gears slip on every hill.'));
    expect(await screen.findByText(/a dispute is open/i)).toBeTruthy();
  });

  it('offers no dispute once the window is closed', async () => {
    render(paid({ allowedEvents: ['cancel'] }));
    expect(await screen.findByRole('button', { name: 'Show handover code' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Raise dispute' })).toBeNull();
  });
});

describe('OrderPage, chat', () => {
  const conversation = (orderId: string): Conversation => ({
    id: 'c1',
    kind: 'ORDER',
    orderId,
    listing: { id: 'l1', title: 'Hero Sprint Pro cycle', coverImageUrl: null },
    buyer: { id: 'u1', name: 'Asha Rao' },
    seller: { id: 'u2', name: 'Rohan Mehta' },
    otherParty: { id: 'u2', name: 'Rohan Mehta' },
    viewerRole: 'buyer',
    lastMessage: null,
    createdAt: new Date().toISOString(),
  });

  it("shows the order's conversation on the page", async () => {
    vi.spyOn(api, 'conversations').mockResolvedValue({ items: [conversation('o1')] });
    vi.spyOn(api, 'messages').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(api, 'markConversationRead').mockResolvedValue(undefined);
    render(paid());
    expect(await screen.findByRole('region', { name: 'Chat with Rohan Mehta' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open messages' }).getAttribute('href')).toBe(
      '/messages/c1',
    );
  });

  it('does not start a conversation until asked to', async () => {
    vi.spyOn(api, 'conversations').mockResolvedValue({ items: [conversation('another')] });
    const open = vi
      .spyOn(api, 'openOrderConversation')
      .mockResolvedValue({ conversation: conversation('o1') });
    const u = userEvent.setup();
    render(paid());
    const button = await screen.findByRole('button', { name: 'Message Rohan Mehta' });
    expect(open).not.toHaveBeenCalled();
    await u.click(button);
    await waitFor(() => expect(open).toHaveBeenCalledWith('o1'));
  });
});

describe('OrderPage, seller', () => {
  const sellerView = () =>
    paid({ viewerRole: 'seller', allowedEvents: ['confirm_handover', 'cancel'] });

  it('enters the code to complete the order', async () => {
    const submit = vi.spyOn(api, 'submitHandoverCode').mockResolvedValue({
      order: paid({ viewerRole: 'seller', status: 'completed', allowedEvents: [] }),
    });
    const u = userEvent.setup();
    render(sellerView());
    const confirm = await screen.findByRole('button', { name: 'Confirm handover' });
    expect(screen.queryByRole('button', { name: 'Show handover code' })).toBeNull();
    expect(confirm).toHaveProperty('disabled', true);
    await u.type(screen.getByLabelText('Handover code'), '04a29x17');
    expect((screen.getByLabelText('Handover code') as HTMLInputElement).value).toBe('042917');
    await u.click(confirm);
    await waitFor(() => expect(submit).toHaveBeenCalledWith('o1', '042917'));
    expect(await screen.findByText(/has been released to you/i)).toBeTruthy();
  });

  it('shows the attempts left after a wrong code, and the lock', async () => {
    vi.spyOn(api, 'submitHandoverCode')
      .mockRejectedValueOnce(new ApiError(400, 'wrong_handover_code', { attemptsLeft: 3 }))
      .mockRejectedValueOnce(new ApiError(423, 'handover_locked'));
    const u = userEvent.setup();
    render(sellerView());
    await u.type(await screen.findByLabelText('Handover code'), '111111');
    await u.click(screen.getByRole('button', { name: 'Confirm handover' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'That code is wrong. 3 tries left.',
    );
    await u.click(screen.getByRole('button', { name: 'Confirm handover' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/ask the buyer to show a new code/i),
    );
  });
});
