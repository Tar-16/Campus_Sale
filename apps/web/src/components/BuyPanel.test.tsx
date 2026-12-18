import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient } from '../lib/api';
import { ListingDetailPage } from '../pages/ListingDetailPage';
import { order } from '../test/orders';
import { listing, renderPage, stubApi, testUser } from '../test/render';

let api: ApiClient;
let createOrder: ReturnType<typeof vi.fn>;

beforeEach(() => {
  api = stubApi();
  createOrder = vi.fn().mockResolvedValue({ order: order() });
  vi.spyOn(api, 'createOrder').mockImplementation(
    createOrder as unknown as ApiClient['createOrder'],
  );
  vi.spyOn(api, 'orders').mockResolvedValue({ items: [] });
});

const render = () =>
  renderPage(<ListingDetailPage />, { api, route: '/listings/l1', path: '/listings/:id' });

describe('Buy panel', () => {
  it('places an escrow order', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({ listing: listing() });
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: /buy for ₹4,200/i }));
    // No cash option when the seller has not enabled it.
    expect(screen.queryByRole('radio', { name: /cash in person/i })).toBeNull();
    expect(screen.getByRole('radio', { name: /pay online/i })).toHaveProperty('checked', true);
    await u.click(screen.getByRole('button', { name: /place order/i }));
    await waitFor(() =>
      expect(createOrder).toHaveBeenCalledWith({ listingId: 'l1', paymentMode: 'ESCROW' }),
    );
  });

  it('requires the disclaimer before a cash reservation', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({ listing: listing({ cashEnabled: true }) });
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: /buy for/i }));
    await u.click(screen.getByRole('radio', { name: /cash in person/i }));

    const submit = screen.getByRole('button', { name: /reserve for cash meetup/i });
    expect(submit).toHaveProperty('disabled', true);
    await u.click(screen.getByRole('checkbox', { name: /does not handle or mediate cash/i }));
    expect(submit).toHaveProperty('disabled', false);

    await u.click(submit);
    await waitFor(() =>
      expect(createOrder).toHaveBeenCalledWith({
        listingId: 'l1',
        paymentMode: 'CASH',
        acceptCashDisclaimer: true,
      }),
    );
  });

  it('explains when someone else got there first', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({ listing: listing() });
    createOrder.mockRejectedValue(new ApiError(409, 'listing_unavailable'));
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: /buy for/i }));
    await u.click(screen.getByRole('button', { name: /place order/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/someone else/i);
  });

  it('is not offered on a reserved listing or your own', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({ listing: listing({ status: 'RESERVED' }) });
    const view = render();
    expect(await screen.findByText(/someone has reserved this item/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /buy for/i })).toBeNull();
    view.unmount();

    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({ seller: { id: testUser.id, name: testUser.name } }),
    });
    render();
    expect(await screen.findByRole('link', { name: /edit listing/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /buy for/i })).toBeNull();
  });
});
