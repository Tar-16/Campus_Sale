import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { RowThumbnail } from '../components/ListingCard';
import { Pinned } from '../components/Pinned';
import { RowsSkeleton } from '../components/skeletons';
import {
  Badge,
  Button,
  ButtonLink,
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
          Tap the bookmark on any listing to keep it here.
        </EmptyState>
      ) : (
        <ul className="space-y-7">
          {items.map(({ listing }, index) => (
            <li key={listing.id}>
              <SavedRow
                listing={listing}
                index={index}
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
  index,
  busy,
  onRemove,
}: {
  listing: Listing;
  index: number;
  busy: boolean;
  onRemove: () => void;
}) {
  return (
    <Pinned index={index} shape="row" className="flex gap-4 p-4">
      <RowThumbnail to={`/listings/${listing.id}`} url={listing.images[0]?.url ?? null} />

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <Link
            to={`/listings/${listing.id}`}
            className="condensed line-clamp-2 text-2xl leading-[1.05] wrap-anywhere underline-offset-4 hover:underline"
          >
            {listing.title}
          </Link>
          <p className="condensed shrink-0 text-2xl leading-[1.05] font-extrabold text-red">
            {formatPrice(listing.pricePaise)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge>{CONDITION_LABELS[listing.condition]}</Badge>
          {/* A saved listing can be sold or withdrawn out from under you, so say so. */}
          {listing.status !== 'ACTIVE' ? (
            <Badge tone="warn">{STATUS_LABELS[listing.status]}</Badge>
          ) : null}
          <span className="text-sm text-muted">
            {listing.seller.name} · {listing.location}
          </span>
        </div>

        <div className="mt-auto pt-1">
          <Button variant="secondary" size="sm" disabled={busy} onClick={onRemove}>
            Remove
          </Button>
        </div>
      </div>
    </Pinned>
  );
}
