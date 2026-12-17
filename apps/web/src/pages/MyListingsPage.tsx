import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { CoverImage } from '../components/ListingCard';
import { Badge, Button, EmptyState, FormError, Loading } from '../components/ui';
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

  if (listings.isPending) return <Loading label="Loading your listings…" />;
  if (listings.isError) {
    return (
      <EmptyState
        title="Could not load your listings"
        action={<Button onClick={() => void listings.refetch()}>Try again</Button>}
      >
        Something went wrong talking to the server.
      </EmptyState>
    );
  }

  const items = listings.data.items;
  const active = items.filter((l) => l.status === 'ACTIVE');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">My listings</h1>
          <p className="mt-1 text-sm text-slate-600">
            {items.length === 0
              ? 'Nothing listed yet.'
              : `${active.length} on sale of ${items.length} total.`}
          </p>
        </div>
        <Link
          to="/listings/new"
          className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700"
        >
          New listing
        </Link>
      </div>

      <FormError>{error}</FormError>

      {items.length === 0 ? (
        <EmptyState
          title="You have not listed anything"
          action={
            <Link
              to="/listings/new"
              className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
            >
              List your first item
            </Link>
          }
        >
          Books, a cycle, hostel gear you are leaving behind — someone on campus wants it.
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
    </div>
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
            <Button
              variant="danger"
              className="min-h-9 px-3 text-xs"
              disabled={busy}
              onClick={onConfirmWithdraw}
            >
              {busy ? 'Withdrawing…' : 'Yes, withdraw'}
            </Button>
            <Button
              variant="ghost"
              className="min-h-9 px-3 text-xs"
              disabled={busy}
              onClick={onCancelWithdraw}
            >
              Keep it
            </Button>
          </div>
        ) : (
          <div className="mt-auto flex flex-wrap gap-1.5">
            {editable ? (
              <>
                <Link
                  to={`/listings/${listing.id}/edit`}
                  className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Edit
                </Link>
                <Button variant="danger" className="min-h-9 px-3 text-xs" onClick={onAskWithdraw}>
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
    </div>
  );
}
