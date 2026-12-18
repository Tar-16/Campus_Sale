import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useAuth } from '../lib/auth';
import { formatAge } from '../lib/listings';
import { type Rating, type Review, formatRating } from '../lib/trust';
import { Button, Card, FormError, SectionTitle, TextArea } from './ui';

/** "★ 4.5 (12)" with an accessible name that reads as words. */
export function RatingBadge({ rating }: { rating: Rating }) {
  const label =
    rating.count === 0 || rating.average === null
      ? 'No reviews yet'
      : `Rated ${rating.average.toFixed(1)} out of 5 from ${rating.count} review${rating.count === 1 ? '' : 's'}`;
  return (
    <span
      role="img"
      aria-label={label}
      className={`text-xs font-medium ${rating.count === 0 ? 'text-slate-500' : 'text-amber-700'}`}
    >
      <span aria-hidden="true">{formatRating(rating)}</span>
    </span>
  );
}

export function Stars({ value }: { value: number }) {
  return (
    <span role="img" aria-label={`${value} out of 5 stars`} className="text-amber-500">
      <span aria-hidden="true">
        {'★'.repeat(value)}
        <span className="text-slate-300">{'★'.repeat(5 - value)}</span>
      </span>
    </span>
  );
}

export function ReviewList({ reviews }: { reviews: Review[] }) {
  return (
    <ul className="space-y-3">
      {reviews.map((r) => (
        <li key={r.id}>
          <Card padding="sm">
            <div className="flex items-center justify-between gap-2">
              <Stars value={r.rating} />
              <span className="text-xs text-slate-500">{formatAge(r.createdAt)}</span>
            </div>
            {r.text ? <p className="mt-1 text-sm text-slate-800">{r.text}</p> : null}
            <p className="mt-1 text-xs text-slate-500">
              {r.reviewer.name} · {r.listingTitle}
            </p>
          </Card>
        </li>
      ))}
    </ul>
  );
}

/**
 * On a completed order: the review form (once per side) and both sides'
 * reviews. Eligibility comes from the API's `canReview`.
 */
export function OrderReviews({ orderId, otherName }: { orderId: string; otherName: string }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(0);
  const [text, setText] = useState('');

  const reviews = useQuery({
    queryKey: ['order-reviews', orderId],
    queryFn: () => api.orderReviews(orderId),
  });
  const submit = useMutation({
    mutationFn: () => api.submitReview(orderId, { rating, text: text.trim() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['order-reviews', orderId] }),
  });

  if (reviews.isPending || reviews.isError) return null;
  const { items, canReview } = reviews.data;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (rating > 0) submit.mutate();
  };

  return (
    <Card className="space-y-4">
      <SectionTitle>Reviews</SectionTitle>
      {canReview ? (
        <form onSubmit={onSubmit} className="space-y-3">
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-slate-700">
              How was dealing with {otherName}?
            </legend>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="cursor-pointer">
                  <input
                    type="radio"
                    name={`rating-${orderId}`}
                    value={n}
                    checked={rating === n}
                    aria-label={`${n} star${n === 1 ? '' : 's'}`}
                    onChange={() => setRating(n)}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`inline-flex size-11 items-center justify-center rounded-xl text-2xl peer-focus-visible:outline-2 peer-focus-visible:outline-brand-600 ${
                      n <= rating ? 'text-amber-500' : 'text-slate-300'
                    }`}
                  >
                    ★
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <TextArea
            label="Review (optional)"
            rows={3}
            maxLength={1000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <FormError>{submit.isError ? 'Could not save your review. Try again.' : null}</FormError>
          <Button type="submit" disabled={rating === 0 || submit.isPending}>
            Post review
          </Button>
        </form>
      ) : null}
      {items.length > 0 ? (
        <ReviewList reviews={items} />
      ) : canReview ? null : (
        <p className="text-sm text-slate-600">No reviews on this order yet.</p>
      )}
    </Card>
  );
}
