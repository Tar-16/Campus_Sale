import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createTestDb, login, uniqueEmail } from '../test/helpers.js';

// Search is the one feature here that is mostly SQL, so these run against real
// Postgres behaviour (PGlite with pg_trgm) rather than a stub.

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
let ctx: ReturnType<typeof createTestApp>;
let token: string;
let sellerId: string;
let categories: Record<string, string>;

interface Seed {
  title: string;
  description?: string;
  pricePaise?: number;
  category?: string;
  condition?: 'NEW' | 'LIKE_NEW' | 'GOOD' | 'FAIR';
  cash?: boolean;
  status?: 'ACTIVE' | 'RESERVED' | 'SOLD' | 'REMOVED';
  /** Minutes to backdate createdAt by, so "newest" has something to order. */
  ageMinutes?: number;
}

async function seed(items: Seed[]): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const item of items) {
    const row = await db.listing.create({
      data: {
        sellerId,
        categoryId: categories[item.category ?? 'other']!,
        title: item.title,
        description: item.description ?? 'A perfectly ordinary description of the item.',
        pricePaise: item.pricePaise ?? 100000,
        condition: item.condition ?? 'GOOD',
        location: 'Hostel 5',
        status: item.status ?? 'ACTIVE',
        cashEnabled: item.cash ?? false,
        cashDisclaimerAcceptedAt: item.cash ? new Date() : null,
        ...(item.ageMinutes ? { createdAt: new Date(Date.now() - item.ageMinutes * 60_000) } : {}),
      },
    });
    ids[item.title] = row.id;
  }
  return ids;
}

interface Summary {
  id: string;
  title: string;
  pricePaise: number;
}

async function search(
  query: string,
): Promise<{ titles: string[]; nextCursor: string | null; items: Summary[] }> {
  const res = await request(ctx.app)
    .get(`/listings${query ? `?${query}` : ''}`)
    .set({ Authorization: `Bearer ${token}` })
    .expect(200);
  return {
    titles: res.body.items.map((i: Summary) => i.title),
    items: res.body.items,
    nextCursor: res.body.nextCursor,
  };
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  ctx = createTestApp(db);
  const email = uniqueEmail('searcher');
  token = (await login(ctx, email)).accessToken;
  sellerId = (await db.user.findUniqueOrThrow({ where: { email } })).id;
  categories = Object.fromEntries(
    (await db.category.findMany({ select: { slug: true, id: true } })).map((c) => [c.slug, c.id]),
  );
});

afterAll(async () => {
  await db.$disconnect();
  await close();
});

beforeEach(async () => {
  await db.listing.deleteMany();
});

describe('matching', () => {
  beforeEach(async () => {
    await seed([
      {
        title: 'Used mountain cycle',
        description: 'Hero sprint pro with new tyres.',
        category: 'cycles',
      },
      {
        title: 'DSA textbook',
        description: 'Cormen, introduction to algorithms.',
        category: 'books',
      },
      {
        title: 'Study lamp',
        description: 'Philips desk lamp, perfect for a hostel room.',
        category: 'hostel-essentials',
      },
      {
        title: 'Casio calculator fx-991',
        description: 'Scientific calculator, allowed in exams.',
        category: 'electronics',
      },
    ]);
  });

  it('returns everything when there is no query', async () => {
    expect((await search('')).titles).toHaveLength(4);
  });

  it('finds a listing by a word in its title', async () => {
    expect((await search('q=cycle')).titles).toEqual(['Used mountain cycle']);
  });

  it('finds a listing by a word only in its description', async () => {
    expect((await search('q=Cormen')).titles).toEqual(['DSA textbook']);
  });

  it('stems, so a plural finds the singular', async () => {
    expect((await search('q=cycles')).titles).toEqual(['Used mountain cycle']);
  });

  it('is case insensitive', async () => {
    expect((await search('q=CYCLE')).titles).toEqual(['Used mountain cycle']);
  });

  it('requires every word of a multi-word query', async () => {
    expect((await search('q=mountain%20cycle')).titles).toEqual(['Used mountain cycle']);
    // Not "every listing containing either word": a phrase query that cannot be
    // satisfied returns nothing rather than loose trigram matches.
    expect((await search('q=mountain%20calculator')).titles).toEqual([]);
  });

  it('returns nothing for a query that matches nothing', async () => {
    expect((await search('q=refrigerator')).titles).toEqual([]);
  });

  it('ignores punctuation-only queries instead of erroring', async () => {
    await search('q=%21%21%21');
  });

  describe('typo tolerance (pg_trgm)', () => {
    it.each([
      ['cycel', 'Used mountain cycle'],
      ['textbok', 'DSA textbook'],
      ['calcualtor', 'Casio calculator fx-991'],
    ])('finds the right listing for the typo %s', async (typo, expected) => {
      expect((await search(`q=${typo}`)).titles).toContain(expected);
    });

    it('still rejects a query that resembles nothing', async () => {
      expect((await search('q=zzzqqqxxx')).titles).toEqual([]);
    });

    it('does not apply to multi-word queries', async () => {
      // "cycel" alone finds the cycle; inside a phrase it does not, because
      // whole-query similarity would match far too much. See search.ts.
      expect((await search('q=cycel')).titles).toEqual(['Used mountain cycle']);
      expect((await search('q=mountain%20cycel')).titles).toEqual([]);
    });

    it('can be tightened by configuration', async () => {
      // At a threshold of 1.0 only an exact word matches, so the typo stops
      // finding anything while the correctly spelled word still does.
      const strict = createTestApp(db, { SEARCH_TRIGRAM_THRESHOLD: '1' });
      const run = (q: string) =>
        request(strict.app)
          .get(`/listings?q=${q}`)
          .set({ Authorization: `Bearer ${token}` })
          .expect(200);
      expect((await run('cycel')).body.items).toEqual([]);
      expect((await run('cycle')).body.items).toHaveLength(1);
    });
  });
});

