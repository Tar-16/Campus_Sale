import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { Chip } from '../components/Chip';
import { ListingCard } from '../components/ListingCard';
import { StickyNote } from '../components/Pinned';
import { ListingGridSkeleton, listingGridClass } from '../components/skeletons';
import {
  Button,
  ButtonLink,
  EmptyState,
  ErrorState,
  LinkButton,
  Page,
  controlClass,
  selectClass,
  useDocumentTitle,
} from '../components/ui';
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

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** One labelled line of the filter panel. */
function FilterRow({
  label,
  role = 'group',
  children,
}: {
  label: string;
  role?: 'group' | 'radiogroup';
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div role={role} aria-labelledby={id} className="flex flex-wrap items-center gap-2">
      <span id={id} className="field-label w-full sm:w-23">
        {label}
      </span>
      {children}
    </div>
  );
}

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
  useDocumentTitle('Browse');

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

  const categoryName =
    categories.data?.categories.find((c) => c.slug === category)?.name ?? category;
  /** The filters in words: "for “lamp” · Like new, Good · from ₹200". */
  const summary = [
    q && `for “${q}”`,
    categoryName,
    conditions.map((c) => CONDITION_LABELS[c]).join(', '),
    cashOnly && 'cash OK',
    minRupees && `from ₹${minRupees}`,
    maxRupees && `up to ₹${maxRupees}`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Page>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          {/* The API gives no total, so a further page shows as "24+". */}
          <p className="eyebrow mb-1.5">
            Campus noticeboard
            {listings.data
              ? ` · ${items.length}${listings.hasNextPage ? '+' : ''} ${filtersApplied ? 'matching' : 'pinned'}`
              : ''}
          </p>
          <h1 className="condensed max-w-[9em] text-5xl leading-[0.95] font-extrabold sm:text-[68px]">
            Stuff your seniors don&apos;t need anymore
          </h1>
        </div>
        <StickyNote className="max-w-75 px-4.5 py-4 text-[15px] leading-[1.45]">
          <strong className="font-semibold">Pay safely.</strong> Your money is held until you meet
          the seller and share your handover code.
        </StickyNote>
      </div>

      <form
        onSubmit={submitSearch}
        role="search"
        aria-label="Search and filters"
        className="space-y-4 border-2 border-ink bg-card p-4 sm:p-5"
      >
        <div className="flex flex-wrap gap-3">
          <input
            type="search"
            name="q"
            aria-label="Search listings"
            placeholder="Search for a cycle, a textbook, a lamp…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className={`h-14 min-w-0 flex-[999_1_150px] text-[17px] ${controlClass}`}
          />
          <Button type="submit" className="h-14 flex-auto px-5 text-xl sm:px-7">
            Search
          </Button>
        </div>

        <FilterRow label="Category" role="radiogroup">
          {[{ slug: '', name: 'All' }, ...(categories.data?.categories ?? [])].map((c) => (
            <Chip
              key={c.slug}
              type="radio"
              name="category"
              checked={category === c.slug}
              onChange={() => update({ category: c.slug || null })}
            >
              {c.name}
            </Chip>
          ))}
        </FilterRow>

        <FilterRow label="Condition">
          {CONDITIONS.map((c) => (
            <Chip
              key={c}
              type="checkbox"
              checked={conditions.includes(c)}
              onChange={(e) =>
                update({
                  condition: e.target.checked
                    ? [...conditions, c]
                    : conditions.filter((x) => x !== c),
                })
              }
            >
              {CONDITION_LABELS[c]}
            </Chip>
          ))}
          <span aria-hidden="true" className="mx-2 h-7 w-0.5 bg-rule max-sm:hidden" />
          <Chip
            type="checkbox"
            dashed
            checked={cashOnly}
            onChange={(e) => update({ cash: e.target.checked ? '1' : null })}
          >
            Cash on meetup OK
          </Chip>
        </FilterRow>

        <div className="flex flex-wrap items-center gap-x-7 gap-y-4 border-t-2 border-dashed border-rule pt-4 text-[15px]">
          <FilterRow label="Price">
            <span aria-hidden="true">₹</span>
            <input
              // Remounts when the filter changes from outside ("Clear filters").
              key={`min-${minRupees}`}
              aria-label="Minimum price in rupees"
              type="number"
              min={0}
              inputMode="numeric"
              placeholder="0"
              defaultValue={minRupees}
              onBlur={(e) => update({ min: e.target.value || null })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              className={`h-11 w-24 ${controlClass}`}
            />
            <span aria-hidden="true" className="px-1">
              to ₹
            </span>
            <input
              // Remounts when the filter changes from outside ("Clear filters").
              key={`max-${maxRupees}`}
              aria-label="Maximum price in rupees"
              type="number"
              min={0}
              inputMode="numeric"
              placeholder="Any"
              defaultValue={maxRupees}
              onBlur={(e) => update({ max: e.target.value || null })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              className={`h-11 w-24 ${controlClass}`}
            />
          </FilterRow>
          <label className="flex items-center gap-3">
            <span className="field-label">Sort</span>
            <select
              aria-label="Sort by"
              value={sort}
              onChange={(e) => update({ sort: e.target.value })}
              className={`h-11 ${selectClass}`}
            >
              {(Object.entries(SORT_LABELS) as [ListingSort, string][])
                // "Best match" only means something once there is something to match.
                .filter(([value]) => value !== 'relevance' || q)
                .map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          {filtersApplied ? (
            <LinkButton className="ml-auto" onClick={() => setParams({})}>
              Clear filters
            </LinkButton>
          ) : null}
        </div>
      </form>

      {listings.isPending ? (
        <ListingGridSkeleton label="Searching…" />
      ) : listings.isError ? (
        <ErrorState title="Could not load listings" onRetry={listings.refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            q
              ? `Nothing matches “${q}”`
              : filtersApplied
                ? 'Nothing matches these filters'
                : 'Nothing listed yet'
          }
          action={
            filtersApplied ? (
              <Button variant="secondary" onClick={() => setParams({})}>
                Clear filters
              </Button>
            ) : (
              <ButtonLink to="/listings/new">Be the first to list something</ButtonLink>
            )
          }
        >
          {filtersApplied
            ? 'Try a shorter search, or drop a filter or two.'
            : 'When your classmates post things for sale, they appear here.'}
        </EmptyState>
      ) : (
        <>
          <p className="flex flex-wrap items-baseline gap-x-2.5" role="status">
            <span className="condensed text-xl tracking-[0.06em]">
              {plural(items.length, 'listing')}
              {listings.hasNextPage ? ' so far' : ''}
            </span>
            {summary ? <span className="text-sm text-muted">{summary}</span> : null}
          </p>
          <ul className={listingGridClass}>
            {items.map((listing, index) => (
              <li key={listing.id}>
                <ListingCard listing={listing} index={index} />
              </li>
            ))}
          </ul>
          {listings.hasNextPage ? (
            <div className="flex justify-center pt-4">
              <Button
                variant="secondary"
                className="min-h-13 px-8"
                disabled={listings.isFetchingNextPage}
                onClick={() => void listings.fetchNextPage()}
              >
                {listings.isFetchingNextPage ? 'Loading…' : 'Load more listings'}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Page>
  );
}
