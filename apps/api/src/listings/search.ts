import { z } from 'zod';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { ListingCondition } from '../generated/prisma/enums.js';
import { Prisma } from '../generated/prisma/client.js';
import { badRequest } from '../lib/httpError.js';

export const LISTING_SORTS = ['relevance', 'newest', 'price_asc', 'price_desc'] as const;
export type ListingSort = (typeof LISTING_SORTS)[number];

export interface SearchFilters {
  q?: string;
  categorySlug?: string;
  minPricePaise?: number;
  maxPricePaise?: number;
  conditions?: ListingCondition[];
  /** Only listings whose seller accepted in-person cash orders. */
  cashOnly?: boolean;
  sort?: ListingSort;
  cursor?: string;
  limit?: number;
}

export interface SearchRow {
  id: string;
  title: string;
  description: string;
  pricePaise: number;
  condition: ListingCondition;
  location: string;
  sellBy: Date | null;
  cashEnabled: boolean;
  createdAt: Date;
  sellerId: string;
  sellerName: string;
  categorySlug: string;
  categoryName: string;
  coverImageKey: string | null;
  imageCount: number;
  rank: number;
}

export interface SearchPage {
  items: SearchRow[];
  nextCursor: string | null;
}

/**
 * The indexed document, repeated verbatim from the expression in
 * 20260108000000_listings_invariants. Postgres only uses an expression index
 * when the query's expression matches the indexed one exactly, so these two must
 * stay character-for-character equivalent; that is why it lives in one constant
 * used by both the WHERE clause and the ranking.
 */
const DOCUMENT = Prisma.sql`(
  setweight(to_tsvector('english', l."title"), 'A') ||
  setweight(to_tsvector('english', l."description"), 'B')
)`;

const tsQuery = (q: string) => Prisma.sql`websearch_to_tsquery('english', ${q})`;

/** The sort key exposed in the cursor, per sort order. Checked on the way back in. */
const cursorSchema = z.object({
  sort: z.enum(LISTING_SORTS),
  /** Primary sort value: ISO date, paise, or relevance score. */
  k: z.union([z.string(), z.number()]),
  /** Tie-breaker, always present: creation time of the last row. */
  t: z.iso.datetime(),
  id: z.uuid(),
});
type CursorState = z.infer<typeof cursorSchema>;

const encodeCursor = (state: CursorState): string =>
  Buffer.from(JSON.stringify(state), 'utf8').toString('base64url');

function decodeCursor(raw: string, sort: ListingSort): CursorState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw badRequest('invalid_cursor');
  }
  const result = cursorSchema.safeParse(parsed);
  if (!result.success) throw badRequest('invalid_cursor');
  const c = result.data;
  // A cursor is only meaningful for the ordering it was produced by: continuing
  // a newest-first scan with a price cursor would silently skip or repeat rows,
  // so the mismatch is reported instead.
  if (c.sort !== sort) throw badRequest('cursor_sort_mismatch');
  // The key is compared with a column, so it must have that column's type.
  const price = sort === 'price_asc' || sort === 'price_desc';
  if (price && !z.int32().safeParse(c.k).success) throw badRequest('invalid_cursor');
  if (sort === 'relevance' && typeof c.k !== 'number') throw badRequest('invalid_cursor');
  return c;
}

/**
 * Searches ACTIVE listings.
 *
 * Text matching has two branches, OR'd together:
 *  - Postgres full-text search over the weighted title+description document,
 *    which handles stemming ("cycles" finds "cycle") and multi-word queries;
 *  - pg_trgm word similarity on the title, which handles typos that stemming
 *    cannot ("cycel", "textbok"), for single-word queries only. Its threshold is
 *    a config value, set transaction-locally so it cannot leak to other pooled
 *    connections or to later queries on this one.
 *
 * Paging is keyset ("cursor"), not OFFSET: a buyer scrolling the browse page
 * while sellers post new items would otherwise see rows shift between pages, and
 * deep OFFSET pages get linearly slower. Every ordering ends with the listing id
 * so the sort is total and the cursor can never be ambiguous.
 */
