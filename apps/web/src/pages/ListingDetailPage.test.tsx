import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient } from '../lib/api';
import { listing, renderPage, stubApi, testUser } from '../test/render';
import { ListingDetailPage } from './ListingDetailPage';

let api: ApiClient;

beforeEach(() => {
  api = stubApi();
});

const render = () =>
  renderPage(<ListingDetailPage />, { api, route: '/listings/l1', path: '/listings/:id' });

describe('ListingDetailPage', () => {
  it('shows the listing', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({ cashEnabled: true, sellBy: '2027-01-20' }),
    });
    render();
    expect(await screen.findByRole('heading', { name: /hero sprint pro cycle/i })).toBeTruthy();
    expect(screen.getByText('₹4,200')).toBeTruthy();
    expect(screen.getByText('Hostel 5')).toBeTruthy();
    expect(screen.getByText('Rohan Mehta')).toBeTruthy();
    expect(screen.getByText(/cash in person ok/i)).toBeTruthy();
  });

  it('saves and unsaves for a buyer', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({ listing: listing() });
    const add = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(api, 'addToWishlist').mockImplementation(add as unknown as ApiClient['addToWishlist']);

    const u = userEvent.setup();
    render();
    const save = await screen.findByRole('button', { name: /save for later/i });
    expect(save.getAttribute('aria-pressed')).toBe('false');

    await u.click(save);
    await waitFor(() => expect(add).toHaveBeenCalledWith('l1'));
  });

  it('shows an already-saved listing as saved, and removes it', async () => {
    const item = listing();
    vi.spyOn(api, 'listing').mockResolvedValue({ listing: item });
    vi.spyOn(api, 'wishlist').mockResolvedValue({
      items: [{ savedAt: new Date().toISOString(), listing: item }],
    });
    const remove = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(api, 'removeFromWishlist').mockImplementation(
      remove as unknown as ApiClient['removeFromWishlist'],
    );

    const u = userEvent.setup();
    render();
    const saved = await screen.findByRole('button', { name: /saved/i });
    expect(saved.getAttribute('aria-pressed')).toBe('true');

    await u.click(saved);
    await waitFor(() => expect(remove).toHaveBeenCalledWith('l1'));
  });

  it('offers editing instead of saving on your own listing', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({ seller: { id: testUser.id, name: testUser.name } }),
    });
    render();
    expect(await screen.findByRole('link', { name: /edit listing/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /save for later/i })).toBeNull();
  });

  it('switches the main photo when a thumbnail is chosen', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({
        images: [
          { id: 'i1', url: '/uploads/one.png', position: 0 },
          { id: 'i2', url: '/uploads/two.png', position: 1 },
        ],
      }),
    });
    const u = userEvent.setup();
    const { container } = render();

    // Each photo appears once as a thumbnail; the chosen one appears again as
    // the main image, so counting occurrences tells us which is showing.
    const count = (url: string) => container.querySelectorAll(`img[src="${url}"]`).length;
    await waitFor(() => expect(count('/uploads/one.png')).toBe(2));
    expect(count('/uploads/two.png')).toBe(1);

    await u.click(screen.getByRole('button', { name: /show photo 2 of 2/i }));
    await waitFor(() => expect(count('/uploads/two.png')).toBe(2));
    expect(count('/uploads/one.png')).toBe(1);

    const thumbnail = screen.getByRole('button', { name: /show photo 2 of 2/i });
    expect(thumbnail.getAttribute('aria-current')).toBe('true');
  });

  it('says plainly when the listing is gone', async () => {
    vi.spyOn(api, 'listing').mockRejectedValue(new ApiError(404, 'listing_not_found'));
    render();
    expect(await screen.findByText(/that listing is gone/i)).toBeTruthy();
  });

  it('shows a non-ACTIVE status so a buyer is not misled', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({ listing: listing({ status: 'SOLD' }) });
    render();
    expect(await screen.findByText('Sold')).toBeTruthy();
  });
});

describe('ListingDetailPage trust features', () => {
  it("shows the seller's rating and links to their profile", async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({
        seller: { id: 'u2', name: 'Rohan Mehta', rating: { average: 4.5, count: 2 } },
      }),
    });
    render();
    const link = await screen.findByRole('link', { name: 'Rohan Mehta' });
    expect(link.getAttribute('href')).toBe('/users/u2');
    expect(screen.getByLabelText('Rated 4.5 out of 5 from 2 reviews')).toBeTruthy();
  });

  it('"Message seller" opens the conversation', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({ listing: listing() });
    const open = vi.spyOn(api, 'openListingConversation').mockResolvedValue({
      conversation: { id: 'c1' } as Awaited<
        ReturnType<ApiClient['openListingConversation']>
      >['conversation'],
    });
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: 'Message seller' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('l1'));
  });

  it('reports the listing with a reason', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({ listing: listing() });
    const report = vi
      .spyOn(api, 'report')
      .mockResolvedValue({ report: { id: 'r1', status: 'OPEN' } });
    const u = userEvent.setup();
    render();
    await u.click(await screen.findByRole('button', { name: 'Report this listing' }));
    await u.selectOptions(screen.getByLabelText('What is wrong?'), 'PROHIBITED_ITEM');
    await u.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith({
        targetType: 'LISTING',
        targetId: 'l1',
        reason: 'PROHIBITED_ITEM',
        details: '',
      }),
    );
    expect(await screen.findByText(/An admin will review/)).toBeTruthy();
  });

  it('the seller sees a moderator-hidden listing marked as such and no message button', async () => {
    vi.spyOn(api, 'listing').mockResolvedValue({
      listing: listing({ hidden: true, seller: { id: testUser.id, name: testUser.name } }),
    });
    render();
    expect(await screen.findByText('Hidden by a moderator')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Message seller' })).toBeNull();
  });
});
