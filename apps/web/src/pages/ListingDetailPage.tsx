import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { BuyPanel } from '../components/BuyPanel';
import { CoverImage } from '../components/ListingCard';
import { ReportForm } from '../components/ReportForm';
import { RatingBadge } from '../components/Reviews';
import { Badge, Button, Card, EmptyState, Loading } from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  CONDITION_LABELS,
  STATUS_LABELS,
  formatAge,
  formatDay,
  formatPrice,
} from '../lib/listings';

export function ListingDetailPage() {
  const { id = '' } = useParams();
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const [active, setActive] = useState(0);

  const listing = useQuery({
    queryKey: ['listing', id],
    queryFn: () => api.listing(id),
    enabled: id !== '',
  });

  const wishlist = useQuery({ queryKey: ['wishlist'], queryFn: () => api.wishlist() });
  const saved = wishlist.data?.items.some((w) => w.listing.id === id) ?? false;

  const toggleSaved = useMutation({
    mutationFn: () => (saved ? api.removeFromWishlist(id) : api.addToWishlist(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['wishlist'] }),
  });

  const navigate = useNavigate();
  const messageSeller = useMutation({
    mutationFn: () => api.openListingConversation(id),
    onSuccess: ({ conversation }) => void navigate(`/messages/${conversation.id}`),
  });

  if (listing.isPending) return <Loading label="Loading listing…" />;
  if (listing.isError) {
    const missing = listing.error instanceof ApiError && listing.error.status === 404;
    return (
      <EmptyState
        title={missing ? 'That listing is gone' : 'Could not load this listing'}
        action={
          <Link
            to="/"
            className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
          >
            Back to browse
          </Link>
        }
      >
        {missing
          ? 'It may have been withdrawn by the seller.'
          : 'Something went wrong talking to the server.'}
      </EmptyState>
    );
  }

  const item = listing.data.listing;
  const isOwner = user?.id === item.seller.id;
  const images = item.images;
  const cover = images[Math.min(active, Math.max(0, images.length - 1))] ?? null;

  return (
    <div className="space-y-5">
      <Link to="/" className="inline-block text-sm font-semibold text-brand-700 hover:underline">
        ← Back to browse
      </Link>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="aspect-4/3 overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
            <CoverImage
              url={cover?.url ?? null}
              title={item.title}
              categorySlug={item.category.slug}
            />
          </div>
          {images.length > 1 ? (
            <ul className="grid grid-cols-5 gap-2">
              {images.map((image, index) => (
                <li key={image.id}>
                  <button
                    type="button"
                    onClick={() => setActive(index)}
                    aria-label={`Show photo ${index + 1} of ${images.length}`}
                    aria-current={index === active}
                    className={`aspect-square w-full overflow-hidden rounded-xl border-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
                      index === active ? 'border-brand-600' : 'border-transparent'
                    }`}
                  >
                    <img
                      src={image.url}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="space-y-4">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="brand">{item.category.name}</Badge>
              <Badge>{CONDITION_LABELS[item.condition]}</Badge>
              {item.cashEnabled ? <Badge tone="warn">Cash in person ok</Badge> : null}
              {item.status !== 'ACTIVE' ? <Badge>{STATUS_LABELS[item.status]}</Badge> : null}
              {item.hidden ? <Badge tone="bad">Hidden by a moderator</Badge> : null}
            </div>
            <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-slate-900">
              {item.title}
            </h1>
            <p className="mt-1 text-2xl font-bold text-slate-900">{formatPrice(item.pricePaise)}</p>
          </div>

          <p className="text-sm whitespace-pre-line text-slate-700">{item.description}</p>

          <dl className="grid grid-cols-1 gap-y-2 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
            <dt className="font-medium text-slate-500">Seller</dt>
            <dd className="text-slate-900">
              <Link
                to={`/users/${item.seller.id}`}
                className="font-medium text-brand-700 hover:underline"
              >
                {item.seller.name}
              </Link>
              {isOwner ? ' (you)' : ''} <RatingBadge rating={item.seller.rating} />
            </dd>
            <dt className="font-medium text-slate-500">Meet at</dt>
            <dd className="text-slate-900">{item.location}</dd>
            {item.sellBy ? (
              <>
                <dt className="font-medium text-slate-500">Wants it gone by</dt>
                <dd className="text-slate-900">{formatDay(item.sellBy)}</dd>
              </>
            ) : null}
            <dt className="font-medium text-slate-500">Listed</dt>
            <dd className="text-slate-900">{formatAge(item.createdAt)}</dd>
          </dl>

          {isOwner ? (
            <Card className="!p-4">
              <p className="text-sm text-slate-600">This is your listing.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  to={`/listings/${item.id}/edit`}
                  className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700"
                >
                  Edit listing
                </Link>
                <Link
                  to="/my-listings"
                  className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  My listings
                </Link>
              </div>
            </Card>
          ) : (
            <div className="space-y-3">
              <BuyPanel listing={item} />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={saved ? 'secondary' : 'primary'}
                  disabled={toggleSaved.isPending || wishlist.isPending}
                  aria-pressed={saved}
                  onClick={() => toggleSaved.mutate()}
                >
                  {saved ? '♥ Saved' : '♡ Save for later'}
                </Button>
                <Button
                  variant="secondary"
                  disabled={messageSeller.isPending}
                  onClick={() => messageSeller.mutate()}
                >
                  Message seller
                </Button>
              </div>
              {messageSeller.isError ? (
                <p role="alert" className="text-sm text-rose-700">
                  You can't start a conversation about this listing right now.
                </p>
              ) : null}
              <ReportForm targetType="LISTING" targetId={item.id} label="Report this listing" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
