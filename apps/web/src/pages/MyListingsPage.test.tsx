import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient } from '../lib/api';
import { listing, renderPage, stubApi } from '../test/render';
import { MyListingsPage } from './MyListingsPage';

let api: ApiClient;

beforeEach(() => {
  api = stubApi();
});

const render = () =>
  renderPage(<MyListingsPage />, { api, route: '/my-listings', path: '/my-listings' });

describe('MyListingsPage', () => {
  it('lists what the seller has posted, in every status', async () => {
    vi.spyOn(api, 'myListings').mockResolvedValue({
      items: [
        listing({ id: 'l1', title: 'On sale now' }),
        listing({ id: 'l2', title: 'Already sold', status: 'SOLD' }),
      ],
    });
    render();
    expect(await screen.findByText('On sale now')).toBeTruthy();
    expect(screen.getByText('Already sold')).toBeTruthy();
    expect(screen.getByText(/1 on sale of 2 total/i)).toBeTruthy();
  });

  it('offers edit and withdraw only while the listing is on sale', async () => {
    vi.spyOn(api, 'myListings').mockResolvedValue({
      items: [listing({ id: 'l2', title: 'Already sold', status: 'SOLD' })],
    });
    render();
    await screen.findByText('Already sold');
    expect(screen.queryByRole('link', { name: /^edit$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^withdraw$/i })).toBeNull();
  });

  it('asks before withdrawing, then withdraws', async () => {
    vi.spyOn(api, 'myListings').mockResolvedValue({ items: [listing({ id: 'l1' })] });
    const withdraw = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(api, 'withdrawListing').mockImplementation(
      withdraw as unknown as ApiClient['withdrawListing'],
    );

    const u = userEvent.setup();
    render();

    await u.click(await screen.findByRole('button', { name: /^withdraw$/i }));
    expect(withdraw).not.toHaveBeenCalled();
    expect(screen.getByText(/withdraw this listing from search/i)).toBeTruthy();

    await u.click(screen.getByRole('button', { name: /yes, withdraw/i }));
    await waitFor(() => expect(withdraw).toHaveBeenCalledWith('l1'));
  });

  it('lets the seller back out of withdrawing', async () => {
    vi.spyOn(api, 'myListings').mockResolvedValue({ items: [listing({ id: 'l1' })] });
    const withdraw = vi.fn();
    vi.spyOn(api, 'withdrawListing').mockImplementation(
      withdraw as unknown as ApiClient['withdrawListing'],
    );

    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: /^withdraw$/i }));
    await u.click(screen.getByRole('button', { name: /keep it/i }));

    expect(withdraw).not.toHaveBeenCalled();
    expect(screen.queryByText(/withdraw this listing from search/i)).toBeNull();
  });

  it('explains that a listing with an order cannot be withdrawn', async () => {
    vi.spyOn(api, 'myListings').mockResolvedValue({ items: [listing({ id: 'l1' })] });
    vi.spyOn(api, 'withdrawListing').mockRejectedValue(
      new ApiError(409, 'listing_has_active_order'),
    );

    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: /^withdraw$/i }));
    await u.click(screen.getByRole('button', { name: /yes, withdraw/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/order on this listing/i);
  });

  it('invites a first listing when there are none', async () => {
    vi.spyOn(api, 'myListings').mockResolvedValue({ items: [] });
    render();
    expect(await screen.findByText(/you have not listed anything/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /list your first item/i })).toBeTruthy();
  });
});