export async function searchListings(
  db: Db,
  config: Config,
  filters: SearchFilters,
): Promise<SearchPage> {
  const q = filters.q?.trim() || undefined;
  // Relevance is meaningless without a query, so it falls back to newest first;
  // conversely a text search defaults to relevance.
  const requested = filters.sort ?? (q ? 'relevance' : 'newest');
  const sort: ListingSort = requested === 'relevance' && !q ? 'newest' : requested;

  const limit = Math.min(filters.limit ?? config.search.defaultPageSize, config.search.maxPageSize);
  const cursor = filters.cursor ? decodeCursor(filters.cursor, sort) : null;

  // Moderation: a hidden listing, or any listing of a banned seller, is not for
  // sale and does not appear (existing orders on it carry on regardless).
  const where: Prisma.Sql[] = [
    Prisma.sql`l."status" = 'ACTIVE'`,
    Prisma.sql`l."hidden_at" IS NULL`,
    Prisma.sql`u."banned_at" IS NULL`,
  ];

  // Typo tolerance applies to single-word queries only. `word_similarity`
  // compares the whole query against one continuous extent of the title, so on a
  // multi-word query it happily matches a listing containing just one of the
  // words — "mountain calculator" would return every cycle and every
  // calculator. Full-text search already requires all the words, and keeping
  // that promise matters more than rescuing a typo inside a phrase (per-word
  // fuzzy matching is noted in docs/DEFERRED.md).
  const typoTolerant = q !== undefined && !/\s/.test(q);

  if (q) {
    where.push(
      typoTolerant
        ? Prisma.sql`(${DOCUMENT} @@ ${tsQuery(q)} OR ${q} <% l."title")`
        : Prisma.sql`${DOCUMENT} @@ ${tsQuery(q)}`,
    );
  }
  if (filters.categorySlug) {
    where.push(Prisma.sql`c."slug" = ${filters.categorySlug}`);
  }
  if (filters.minPricePaise !== undefined) {
    where.push(Prisma.sql`l."price_paise" >= ${filters.minPricePaise}`);
  }
  if (filters.maxPricePaise !== undefined) {
    where.push(Prisma.sql`l."price_paise" <= ${filters.maxPricePaise}`);
  }
  if (filters.conditions?.length) {
    // ARRAY[...] of individually bound values rather than one array parameter:
    // the driver adapters do not agree on how to serialise a JS array into a
    // Postgres array literal, and each value still travels as a parameter.
    where.push(
      Prisma.sql`l."condition" = ANY(ARRAY[${Prisma.join(
        filters.conditions,
      )}]::"ListingCondition"[])`,
    );
  }
  if (filters.cashOnly) {
    where.push(Prisma.sql`l."cash_enabled" = true`);
  }

  // Relevance: full-text rank plus trigram closeness, so a title typo-match and
  // a body keyword-match end up on one comparable scale. Without a query the
  // score is a constant and the ORDER BY falls through to created_at.
  const rank = !q
    ? Prisma.sql`0::float8`
    : typoTolerant
      ? Prisma.sql`(ts_rank_cd(${DOCUMENT}, ${tsQuery(q)}) + word_similarity(${q}, l."title"))::float8`
      : Prisma.sql`ts_rank_cd(${DOCUMENT}, ${tsQuery(q)})::float8`;

  if (cursor) where.push(keysetPredicate(sort, cursor, rank));

  const rows = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(
      config.search.trigramThreshold,
    )}, true)`;

    return tx.$queryRaw<SearchRow[]>(Prisma.sql`
      SELECT
        l."id",
        l."title",
        l."description",
        l."price_paise"   AS "pricePaise",
        l."condition",
        l."location",
        l."sell_by"       AS "sellBy",
        l."cash_enabled"  AS "cashEnabled",
        l."created_at"    AS "createdAt",
        l."seller_id"     AS "sellerId",
        u."name"          AS "sellerName",
        c."slug"          AS "categorySlug",
        c."name"          AS "categoryName",
        img."storage_key" AS "coverImageKey",
        COALESCE(cnt."n", 0)::int AS "imageCount",
        ${rank} AS "rank"
      FROM "listings" l
      JOIN "users" u      ON u."id" = l."seller_id"
      JOIN "categories" c ON c."id" = l."category_id"
      -- The cover is position 0 by definition; LATERAL keeps it to one row per
      -- listing instead of fanning the result out across every image.
      LEFT JOIN LATERAL (
        SELECT i."storage_key" FROM "listing_images" i
        WHERE i."listing_id" = l."id" ORDER BY i."position" LIMIT 1
      ) img ON true
      LEFT JOIN LATERAL (
        SELECT count(*) AS "n" FROM "listing_images" i WHERE i."listing_id" = l."id"
      ) cnt ON true
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY ${orderBy(sort, rank)}
      LIMIT ${limit + 1}
    `);
  });

  // One row beyond the page proves there is a next page without a second COUNT.
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);

  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeCursor({
            sort,
            k: cursorKey(sort, last),
            t: last.createdAt.toISOString(),
            id: last.id,
          })
        : null,
  };
}

function cursorKey(sort: ListingSort, row: SearchRow): string | number {
  switch (sort) {
    case 'relevance':
      return row.rank;
    case 'price_asc':
    case 'price_desc':
      return row.pricePaise;
    case 'newest':
      return row.createdAt.toISOString();
  }
}

function orderBy(sort: ListingSort, rank: Prisma.Sql): Prisma.Sql {
  switch (sort) {
    case 'relevance':
      return Prisma.sql`${rank} DESC, l."created_at" DESC, l."id" DESC`;
    case 'price_asc':
      return Prisma.sql`l."price_paise" ASC, l."created_at" DESC, l."id" DESC`;
    case 'price_desc':
      return Prisma.sql`l."price_paise" DESC, l."created_at" DESC, l."id" DESC`;
    case 'newest':
      return Prisma.sql`l."created_at" DESC, l."id" DESC`;
  }
}

/**
 * "Everything strictly after the cursor row" in the current ordering.
 *
 * Written as an explicit row comparison rather than Postgres's `(a,b) < (x,y)`
 * because the orderings mix directions (price ascending, then newest first), and
 * a row constructor can only compare in one direction at a time.
 */
function keysetPredicate(sort: ListingSort, c: CursorState, rank: Prisma.Sql): Prisma.Sql {
  const createdAt = Prisma.sql`${new Date(c.t)}::timestamptz`;
  const after = Prisma.sql`(l."created_at" < ${createdAt} OR (l."created_at" = ${createdAt} AND l."id" < ${c.id}::uuid))`;

  switch (sort) {
    case 'newest':
      return after;
    case 'relevance':
      return Prisma.sql`(${rank} < ${Number(c.k)}::float8 OR (${rank} = ${Number(
        c.k,
      )}::float8 AND ${after}))`;
    case 'price_asc':
      return Prisma.sql`(l."price_paise" > ${Number(c.k)} OR (l."price_paise" = ${Number(
        c.k,
      )} AND ${after}))`;
    case 'price_desc':
      return Prisma.sql`(l."price_paise" < ${Number(c.k)} OR (l."price_paise" = ${Number(
        c.k,
      )} AND ${after}))`;
  }
}
