import { Link } from 'react-router';
import { CONDITION_LABELS, formatAge, formatPrice, type ListingSummary } from '../lib/listings';
import { RatingBadge } from './Reviews';
import { Badge } from './ui';

/**
 * A listing's cover image, or a tinted tile when it has none.
 *
 * Every category gets its own hue so a page of imageless listings still reads as
 * a grid of distinct things rather than a column of identical grey boxes.
 */
export function CoverImage({
  url,
  title,
  categorySlug,
  className = '',
}: {
  url: string | null;
  title: string;
  categorySlug: string;
  className?: string;
}) {
  const tints: Record<string, string> = {
    books: 'from-amber-100 to-amber-200 text-amber-800',
    electronics: 'from-sky-100 to-sky-200 text-sky-800',
    cycles: 'from-emerald-100 to-emerald-200 text-emerald-800',
    'hostel-essentials': 'from-rose-100 to-rose-200 text-rose-800',
    notes: 'from-lime-100 to-lime-200 text-lime-800',
    other: 'from-violet-100 to-violet-200 text-violet-800',
  };
  if (url) {
    return (
      <img src={url} alt="" loading="lazy" className={`h-full w-full object-cover ${className}`} />
    );
  }
  return (
    <div
      aria-hidden="true"
      className={`flex h-full w-full items-center justify-center bg-linear-to-br text-2xl font-bold ${tints[categorySlug] ?? tints['other']} ${className}`}
    >
      {title.trim().charAt(0).toUpperCase()}
    </div>
  );
}

export function ListingCard({ listing }: { listing: ListingSummary }) {
  return (
    <Link
      to={`/listings/${listing.id}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
    >
      <div className="aspect-4/3 overflow-hidden bg-slate-100">
        <CoverImage
          url={listing.coverImageUrl}
          title={listing.title}
          categorySlug={listing.category.slug}
          className="transition-transform duration-200 group-hover:scale-[1.02]"
        />
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="line-clamp-2 text-sm font-semibold text-slate-900">{listing.title}</h3>
          <p className="shrink-0 text-sm font-bold text-slate-900">
            {formatPrice(listing.pricePaise)}
          </p>
        </div>
        <p className="line-clamp-2 text-xs text-slate-600">{listing.description}</p>
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
          <Badge>{CONDITION_LABELS[listing.condition]}</Badge>
          <Badge tone="brand">{listing.category.name}</Badge>
          {listing.cashEnabled ? <Badge tone="warn">Cash ok</Badge> : null}
        </div>
        <p className="truncate text-xs text-slate-500">
          {listing.location} · {formatAge(listing.createdAt)}
        </p>
        {listing.seller.rating.count > 0 ? <RatingBadge rating={listing.seller.rating} /> : null}
      </div>
    </Link>
  );
}
