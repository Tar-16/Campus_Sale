import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { BuyPanel } from '../components/BuyPanel';
import { CoverImage } from '../components/ListingCard';
import { ReportForm } from '../components/ReportForm';
import { RatingBadge } from '../components/Reviews';
import { Pinned, PriceSticker } from '../components/Pinned';
import { BookmarkIcon } from '../components/icons';
import { ListingDetailSkeleton } from '../components/skeletons';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  Page,
  TextLink,
  VerifiedTag,
  pageTitleClass,
  useDocumentTitle,
} from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  CONDITION_LABELS,
  STATUS_LABELS,
  formatAge,
  formatDay,
  formatPrice,
} from '../lib/listings';
import { useSaved } from '../lib/useSaved';

export function ListingDetailPage() {
  const { id = '' } = useParams();
  const { api, user } = useAuth();
  const [active, setActive] = useState(0);

  const listing = useQuery({
    queryKey: ['listing', id],
    queryFn: () => api.listing(id),
    enabled: id !== '',
  });

  const { saved, busy: savingBusy, toggle: toggleSaved } = useSaved(id);

  const navigate = useNavigate();
  const messageSeller = useMutation({
    mutationFn: () => api.openListingConversation(id),
    onSuccess: ({ conversation }) => void navigate(`/messages/${conversation.id}`),
  });

  useDocumentTitle(listing.data?.listing.title ?? 'Listing');

  if (listing.isPending) return <ListingDetailSkeleton label="Loading listing…" />;
  if (listing.isError) {
    const missing = listing.error instanceof ApiError && [400, 404].includes(listing.error.status);
    if (!missing) {
      return <ErrorState title="Could not load this listing" onRetry={listing.refetch} />;
    }
    return (
      <EmptyState
        title="That listing is gone"
        action={<ButtonLink to="/">Back to browse</ButtonLink>}
      >
        It may have been withdrawn by the seller.
      </EmptyState>
    );
  }

  const item = listing.data.listing;
  const isOwner = user?.id === item.seller.id;
  const images = item.images;
  const cover = images[Math.min(active, Math.max(0, images.length - 1))] ?? null;

  return (
    <Page>
      <TextLink to="/" className="inline-block text-[15px]">
        ← Browse
      </TextLink>

      <div className="grid gap-8 lg:gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Pinned index={2} className="p-3.5 sm:p-4">
            <div className="aspect-4/3">
              <CoverImage url={cover?.url ?? null} />
            </div>
            <PriceSticker index={2}>{formatPrice(item.pricePaise)}</PriceSticker>
          </Pinned>
          {images.length > 1 ? (
            <ul className="grid grid-cols-5 gap-2.5">
              {images.map((image, index) => (
                <li key={image.id}>
                  <button
                    type="button"
                    onClick={() => setActive(index)}
                    aria-label={`Show photo ${index + 1} of ${images.length}`}
                    aria-current={index === active}
                    className={`aspect-square w-full cursor-pointer border-3 bg-photo ${
                      index === active ? 'border-red' : 'border-card hover:border-ink'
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

        <div className="space-y-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge>{item.category.name}</Badge>
              <Badge>{CONDITION_LABELS[item.condition]}</Badge>
              {item.cashEnabled ? <Badge tone="warn">Cash in person ok</Badge> : null}
              {item.status !== 'ACTIVE' ? <Badge>{STATUS_LABELS[item.status]}</Badge> : null}
              {item.hidden ? <Badge tone="bad">Hidden by a moderator</Badge> : null}
            </div>
            <h1 className={`mt-3 ${pageTitleClass}`}>{item.title}</h1>
          </div>

          <p className="leading-normal whitespace-pre-line wrap-anywhere">{item.description}</p>

          <dl className="grid grid-cols-1 gap-y-1 border-y-2 border-dashed border-rule py-4 text-[15px] sm:grid-cols-[auto_1fr] sm:gap-x-5 sm:gap-y-2.5">
            <dt className="field-label max-sm:not-first:mt-2">Seller</dt>
            <dd className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>
                <TextLink to={`/users/${item.seller.id}`}>{item.seller.name}</TextLink>
                {isOwner ? ' (you)' : ''}
              </span>
              <VerifiedTag />
              <RatingBadge rating={item.seller.rating} />
            </dd>
            <dt className="field-label max-sm:not-first:mt-2">Meet at</dt>
            <dd>{item.location}</dd>
            {item.sellBy ? (
              <>
                <dt className="field-label max-sm:not-first:mt-2">Wants it gone by</dt>
                <dd>{formatDay(item.sellBy)}</dd>
              </>
            ) : null}
            <dt className="field-label max-sm:not-first:mt-2">Listed</dt>
            <dd>{formatAge(item.createdAt)}</dd>
          </dl>

          {isOwner ? (
            <Card padding="sm">
              <p className="text-[15px]">This is your listing.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <ButtonLink to={`/listings/${item.id}/edit`}>Edit listing</ButtonLink>
                <ButtonLink to="/my-listings" variant="secondary">
                  My listings
                </ButtonLink>
              </div>
            </Card>
          ) : (
            <div className="space-y-3">
              <BuyPanel listing={item} />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  disabled={savingBusy}
                  aria-pressed={saved}
                  onClick={toggleSaved}
                >
                  <BookmarkIcon filled={saved} />
                  {saved ? 'Saved' : 'Save for later'}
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
                <p role="alert" className="text-sm font-medium text-red">
                  You can't start a conversation about this listing right now.
                </p>
              ) : null}
              <ReportForm targetType="LISTING" targetId={item.id} label="Report this listing" />
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}
