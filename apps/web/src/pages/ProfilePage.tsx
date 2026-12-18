import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { ListingCard } from '../components/ListingCard';
import { ReportForm } from '../components/ReportForm';
import { Pinned } from '../components/Pinned';
import { RatingBadge, ReviewList } from '../components/Reviews';
import { PanelsSkeleton, listingGridClass } from '../components/skeletons';
import {
  Badge,
  ButtonLink,
  EmptyState,
  Page,
  PageHeader,
  SectionTitle,
  VerifiedTag,
} from '../components/ui';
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

  if (profile.isPending) return <PanelsSkeleton label="Loading profile…" />;
  if (profile.isError) {
    return (
      <EmptyState
        title="Profile not found"
        action={<ButtonLink to="/">Back to browse</ButtonLink>}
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
    <Page>
      <PageHeader
        title={p.user.name}
        titleSuffix={isMe ? <span className="text-muted"> (you)</span> : null}
        description={
          <span className="flex flex-wrap items-center gap-2">
            Member since {since} · <RatingBadge rating={p.sellerRating} /> <VerifiedTag />
          </span>
        }
        badge={p.user.banned ? <Badge tone="bad">Banned</Badge> : null}
      />

      <section className="space-y-6">
        <SectionTitle>Reviews as a seller</SectionTitle>
        {p.reviews.length === 0 ? (
          <p className="text-[15px] text-muted">No reviews yet.</p>
        ) : (
          <Pinned index={1} shape="row" className="p-5">
            <ReviewList reviews={p.reviews} />
          </Pinned>
        )}
      </section>

      <section className="space-y-6">
        <SectionTitle>Listings</SectionTitle>
        {p.listings.length === 0 ? (
          <p className="text-[15px] text-muted">Nothing for sale right now.</p>
        ) : (
          <ul className={listingGridClass}>
            {p.listings.map((l, index) => (
              <li key={l.id}>
                <ListingCard listing={toSummary(l)} index={index} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {isMe ? null : <ReportForm targetType="USER" targetId={p.user.id} label="Report this user" />}
    </Page>
  );
}
