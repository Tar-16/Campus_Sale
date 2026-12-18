import type { Db } from '../db.js';

export interface Rating {
  /** Mean of the stars, one decimal place; null when there are no reviews. */
  average: number | null;
  count: number;
}

const EMPTY: Rating = { average: null, count: 0 };

/**
 * Seller ratings for a set of users, in one grouped query: the mean of the
 * reviews they received AS A SELLER. Reviews a user got as a buyer say nothing
 * about buying from them, so they do not count here.
 */
export async function sellerRatings(
  db: Db,
  userIds: readonly string[],
): Promise<Map<string, Rating>> {
  const unique = [...new Set(userIds)];
  const out = new Map<string, Rating>(unique.map((id) => [id, EMPTY]));
  if (unique.length === 0) return out;
  const groups = await db.review.groupBy({
    by: ['revieweeId'],
    where: { revieweeId: { in: unique }, revieweeRole: 'SELLER' },
    _avg: { rating: true },
    _count: { _all: true },
  });
  for (const g of groups) {
    out.set(g.revieweeId, {
      average: g._avg.rating === null ? null : Math.round(g._avg.rating * 10) / 10,
      count: g._count._all,
    });
  }
  return out;
}

export async function sellerRating(db: Db, userId: string): Promise<Rating> {
  return (await sellerRatings(db, [userId])).get(userId) ?? EMPTY;
}
