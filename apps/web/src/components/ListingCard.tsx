import { Link } from 'react-router';
import { useAuth } from '../lib/auth';
import { CONDITION_LABELS, formatAge, formatPrice, type ListingSummary } from '../lib/listings';
import { useSaved } from '../lib/useSaved';
import { Pinned, PriceSticker } from './Pinned';
import { RatingBadge } from './Reviews';
import { BookmarkIcon, CameraIcon } from './icons';
import { CashTag, VerifiedTag } from './ui';

/**
 * A listing's cover image, or an empty photo slot when it has none. `compact`
 * is for thumbnails, where the words would not fit.
 */
export function CoverImage({ url, compact = false }: { url: string | null; compact?: boolean }) {
  if (url) {
    return <img src={url} alt="" loading="lazy" className="h-full w-full bg-photo object-cover" />;
  }
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 border-2 border-dashed border-edge bg-no-photo text-muted">
      <CameraIcon />
      <span className={compact ? 'sr-only' : 'condensed text-base tracking-[0.1em]'}>
        No photo yet
      </span>
    </div>
  );
}

/** The thumbnail of a row. The row's title is the real link; this one is for the mouse. */
export function RowThumbnail({ to, url }: { to: string; url: string | null }) {
  return (
    <Link to={to} className="size-20 shrink-0 sm:size-24" aria-hidden="true" tabIndex={-1}>
      <CoverImage url={url} compact />
    </Link>
  );
}

function SaveButton({ listing }: { listing: ListingSummary }) {
  const { saved, busy, toggle } = useSaved(listing.id);
  return (
    <button
      type="button"
      aria-label={`Save ${listing.title}`}
      aria-pressed={saved}
      disabled={busy}
      onClick={toggle}
      className={`absolute top-6 left-5.5 z-10 grid size-11 cursor-pointer place-items-center border-2 ${
        saved ? 'border-red bg-red text-white' : 'border-ink bg-card text-ink'
      }`}
    >
      <BookmarkIcon filled={saved} />
    </button>
  );
}

/**
 * An index card on the board. The title's link is stretched over the whole
 * card, so the save button can sit on top of it without being inside a link.
 */
export function ListingCard({ listing, index = 0 }: { listing: ListingSummary; index?: number }) {
  const { user } = useAuth();
  const { seller } = listing;
  return (
    <Pinned index={index} lifts className="flex h-full flex-col p-3.5 pb-4.5">
      {/* min-h-0: as a flex item the frame would otherwise grow to fit a portrait photo. */}
      <div className="aspect-4/3 min-h-0">
        <CoverImage url={listing.coverImageUrl} />
      </div>
      <PriceSticker index={index}>{formatPrice(listing.pricePaise)}</PriceSticker>
      {/* The API refuses to save your own listing. */}
      {seller.id === user?.id ? null : <SaveButton listing={listing} />}

      <h3 className="condensed mt-3.5 mb-1 line-clamp-2 text-[26px] leading-[1.05]">
        <Link
          to={`/listings/${listing.id}`}
          className="outline-none after:absolute after:inset-0 focus-visible:after:outline-3 focus-visible:after:outline-offset-3 focus-visible:after:outline-red"
        >
          {listing.title}
        </Link>
      </h3>
      <p className="text-sm text-muted">
        <span>{CONDITION_LABELS[listing.condition]}</span> · {listing.location} ·{' '}
        {formatAge(listing.createdAt)}
      </p>
      <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2.5 text-sm">
        <strong className="font-semibold">{seller.name}</strong>
        <VerifiedTag />
        {seller.rating.count > 0 ? <RatingBadge rating={seller.rating} /> : <span>New seller</span>}
        {listing.cashEnabled ? <CashTag className="ml-auto" /> : null}
      </div>
    </Pinned>
  );
}
