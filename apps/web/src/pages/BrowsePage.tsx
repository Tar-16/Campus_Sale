import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ListingCard } from '../components/ListingCard';
import { Button, EmptyState, Loading, Select } from '../components/ui';
import { useAuth } from '../lib/auth';
import {
  CONDITION_LABELS,
  SORT_LABELS,
  rupeesToPaise,
  type ListingCondition,
  type ListingSort,
} from '../lib/listings';

const CONDITIONS = Object.keys(CONDITION_LABELS) as ListingCondition[];
const PAGE_SIZE = 24;

/**
 * Browse and search.
 *
 * Filter state lives in the URL, not in component state, so a search can be
 * shared, bookmarked and survive the back button — the thing people actually do
 * with a filtered list. The text box is the one exception: it holds its own
 * draft until submitted, because refetching on every keystroke would hammer the
 * API for results nobody has finished asking for.
 */
export function BrowsePage() {
  const { api } = useAuth();
  const [params, setParams] = useSearchParams();

  const q = params.get('q') ?? '';
  const category = params.get('category') ?? '';
  const minRupees = params.get('min') ?? '';
  const maxRupees = params.get('max') ?? '';
  const cashOnly = params.get('cash') === '1';
  const conditions = useMemo(
    () => params.getAll('condition').filter((c): c is ListingCondition => c in CONDITION_LABELS),
    [params],
  );
  const sort = (params.get('sort') as ListingSort | null) ?? (q ? 'relevance' : 'newest');

  // The box holds a draft until submitted, but has to follow the URL when the
  // query changes from outside it (back button, "clear filters"). Adjusted
  // during render rather than in an effect, so there is no flash of the stale
  // value and no second render pass: see react.dev, "You Might Not Need an
  // Effect".
  const [draft, setDraft] = useState(q);
  const [syncedQuery, setSyncedQuery] = useState(q);
  if (syncedQuery !== q) {
    setSyncedQuery(q);
    setDraft(q);
  }

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.categories(),
    staleTime: 60 * 60 * 1000, // reference data; it does not change while you browse
  });

  const listings = useInfiniteQuery({
    queryKey: ['listings', { q, category, minRupees, maxRupees, conditions, cashOnly, sort }],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.listings({
        q: q || undefined,
        category: category || undefined,
        minPricePaise: rupeesToPaise(minRupees),
        maxPricePaise: rupeesToPaise(maxRupees),
        conditions: conditions.length ? conditions : undefined,
        cashOnly: cashOnly || undefined,
        sort,
        cursor: pageParam,
        limit: PAGE_SIZE,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  /** Rewrites the query string, always dropping the cursor-bearing page state. */
  function update(changes: Record<string, string | string[] | null>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      next.delete(key);
      if (Array.isArray(value)) for (const v of value) next.append(key, v);
      else if (value !== null && value !== '') next.set(key, value);
    }
    setParams(next, { replace: true });
  }

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    // A new query invalidates a relevance-less sort choice only if none was made.
    update({ q: draft.trim() || null, ...(params.get('sort') ? {} : { sort: null }) });
  }

  const items = listings.data?.pages.flatMap((p) => p.items) ?? [];
  const filtersApplied = Boolean(
    q || category || minRupees || maxRupees || cashOnly || conditions.length,
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Browse</h1>
          <p className="mt-1 text-sm text-slate-600">Things your classmates are selling.</p>
        </div>
        <Link
          to="/listings/new"
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
        >
          Sell something
        </Link>
      </div>

      <form onSubmit={submitSearch} className="space-y-3" role="search">
        <div className="flex gap-2">
          <input
            type="search"
            name="q"
            aria-label="Search listings"
            placeholder="Search for a cycle, a textbook, a lamp…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
          />
          <Button type="submit">Search</Button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Select
            label="Category"
            value={category}
            onChange={(e) => update({ category: e.target.value || null })}
          >
            <option value="">All categories</option>
            {categories.data?.categories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select label="Sort by" value={sort} onChange={(e) => update({ sort: e.target.value })}>
            {(Object.entries(SORT_LABELS) as [ListingSort, string][])
              // "Best match" only means something once there is something to match.
              .filter(([value]) => value !== 'relevance' || q)
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </Select>
          <div>
            <label htmlFor="min-price" className="mb-1.5 block text-sm font-medium text-slate-700">
              Min price (₹)
            </label>
            <input
              id="min-price"
              type="number"
              min={0}
              inputMode="numeric"
              placeholder="0"
              defaultValue={minRupees}
              onBlur={(e) => update({ min: e.target.value || null })}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            />
          </div>
          <div>
            <label htmlFor="max-price" className="mb-1.5 block text-sm font-medium text-slate-700">
              Max price (₹)
            </label>
            <input
              id="max-price"
              type="number"
              min={0}
              inputMode="numeric"
              placeholder="Any"
              defaultValue={maxRupees}
              onBlur={(e) => update({ max: e.target.value || null })}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            />
          </div>
        </div>

        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <legend className="sr-only">Condition and payment filters</legend>
          {CONDITIONS.map((c) => (
            <label key={c} className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={conditions.includes(c)}
                onChange={(e) =>
                  update({
                    condition: e.target.checked
                      ? [...conditions, c]
                      : conditions.filter((x) => x !== c),
                  })
                }
                className="size-4 rounded border-slate-300 text-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              />
              {CONDITION_LABELS[c]}
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={cashOnly}
              onChange={(e) => update({ cash: e.target.checked ? '1' : null })}
              className="size-4 rounded border-slate-300 text-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            />
            Cash in person available
          </label>
          {filtersApplied ? (
            <Button type="button" variant="ghost" className="px-2" onClick={() => setParams({})}>
              Clear filters
            </Button>
          ) : null}
        </fieldset>
      </form>

      {listings.isPending ? (
        <Loading label="Searching…" />
      ) : listings.isError ? (
        <EmptyState title="Could not load listings">
          Something went wrong talking to the server.
          <span className="mt-3 block">
            <Button onClick={() => void listings.refetch()}>Try again</Button>
          </span>
        </EmptyState>
      ) : items.length === 0 ? (
        <EmptyState
          title={q ? `Nothing matches “${q}”` : 'Nothing listed yet'}
          action={
            filtersApplied ? (
              <Button variant="secondary" onClick={() => setParams({})}>
                Clear filters
              </Button>
            ) : (
              <Link
                to="/listings/new"
                className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
              >
                Be the first to list something
              </Link>
            )
          }
        >
          {q
            ? 'Try a shorter query, or drop a filter or two.'
            : 'When your classmates post things for sale, they appear here.'}
        </EmptyState>
      ) : (
        <>
          <p className="text-sm text-slate-600" role="status">
            {items.length} listing{items.length === 1 ? '' : 's'}
            {listings.hasNextPage ? ' so far' : ''}
          </p>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((listing) => (
              <li key={listing.id}>
                <ListingCard listing={listing} />
              </li>
            ))}
          </ul>
          {listings.hasNextPage ? (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                disabled={listings.isFetchingNextPage}
                onClick={() => void listings.fetchNextPage()}
              >
                {listings.isFetchingNextPage ? 'Loading…' : 'Show more'}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
