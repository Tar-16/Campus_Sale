import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../lib/api';
import { listing, renderPage, stubApi } from '../test/render';
import { WishlistPage } from './WishlistPage';

let api: ApiClient;

beforeEach(() => {
  api = stubApi();
});

const render = () => renderPage(<WishlistPage />, { api, route: '/wishlist', path: '/wishlist' });

const saved = (...items: ReturnType<typeof listing>[]) => ({
  items: items.map((l) => ({ savedAt: new Date().toISOString(), listing: l })),
});

describe('WishlistPage', () => {
  it('lists what the buyer saved', async () => {
    vi.spyOn(api, 'wishlist').mockResolvedValue(saved(listing({ title: 'Reading lamp' })));
    render();
    expect(await screen.findByText('Reading lamp')).toBeTruthy();
    expect(screen.getByText('₹4,200')).toBeTruthy();
  });

  it('removes a saved listing', async () => {
    vi.spyOn(api, 'wishlist').mockResolvedValue(saved(listing({ id: 'l1' })));
    const remove = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(api, 'removeFromWishlist').mockImplementation(
      remove as unknown as ApiClient['removeFromWishlist'],
    );

    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: /remove/i }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('l1'));
  });

  it('warns when something saved is no longer for sale', async () => {
    vi.spyOn(api, 'wishlist').mockResolvedValue(saved(listing({ status: 'SOLD' })));
    render();
    expect(await screen.findByText('Sold')).toBeTruthy();
  });

  it('points an empty wishlist back at browse', async () => {
    vi.spyOn(api, 'wishlist').mockResolvedValue({ items: [] });
    render();
    // The phrase appears in the subheading too, so match the empty state's own heading.
    expect(await screen.findByRole('heading', { name: /nothing saved yet/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /browse listings/i })).toBeTruthy();
  });
});
