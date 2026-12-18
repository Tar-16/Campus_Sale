import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CoverImage } from '../components/ListingCard';
import { RowsSkeleton } from '../components/skeletons';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  Page,
  PageHeader,
} from '../components/ui';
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
    meta: { errorToast: 'Could not remove that item. Try again.' },
  });

  if (!wishlist.data) {
    return (
      <Page>
        <PageHeader title="Saved" />
        {wishlist.isError ? (
          <ErrorState title="Could not load your wishlist" onRetry={wishlist.refetch} />
        ) : (
          <RowsSkeleton label="Loading your saved items…" />
        )}
      </Page>
    );
  }

  const items = wishlist.data.items;

  return (
    <Page>
      <PageHeader
        title="Saved"
        description={
          items.length === 0
            ? undefined
            : `${items.length} listing${items.length === 1 ? '' : 's'} you are keeping an eye on.`
        }
      />

      {items.length === 0 ? (
        <EmptyState
          title="Nothing saved yet"
          action={<ButtonLink to="/">Browse listings</ButtonLink>}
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
    </Page>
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
    <Card padding="sm" className="flex gap-4">
      <Link
        to={`/listings/${listing.id}`}
        className="size-20 shrink-0 overflow-hidden rounded-xl bg-slate-100"
        aria-hidden="true"
        tabIndex={-1}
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
          <Button variant="secondary" size="sm" disabled={busy} onClick={onRemove}>
            Remove
          </Button>
        </div>
      </div>
    </Card>
  );
}
