import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Route, Routes } from 'react-router';
import { ApiError, type ApiClient } from '../lib/api';
import { order } from '../test/orders';
import { renderPage, stubApi } from '../test/render';
import { MyOrdersPage } from './MyOrdersPage';

let api: ApiClient;
let ordersSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  api = stubApi();
  ordersSpy = vi.fn().mockResolvedValue({ items: [] });
  vi.spyOn(api, 'orders').mockImplementation(ordersSpy as unknown as ApiClient['orders']);
});
afterEach(() => vi.restoreAllMocks());

const render = (route = '/orders') => renderPage(<MyOrdersPage />, { api, route, path: '/orders' });

describe('MyOrdersPage', () => {
  it('switches between the Buying and Selling tabs', async () => {
    const u = userEvent.setup();
    render();
    expect(await screen.findByText(/nothing bought yet/i)).toBeTruthy();
    expect(ordersSpy).toHaveBeenCalledWith('buying');
    expect(screen.getByRole('tab', { name: 'Buying' }).getAttribute('aria-selected')).toBe('true');

    await u.click(screen.getByRole('tab', { name: 'Selling' }));
    expect(await screen.findByText(/nothing sold yet/i)).toBeTruthy();
    expect(ordersSpy).toHaveBeenCalledWith('selling');
  });

  it('shows the status badge and only the actions the API allows', async () => {
    ordersSpy.mockResolvedValue({
      items: [order({ allowedEvents: ['cancel'], buyerConfirmedAt: new Date().toISOString() })],
    });
    render();
    const card = (await screen.findByText('Hero Sprint Pro cycle')).closest('li')!;
    expect(within(card).getByText('Reserved for cash meetup')).toBeTruthy();
    expect(within(card).getByText(/waiting for rohan mehta to confirm/i)).toBeTruthy();
    expect(within(card).getByRole('button', { name: /cancel order/i })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: /confirm meetup/i })).toBeNull();
  });

  it('Pay opens a payment with one idempotency key and goes to the checkout', async () => {
    ordersSpy.mockResolvedValue({
      items: [
        order({ status: 'pending_payment', paymentMode: 'ESCROW', allowedEvents: ['cancel'] }),
      ],
    });
    const open = vi.fn().mockResolvedValue({
      payment: {
        id: 'p1',
        orderId: 'o1',
        status: 'created',
        amountPaise: 420000,
        provider: 'mock',
      },
      checkout: { provider: 'mock', url: `${window.location.origin}/checkout/mock/mock_pay_1` },
    });
    vi.spyOn(api, 'openPayment').mockImplementation(open as unknown as ApiClient['openPayment']);
    const u = userEvent.setup();
    renderPage(
      <Routes>
        <Route path="/orders" element={<MyOrdersPage />} />
        <Route path="/checkout/mock/:id" element={<p>checkout page</p>} />
      </Routes>,
      { api, route: '/orders' },
    );

    const pay = await screen.findByRole('button', { name: /pay ₹4,200/i });
    expect(pay).toHaveProperty('disabled', false);
    expect(screen.getByText('Awaiting payment')).toBeTruthy();
    await u.click(pay);
    expect(await screen.findByText('checkout page')).toBeTruthy();
    expect(open).toHaveBeenCalledWith('o1', expect.stringMatching(/^[0-9a-f-]{36}$/));
  });

  it('a failed attempt to open checkout shows why', async () => {
    ordersSpy.mockResolvedValue({
      items: [
        order({ status: 'pending_payment', paymentMode: 'ESCROW', allowedEvents: ['cancel'] }),
      ],
    });
    vi.spyOn(api, 'openPayment').mockRejectedValue(new ApiError(409, 'order_expired'));
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: /pay ₹4,200/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/reservation has lapsed/i);
  });

  it('a paid escrow order links to its handover page instead of showing buttons for it', async () => {
    ordersSpy.mockResolvedValue({
      items: [
        order({
          status: 'paid_held',
          paymentMode: 'ESCROW',
          viewerRole: 'seller',
          allowedEvents: ['confirm_handover', 'cancel'],
        }),
      ],
    });
    render();
    const card = (await screen.findByText('Hero Sprint Pro cycle')).closest('li')!;
    expect(
      within(card)
        .getByRole('link', { name: /enter handover code/i })
        .getAttribute('href'),
    ).toBe('/orders/o1');
    expect(within(card).queryByRole('button', { name: /confirm handover/i })).toBeNull();
    expect(within(card).getByRole('button', { name: /cancel order/i })).toBeTruthy();
  });

  it('shows no actions on a finished order', async () => {
    ordersSpy.mockResolvedValue({ items: [order({ status: 'completed', allowedEvents: [] })] });
    render();
    const card = (await screen.findByText('Completed')).closest('li')!;
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
  });

  it('sends the chosen event, asking first for a cancellation', async () => {
    ordersSpy.mockResolvedValue({ items: [order()] });
    const send = vi.fn().mockResolvedValue({ order: order({ status: 'cancelled' }) });
    vi.spyOn(api, 'orderEvent').mockImplementation(send as unknown as ApiClient['orderEvent']);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const u = userEvent.setup();
    render();

    await u.click(await screen.findByRole('button', { name: /cancel order/i }));
    expect(confirm).toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await u.click(screen.getByRole('button', { name: /cancel order/i }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('o1', 'cancel'));

    await u.click(screen.getByRole('button', { name: /confirm meetup/i }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('o1', 'confirm_meetup'));
  });
});
