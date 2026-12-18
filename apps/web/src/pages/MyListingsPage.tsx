import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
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
  FormError,
  Page,
  PageHeader,
} from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  CONDITION_LABELS,
  STATUS_LABELS,
  formatAge,
  formatPrice,
  type Listing,
} from '../lib/listings';

function withdrawMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === 'listing_has_active_order') {
    return 'Someone has an order on this listing. You cannot withdraw it mid-deal.';
  }
  return 'Could not withdraw that listing. Please try again.';
}

/** The seller's own listings, including the ones no longer on sale. */
export function MyListingsPage() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);

  const listings = useQuery({ queryKey: ['my-listings'], queryFn: () => api.myListings() });

  const withdraw = useMutation({
    mutationFn: (id: string) => api.withdrawListing(id),
    onSuccess: async () => {
      setConfirming(null);
      setError('');
      await queryClient.invalidateQueries({ queryKey: ['my-listings'] });
      await queryClient.invalidateQueries({ queryKey: ['listings'] });
    },
    onError: (err) => setError(withdrawMessage(err)),
  });

  if (!listings.data) {
    return (
      <Page>
        <PageHeader title="My listings" />
        {listings.isError ? (
          <ErrorState title="Could not load your listings" onRetry={listings.refetch} />
        ) : (
          <RowsSkeleton label="Loading your listings…" />
        )}
      </Page>
    );
  }

  const items = listings.data.items;
  const active = items.filter((l) => l.status === 'ACTIVE');

  return (
    <Page>
      <PageHeader
        title="My listings"
        description={
          items.length === 0
            ? 'Nothing listed yet.'
            : `${active.length} on sale of ${items.length} total.`
        }
        action={<ButtonLink to="/listings/new">New listing</ButtonLink>}
      />

      <FormError>{error}</FormError>

      {items.length === 0 ? (
        <EmptyState
          title="You have not listed anything"
          action={<ButtonLink to="/listings/new">List your first item</ButtonLink>}
        >
          Books, a cycle, hostel gear you are leaving behind: someone on campus wants it.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map((listing) => (
            <li key={listing.id}>
              <SellerRow
                listing={listing}
                busy={withdraw.isPending && confirming === listing.id}
                confirming={confirming === listing.id}
                onAskWithdraw={() => {
                  setError('');
                  setConfirming(listing.id);
                }}
                onCancelWithdraw={() => setConfirming(null)}
                onConfirmWithdraw={() => withdraw.mutate(listing.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

function SellerRow({
  listing,
  busy,
  confirming,
  onAskWithdraw,
  onCancelWithdraw,
  onConfirmWithdraw,
}: {
  listing: Listing;
  busy: boolean;
  confirming: boolean;
  onAskWithdraw: () => void;
  onCancelWithdraw: () => void;
  onConfirmWithdraw: () => void;
}) {
  const editable = listing.status === 'ACTIVE';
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
          <Badge tone={editable ? 'brand' : 'neutral'}>{STATUS_LABELS[listing.status]}</Badge>
          <Badge>{CONDITION_LABELS[listing.condition]}</Badge>
          {listing.cashEnabled ? <Badge tone="warn">Cash ok</Badge> : null}
          <span className="text-xs text-slate-500">
            {listing.images.length} photo{listing.images.length === 1 ? '' : 's'} ·{' '}
            {formatAge(listing.createdAt)}
          </span>
        </div>

        {confirming ? (
          <div className="mt-1 flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 px-3 py-2">
            <p className="text-sm text-rose-900">Withdraw this listing from search?</p>
            <Button variant="danger" size="sm" disabled={busy} onClick={onConfirmWithdraw}>
              {busy ? 'Withdrawing…' : 'Yes, withdraw'}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={onCancelWithdraw}>
              Keep it
            </Button>
          </div>
        ) : (
          <div className="mt-auto flex flex-wrap gap-1.5">
            {editable ? (
              <>
                <ButtonLink to={`/listings/${listing.id}/edit`} variant="secondary" size="sm">
                  Edit
                </ButtonLink>
                <Button variant="danger" size="sm" onClick={onAskWithdraw}>
                  Withdraw
                </Button>
              </>
            ) : (
              <p className="text-xs text-slate-500">
                {listing.status === 'REMOVED' ? 'Withdrawn from search.' : 'No longer editable.'}
              </p>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