describe('ranking', () => {
  it('puts a title match above a description-only match', async () => {
    await seed([
      { title: 'Hostel bucket', description: 'Bought it when I moved into the lamp-lit block.' },
      { title: 'Reading lamp', description: 'Warm white, clip-on.' },
    ]);
    expect((await search('q=lamp')).titles[0]).toBe('Reading lamp');
  });

  it('ranks a listing that mentions the word twice above one that mentions it once', async () => {
    await seed([
      { title: 'Chair', description: 'A chair.' },
      {
        title: 'Study chair',
        description: 'A sturdy study chair for a hostel desk, chair wheels included.',
      },
    ]);
    expect((await search('q=chair')).titles[0]).toBe('Study chair');
  });
});

describe('visibility', () => {
  it('shows only ACTIVE listings', async () => {
    await seed([
      { title: 'On sale', status: 'ACTIVE' },
      { title: 'Being bought', status: 'RESERVED' },
      { title: 'Already sold', status: 'SOLD' },
      { title: 'Withdrawn', status: 'REMOVED' },
    ]);
    expect((await search('')).titles).toEqual(['On sale']);
  });
});

describe('filters', () => {
  beforeEach(async () => {
    await seed([
      { title: 'Cheap cycle', category: 'cycles', pricePaise: 100000, condition: 'FAIR' },
      { title: 'Mid cycle', category: 'cycles', pricePaise: 300000, condition: 'GOOD', cash: true },
      { title: 'Costly cycle', category: 'cycles', pricePaise: 900000, condition: 'NEW' },
      {
        title: 'Physics book',
        category: 'books',
        pricePaise: 50000,
        condition: 'LIKE_NEW',
        cash: true,
      },
    ]);
  });

  it('filters by category', async () => {
    expect((await search('category=books')).titles).toEqual(['Physics book']);
  });

  it('filters by minimum price', async () => {
    expect((await search('minPrice=300000&sort=price_asc')).titles).toEqual([
      'Mid cycle',
      'Costly cycle',
    ]);
  });

  it('filters by maximum price', async () => {
    expect((await search('maxPrice=100000&sort=price_asc')).titles).toEqual([
      'Physics book',
      'Cheap cycle',
    ]);
  });

  it('filters by a price range', async () => {
    expect((await search('minPrice=90000&maxPrice=400000&sort=price_asc')).titles).toEqual([
      'Cheap cycle',
      'Mid cycle',
    ]);
  });

  it('rejects a range whose minimum exceeds its maximum', async () => {
    await request(ctx.app)
      .get('/listings?minPrice=500&maxPrice=100')
      .set({ Authorization: `Bearer ${token}` })
      .expect(400);
  });

  it('filters by one condition', async () => {
    expect((await search('condition=NEW')).titles).toEqual(['Costly cycle']);
  });

  it('filters by several conditions at once', async () => {
    expect((await search('condition=NEW&condition=FAIR&sort=price_asc')).titles).toEqual([
      'Cheap cycle',
      'Costly cycle',
    ]);
  });

  it('rejects an unknown condition', async () => {
    await request(ctx.app)
      .get('/listings?condition=MINT')
      .set({ Authorization: `Bearer ${token}` })
      .expect(400);
  });

  it('filters by cash availability', async () => {
    expect((await search('cashOnly=true&sort=price_asc')).titles).toEqual([
      'Physics book',
      'Mid cycle',
    ]);
  });

  it('combines filters with a text query', async () => {
    expect((await search('q=cycle&category=cycles&maxPrice=300000&sort=price_asc')).titles).toEqual(
      ['Cheap cycle', 'Mid cycle'],
    );
  });
});

