import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Review } from '../lib/trust';
import { renderPage, stubApi } from '../test/render';
import { OrderReviews, RatingBadge } from './Reviews';
import { render } from '@testing-library/react';

const review: Review = {
  id: 'r1',
  orderId: 'o1',
  rating: 4,
  text: 'Smooth handover',
  createdAt: new Date().toISOString(),
  reviewer: { id: 'u2', name: 'Rohan Mehta' },
  revieweeId: 'u1',
  revieweeRole: 'BUYER',
  listingTitle: 'Cycle',
};

describe('OrderReviews', () => {
  it('lets an eligible party post stars and text once', async () => {
    const api = stubApi();
    vi.spyOn(api, 'orderReviews')
      .mockResolvedValueOnce({ items: [], canReview: true })
      .mockResolvedValue({
        items: [{ ...review, reviewer: { id: 'u1', name: 'Asha Rao' } }],
        canReview: false,
      });
    const submit = vi.spyOn(api, 'submitReview').mockResolvedValue({ review });
    const u = userEvent.setup();
    renderPage(<OrderReviews orderId="o1" otherName="Rohan" />, { api });

    const post = await screen.findByRole('button', { name: 'Post review' });
    expect(post).toHaveProperty('disabled', true);
    await u.click(screen.getByLabelText('4 stars'));
    await u.type(screen.getByLabelText('Review (optional)'), '  Great seller ');
    await u.click(post);
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith('o1', { rating: 4, text: 'Great seller' }),
    );
    // The API now says the viewer has reviewed: the form is gone.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Post review' })).toBeNull());
    expect(screen.getByText('Smooth handover')).toBeTruthy();
  });

  it('shows no form when the API says the viewer cannot review', async () => {
    const api = stubApi();
    vi.spyOn(api, 'orderReviews').mockResolvedValue({ items: [review], canReview: false });
    renderPage(<OrderReviews orderId="o1" otherName="Rohan" />, { api });
    expect(await screen.findByText('Smooth handover')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Post review' })).toBeNull();
  });
});

describe('RatingBadge', () => {
  it('reads as words and shows the short form', () => {
    render(<RatingBadge rating={{ average: 4.5, count: 2 }} />);
    expect(screen.getByLabelText('Rated 4.5 out of 5 from 2 reviews').textContent).toBe(
      '★ 4.5 (2)',
    );
  });
});
