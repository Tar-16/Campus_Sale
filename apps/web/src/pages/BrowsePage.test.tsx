import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ListingQuery } from '../lib/api';
import { renderPage, stubApi, summary, testUser } from '../test/render';
import { BrowsePage } from './BrowsePage';

let api: ApiClient;
let listings: ReturnType<typeof vi.fn>;

/** The query the page last asked the API for. */
const lastQuery = (): ListingQuery => listings.mock.calls.at(-1)![0] as ListingQuery;

beforeEach(() => {
  api = stubApi();
  listings = vi.fn().mockResolvedValue({
    items: [summary({ id: 'l1', title: 'Hero Sprint Pro cycle' })],
    nextCursor: null,
  });
  vi.spyOn(api, 'listings').mockImplementation(listings as unknown as ApiClient['listings']);
});

const render = (route = '/') => renderPage(<BrowsePage />, { api, route, path: '/' });

describe('BrowsePage', () => {
  it('shows the listings it loads', async () => {
    render();
    expect(await screen.findByText('Hero Sprint Pro cycle')).toBeTruthy();
    expect(screen.getByText('₹4,200')).toBeTruthy();
  });

  it('reads filters out of the URL so a search can be shared', async () => {
    render('/?q=cycle&category=cycles&min=1000&max=5000&cash=1&condition=GOOD&sort=price_asc');
    await waitFor(() => expect(listings).toHaveBeenCalled());
    expect(lastQuery()).toMatchObject({
      q: 'cycle',
      category: 'cycles',
      minPricePaise: 100000,
      maxPricePaise: 500000,
      cashOnly: true,
      conditions: ['GOOD'],
      sort: 'price_asc',
    });
  });

  it('searches on submit, not on every keystroke', async () => {
    const u = userEvent.setup();
    render();
    await waitFor(() => expect(listings).toHaveBeenCalledTimes(1));

    await u.type(screen.getByLabelText(/search listings/i), 'lamp');
    expect(listings).toHaveBeenCalledTimes(1);

    await u.click(screen.getByRole('button', { name: /^search$/i }));
    await waitFor(() => expect(lastQuery().q).toBe('lamp'));
  });

  it('defaults to best match once there is a query', async () => {
    render('/?q=lamp');
    await waitFor(() => expect(lastQuery().sort).toBe('relevance'));
  });

  it('defaults to newest with no query, and hides best match', async () => {
    render();
    await waitFor(() => expect(lastQuery().sort).toBe('newest'));
    expect(screen.queryByRole('option', { name: /best match/i })).toBeNull();
  });

  it('filters by category from the chips, one at a time', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByText('Hero Sprint Pro cycle');
    await u.click(await screen.findByRole('radio', { name: 'Books' }));
    await waitFor(() => expect(lastQuery().category).toBe('books'));
    await u.click(screen.getByRole('radio', { name: 'Cycles' }));
    await waitFor(() => expect(lastQuery().category).toBe('cycles'));
    await u.click(screen.getByRole('radio', { name: 'All' }));
    await waitFor(() => expect(lastQuery().category).toBeUndefined());
  });

  it('filters by condition from the checkboxes', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByText('Hero Sprint Pro cycle');
    await u.click(screen.getByRole('checkbox', { name: /like new/i }));
    await waitFor(() => expect(lastQuery().conditions).toEqual(['LIKE_NEW']));
  });

  it('filters by cash availability', async () => {
    const u = userEvent.setup();
    render();
    await screen.findByText('Hero Sprint Pro cycle');
    await u.click(screen.getByRole('checkbox', { name: /cash on meetup ok/i }));
    await waitFor(() => expect(lastQuery().cashOnly).toBe(true));
  });

  it('clears every filter at once', async () => {
    const u = userEvent.setup();
    render('/?q=cycle&category=cycles&cash=1');
    await screen.findByText('Hero Sprint Pro cycle');
    await u.click(screen.getAllByRole('button', { name: /clear filters/i })[0]!);
    await waitFor(() => {
      const q = lastQuery();
      expect(q.q).toBeUndefined();
      expect(q.category).toBeUndefined();
      expect(q.cashOnly).toBeUndefined();
    });
  });

  it('loads the next page on demand and keeps what is already shown', async () => {
    listings
      .mockResolvedValueOnce({
        items: [summary({ id: 'l1', title: 'First item' })],
        nextCursor: 'c1',
      })
      .mockResolvedValueOnce({
        items: [summary({ id: 'l2', title: 'Second item' })],
        nextCursor: null,
      });
    const u = userEvent.setup();
    render();

    await screen.findByText('First item');
    await u.click(screen.getByRole('button', { name: /load more listings/i }));

    expect(await screen.findByText('Second item')).toBeTruthy();
    expect(screen.getByText('First item')).toBeTruthy();
    expect(lastQuery().cursor).toBe('c1');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /load more listings/i })).toBeNull(),
    );
  });

  it('explains an empty result and offers to clear the filters', async () => {
    listings.mockResolvedValue({ items: [], nextCursor: null });
    render('/?q=refrigerator');
    expect(await screen.findByText(/nothing matches/i)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /clear filters/i }).length).toBeGreaterThan(0);
  });

  it('invites a first listing when nothing is listed at all', async () => {
    listings.mockResolvedValue({ items: [], nextCursor: null });
    render();
    expect(await screen.findByText(/nothing listed yet/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /be the first/i })).toBeTruthy();
  });

  it('offers a retry when the search fails', async () => {
    listings.mockRejectedValue(new Error('network down'));
    render();
    expect(await screen.findByText(/could not load listings/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('links each card to its listing', async () => {
    render();
    const card = await screen.findByRole('link', { name: /hero sprint pro cycle/i });
    expect(card.getAttribute('href')).toBe('/listings/l1');
  });

  it('shows the badges a buyer scans for', async () => {
    listings.mockResolvedValue({
      items: [summary({ cashEnabled: true, condition: 'LIKE_NEW' })],
      nextCursor: null,
    });
    render();
    const link = await screen.findByRole('link', { name: /hero sprint pro cycle/i });
    const card = link.closest('article')!;
    expect(within(card).getByText('Like new')).toBeTruthy();
    expect(within(card).getByText('Cash ok')).toBeTruthy();
  });

  it('says what the results are filtered by', async () => {
    render('/?q=cycle&category=cycles&min=200&condition=LIKE_NEW&condition=GOOD');
    const results = await screen.findByText('1 listing');
    await waitFor(() =>
      expect(results.parentElement!.textContent).toContain(
        'for “cycle” · Cycles · Like new, Good · from ₹200',
      ),
    );
  });

  it('saves a listing from its card', async () => {
    const save = vi.spyOn(api, 'addToWishlist').mockResolvedValue(undefined);
    const u = userEvent.setup();
    render();
    const button = await screen.findByRole('button', { name: 'Save Hero Sprint Pro cycle' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    await u.click(button);
    await waitFor(() => expect(save).toHaveBeenCalledWith('l1'));
  });

  it('does not offer to save your own listing', async () => {
    listings.mockResolvedValue({
      items: [summary({ seller: { ...testUser, rating: { average: null, count: 0 } } })],
      nextCursor: null,
    });
    render();
    await screen.findByText('Hero Sprint Pro cycle');
    expect(screen.queryByRole('button', { name: /^save/i })).toBeNull();
  });
});
