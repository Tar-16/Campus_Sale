import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ListingCard } from '../components/ListingCard';
import { ReportForm } from '../components/ReportForm';
import { RatingBadge, ReviewList } from '../components/Reviews';
import { Badge, EmptyState, Loading } from '../components/ui';
import { useAuth } from '../lib/auth';
import type { Listing, ListingSummary } from '../lib/listings';

const toSummary = (l: Listing): ListingSummary => ({
  ...l,
  coverImageUrl: l.images[0]?.url ?? null,
  imageCount: l.images.length,
});

/** A user's public profile: seller rating, reviews and what they are selling. */
export function ProfilePage() {
  const { id = '' } = useParams();
  const { api, user } = useAuth();
  const profile = useQuery({
    queryKey: ['profile', id],
    queryFn: () => api.profile(id),
    enabled: id !== '',
  });

  if (profile.isPending) return <Loading label="Loading profile…" />;
  if (profile.isError) {
    return (
      <EmptyState
        title="Profile not found"
        action={
          <Link
            to="/"
            className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
          >
            Back to browse
          </Link>
        }
      />
    );
  }

  const p = profile.data;
  const isMe = user?.id === p.user.id;
  const since = new Date(p.user.memberSince).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {p.user.name}
            {isMe ? <span className="font-normal text-slate-500"> (you)</span> : null}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Member since {since} · <RatingBadge rating={p.sellerRating} />
          </p>
        </div>
        {p.user.banned ? <Badge tone="bad">Banned</Badge> : null}
      </div>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Reviews as a seller</h2>
        {p.reviews.length === 0 ? (
          <p className="text-sm text-slate-600">No reviews yet.</p>
        ) : (
          <ReviewList reviews={p.reviews} />
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Listings</h2>
        {p.listings.length === 0 ? (
          <p className="text-sm text-slate-600">Nothing for sale right now.</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {p.listings.map((l) => (
              <li key={l.id}>
                <ListingCard listing={toSummary(l)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {isMe ? null : <ReportForm targetType="USER" targetId={p.user.id} label="Report this user" />}
    </div>
  );
}
