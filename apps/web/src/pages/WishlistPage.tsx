import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CoverImage } from '../components/ListingCard';
import { Badge, Button, EmptyState, Loading } from '../components/ui';
import { useAuth } from '../lib/auth';
import { CONDITION_LABELS, STATUS_LABELS, formatPrice, type Listing } from '../lib/listings';

/** Listings the buyer saved to come back to. */
export function WishlistPage() {
  const { api } = useAuth();
  const queryClient = useQueryClient();

  const wishlist = useQuery({ queryKey: ['wishlist'], queryFn: () => api.wishlist() });

  const remove = useMutation({
    mutationFn: (listingId: string) => api.removeFromWishlist(listingId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['wishlist'] }),
  });

  if (wishlist.isPending) return <Loading label="Loading your saved items…" />;
  if (wishlist.isError) {
    return (
      <EmptyState
        title="Could not load your wishlist"
        action={<Button onClick={() => void wishlist.refetch()}>Try again</Button>}
      >
        Something went wrong talking to the server.
      </EmptyState>
    );
  }

  const items = wishlist.data.items;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Saved</h1>
        <p className="mt-1 text-sm text-slate-600">
          {items.length === 0
            ? 'Nothing saved yet.'
            : `${items.length} listing${items.length === 1 ? '' : 's'} you are keeping an eye on.`}
        </p>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="Nothing saved yet"
          action={
            <Link
              to="/"
              className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
            >
              Browse listings
            </Link>
          }
        >
          Tap “Save for later” on anything you might come back to.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map(({ listing }) => (
            <li key={listing.id}>
              <SavedRow
                listing={listing}
                busy={remove.isPending}
                onRemove={() => remove.mutate(listing.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SavedRow({
  listing,
  busy,
  onRemove,
}: {
  listing: Listing;
  busy: boolean;
  onRemove: () => void;
}) {
  return (
    <div className="flex gap-4 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <Link
        to={`/listings/${listing.id}`}
        className="size-20 shrink-0 overflow-hidden rounded-xl bg-slate-100 sm:size-24"
      >
        <CoverImage
          url={listing.images[0]?.url ?? null}
          title={listing.title}
          categorySlug={listing.category.slug}
        />
      </Link>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-start justify-between gap-3">
          <Link
            to={`/listings/${listing.id}`}
            className="truncate text-sm font-semibold text-slate-900 hover:underline"
          >
            {listing.title}
          </Link>
          <p className="shrink-0 text-sm font-bold text-slate-900">
            {formatPrice(listing.pricePaise)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge>{CONDITION_LABELS[listing.condition]}</Badge>
          {/* A saved listing can be sold or withdrawn out from under you, so say so. */}
          {listing.status !== 'ACTIVE' ? (
            <Badge tone="warn">{STATUS_LABELS[listing.status]}</Badge>
          ) : null}
          <span className="truncate text-xs text-slate-500">
            {listing.seller.name} · {listing.location}
          </span>
        </div>

        <div className="mt-auto">
          <Button
            variant="ghost"
            className="min-h-9 px-3 text-xs"
            disabled={busy}
            onClick={onRemove}
          >
            Remove
          </Button>
        </div>
      </div>
    </div>
  );
}