describe('sorting', () => {
  beforeEach(async () => {
    await seed([
      { title: 'Oldest', pricePaise: 200000, ageMinutes: 300 },
      { title: 'Middle', pricePaise: 100000, ageMinutes: 200 },
      { title: 'Newest', pricePaise: 300000, ageMinutes: 100 },
    ]);
  });

  it('defaults to newest first', async () => {
    expect((await search('')).titles).toEqual(['Newest', 'Middle', 'Oldest']);
  });

  it('sorts by price ascending', async () => {
    expect((await search('sort=price_asc')).titles).toEqual(['Middle', 'Oldest', 'Newest']);
  });

  it('sorts by price descending', async () => {
    expect((await search('sort=price_desc')).titles).toEqual(['Newest', 'Oldest', 'Middle']);
  });

  it('falls back to newest when relevance is asked for without a query', async () => {
    expect((await search('sort=relevance')).titles).toEqual(['Newest', 'Middle', 'Oldest']);
  });
});

describe('cursor pagination', () => {
  beforeEach(async () => {
    await seed(
      Array.from({ length: 7 }, (_, i) => ({
        title: `Item ${i}`,
        pricePaise: (i + 1) * 10000,
        ageMinutes: (7 - i) * 10,
      })),
    );
  });

  /** Walks every page, returning the titles in order and the number of requests. */
  async function walk(base: string, limit: number) {
    const titles: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await search(
        `${base}${base ? '&' : ''}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      titles.push(...page.titles);
      cursor = page.nextCursor;
      pages++;
      if (pages > 10) throw new Error('cursor did not terminate');
    } while (cursor);
    return { titles, pages };
  }

  it.each(['', 'sort=price_asc', 'sort=price_desc', 'q=item'])(
    'pages through every listing exactly once with %s',
    async (base) => {
      const all = await search(`${base}${base ? '&' : ''}limit=100`);
      const paged = await walk(base, 3);
      expect(paged.titles).toEqual(all.titles);
      expect(paged.titles).toHaveLength(7);
      expect(new Set(paged.titles).size).toBe(7);
      expect(paged.pages).toBe(3);
    },
  );

  it('reports no next cursor on the last page', async () => {
    expect((await search('limit=100')).nextCursor).toBeNull();
  });

  it('breaks ties on equal prices without repeating or dropping a row', async () => {
    await db.listing.deleteMany();
    await seed(Array.from({ length: 5 }, (_, i) => ({ title: `Same ${i}`, pricePaise: 50000 })));
    const paged = await walk('sort=price_asc', 2);
    expect(new Set(paged.titles).size).toBe(5);
  });

  it('rejects a cursor from a different sort order', async () => {
    const first = await search('sort=price_asc&limit=2');
    const res = await request(ctx.app)
      .get(`/listings?sort=newest&limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(400);
    expect(res.body.error).toBe('cursor_sort_mismatch');
  });

  it('rejects a cursor that is not a cursor', async () => {
    const res = await request(ctx.app)
      .get('/listings?cursor=not-a-real-cursor')
      .set({ Authorization: `Bearer ${token}` })
      .expect(400);
    expect(res.body.error).toBe('invalid_cursor');
  });

  it('caps an oversized limit instead of returning the whole table', async () => {
    await request(ctx.app)
      .get('/listings?limit=5000')
      .set({ Authorization: `Bearer ${token}` })
      .expect(400);
  });
});
