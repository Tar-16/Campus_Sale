import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient } from '../lib/api';
import type { AppliedPayment, MockCheckout } from '../lib/payments';
import { order } from '../test/orders';
import { renderPage, stubApi } from '../test/render';
import { MockCheckoutPage } from './MockCheckoutPage';

let api: ApiClient;
const checkout = (overrides: Partial<MockCheckout> = {}): MockCheckout => ({
  providerPaymentId: 'mock_pay_1',
  orderId: 'o1',
  amountPaise: 420000,
  status: 'created',
  listingTitle: 'Hero Sprint Pro cycle',
  orderStatus: 'pending_payment',
  orderExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  ...overrides,
});
const applied = (outcome: AppliedPayment['outcome']): AppliedPayment => ({
  outcome,
  payment: { id: 'p1', orderId: 'o1', status: 'captured', amountPaise: 420000, provider: 'mock' },
  order: order({
    status: outcome === 'captured' ? 'paid_held' : 'pending_payment',
    paymentMode: 'ESCROW',
  }),
});
const signed = { payload: '{"x":1}', signature: 'ab'.repeat(32) };

beforeEach(() => {
  api = stubApi();
  vi.spyOn(api, 'mockCheckout').mockResolvedValue({ payment: checkout() });
});
afterEach(() => vi.restoreAllMocks());

const render = () =>
  renderPage(<MockCheckoutPage />, {
    api,
    route: '/checkout/mock/mock_pay_1',
    path: '/checkout/mock/:providerPaymentId',
  });

describe('MockCheckoutPage', () => {
  it('shows the amount under a clear test-payment banner', async () => {
    render();
    expect(await screen.findByText('₹4,200')).toBeTruthy();
    expect(screen.getByRole('note').textContent).toBe('TEST PAYMENT - no real money');
    expect(screen.getByRole('button', { name: 'Pay (test)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Simulate failure' })).toBeTruthy();
  });

  it('Pay hands the provider-signed result to the API and shows the capture', async () => {
    const complete = vi.spyOn(api, 'completeMockCheckout').mockResolvedValue({ result: signed });
    const submit = vi.spyOn(api, 'submitCheckoutResult').mockResolvedValue(applied('captured'));
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: 'Pay (test)' }));
    expect(await screen.findByText('Payment received')).toBeTruthy();
    expect(complete).toHaveBeenCalledWith('mock_pay_1', 'success');
    // The page never decides it is paid; it forwards the signed result untouched.
    expect(submit).toHaveBeenCalledWith(signed);
    expect(screen.getByRole('link', { name: /go to the order/i }).getAttribute('href')).toBe(
      '/orders/o1',
    );
  });

  it('Simulate failure says nothing was charged and the item stays reserved', async () => {
    const complete = vi.spyOn(api, 'completeMockCheckout').mockResolvedValue({ result: signed });
    vi.spyOn(api, 'submitCheckoutResult').mockResolvedValue(applied('failed'));
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: 'Simulate failure' }));
    expect(await screen.findByText('Payment failed')).toBeTruthy();
    expect(screen.getByText(/nothing was charged/i)).toBeTruthy();
    expect(complete).toHaveBeenCalledWith('mock_pay_1', 'failure');
    expect(screen.getByRole('link', { name: /try again/i }).getAttribute('href')).toBe('/orders');
  });

  it('explains a refund when the order could no longer take the money', async () => {
    vi.spyOn(api, 'completeMockCheckout').mockResolvedValue({ result: signed });
    vi.spyOn(api, 'submitCheckoutResult').mockResolvedValue(applied('refunded'));
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: 'Pay (test)' }));
    expect(await screen.findByText('Payment refunded')).toBeTruthy();
  });

  it('shows a verification failure', async () => {
    vi.spyOn(api, 'completeMockCheckout').mockResolvedValue({ result: signed });
    vi.spyOn(api, 'submitCheckoutResult').mockRejectedValue(new ApiError(400, 'invalid_signature'));
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: 'Pay (test)' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/could not be verified/i),
    );
  });

  it('offers no buttons for a payment that is already complete', async () => {
    vi.spyOn(api, 'mockCheckout').mockResolvedValue({ payment: checkout({ status: 'captured' }) });
    render();
    expect(await screen.findByText(/already been completed/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pay (test)' })).toBeNull();
  });
});
