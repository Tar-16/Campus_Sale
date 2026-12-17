import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  NOT_AN_IMAGE,
  PNG_BYTES,
  createTestApp,
  createTestDb,
  login,
  uniqueEmail,
} from '../test/helpers.js';

// Covers the rules that are ours rather than the database's: who may edit what,
// what the API accepts, and how images are slotted. The DB-level guarantees
// (position range, uniqueness, cascades) are in src/invariants.test.ts.

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
let ctx: ReturnType<typeof createTestApp>;
let seller: { accessToken: string; userId: string };
let other: { accessToken: string; userId: string };

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function signIn() {
  const email = uniqueEmail();
  const session = await login(ctx, email);
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  return { accessToken: session.accessToken, userId: user.id };
}

const validListing = {
  title: 'Mountain cycle',
  description: 'Hero sprint pro, two years old, new tyres fitted last month.',
  pricePaise: 450000,
  categorySlug: 'cycles',
  condition: 'GOOD' as const,
  location: 'Hostel 5, Room 212',
};

/** Returns the supertest request itself, so callers can chain `.expect(...)`. */
function createListing(token: string, overrides: Record<string, unknown> = {}) {
  return request(ctx.app)
    .post('/listings')
    .set(auth(token))
    .send({ ...validListing, ...overrides });
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  ctx = createTestApp(db);
});

afterAll(async () => {
  await db.$disconnect();
  await close();
});

beforeEach(async () => {
  // Orders reference listings, so they go first. Each test also gets fresh users
  // (unique emails), which keeps "my listings" and wishlist results isolated.
  await db.order.deleteMany();
  await db.wishlistItem.deleteMany();
  await db.listingImage.deleteMany();
  await db.listing.deleteMany();
  ctx.storage.objects.clear();
  seller = await signIn();
  other = await signIn();
});

describe('authentication', () => {
  it.each([
    ['get', '/listings'],
    ['get', '/listings/mine'],
    ['get', '/categories'],
    ['post', '/listings'],
    ['get', '/wishlist'],
  ])('%s %s requires a session', async (method, path) => {
    const res = await (request(ctx.app) as never as Record<string, (p: string) => request.Test>)[
      method
    ]!(path);
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('unauthorized');
  });
});

describe('categories', () => {
  it('returns the seeded categories in display order', async () => {
    const res = await request(ctx.app).get('/categories').set(auth(seller.accessToken)).expect(200);
    expect(res.body.categories.map((c: { slug: string }) => c.slug)).toEqual([
      'books',
      'electronics',
      'cycles',
      'hostel-essentials',
      'notes',
      'other',
    ]);
  });
});

describe('creating a listing', () => {
  it('creates one owned by the signed-in seller', async () => {
    const res = await createListing(seller.accessToken).expect(201);
    expect(res.body.listing).toMatchObject({
      title: 'Mountain cycle',
      pricePaise: 450000,
      condition: 'GOOD',
      status: 'ACTIVE',
      cashEnabled: false,
      category: { slug: 'cycles', name: 'Cycles' },
      seller: { id: seller.userId },
      images: [],
    });
  });

  it('trims whitespace instead of storing it', async () => {
    const res = await createListing(seller.accessToken, {
      title: '  Mountain cycle  ',
      location: '  Hostel 5  ',
    }).expect(201);
    expect(res.body.listing.title).toBe('Mountain cycle');
    expect(res.body.listing.location).toBe('Hostel 5');
  });

  it.each([
    ['a title under 3 characters', { title: 'ab' }],
    ['a description under 10 characters', { description: 'too short' }],
    ['a free price', { pricePaise: 0 }],
    ['a negative price', { pricePaise: -100 }],
    ['a fractional price', { pricePaise: 1.5 }],
    ['an unknown condition', { condition: 'MINT' }],
    ['a blank location', { location: '  ' }],
    ['a past sell-by date', { sellBy: '2020-01-01' }],
    ['a malformed sell-by date', { sellBy: '31-12-2026' }],
  ])('rejects %s', async (_label, overrides) => {
    const res = await createListing(seller.accessToken, overrides).expect(400);
    expect(res.body.error).toBe('invalid_request');
  });

  it('rejects a category that does not exist', async () => {
    const res = await createListing(seller.accessToken, { categorySlug: 'submarines' }).expect(400);
    expect(res.body.error).toBe('unknown_category');
  });

  it('accepts a sell-by date today or later and returns it as a calendar day', async () => {
    const soon = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const res = await createListing(seller.accessToken, { sellBy: soon }).expect(201);
    expect(res.body.listing.sellBy).toBe(soon);
  });

  describe('cash opt-in', () => {
    it('refuses cash without the disclaimer', async () => {
      const res = await createListing(seller.accessToken, { cashEnabled: true }).expect(400);
      expect(res.body.issues).toContain('cash_disclaimer_required');
    });

    it('enables cash and records when the disclaimer was accepted', async () => {
      const res = await createListing(seller.accessToken, {
        cashEnabled: true,
        acceptCashDisclaimer: true,
      }).expect(201);
      expect(res.body.listing.cashEnabled).toBe(true);
      const row = await db.listing.findUniqueOrThrow({ where: { id: res.body.listing.id } });
      expect(row.cashDisclaimerAcceptedAt).toBeInstanceOf(Date);
    });

    it('does not record an acceptance when cash stays off', async () => {
      const res = await createListing(seller.accessToken, {
        acceptCashDisclaimer: true,
      }).expect(201);
      const row = await db.listing.findUniqueOrThrow({ where: { id: res.body.listing.id } });
      expect(row.cashEnabled).toBe(false);
      expect(row.cashDisclaimerAcceptedAt).toBeNull();
    });
  });
});

describe('editing a listing', () => {
  let id: string;
  beforeEach(async () => {
    id = (await createListing(seller.accessToken).expect(201)).body.listing.id;
  });

  it('lets the owner edit', async () => {
    const res = await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .send({ pricePaise: 400000, title: 'Mountain cycle, price drop' })
      .expect(200);
    expect(res.body.listing.pricePaise).toBe(400000);
    expect(res.body.listing.title).toBe('Mountain cycle, price drop');
  });

  // The body is valid in these tests on purpose: the API parses it before it
  // loads the listing, so an invalid body would mask the rule under test.
  it('refuses an edit by anyone else', async () => {
    const res = await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(other.accessToken))
      .send({ pricePaise: 100000 })
      .expect(403);
    expect(res.body.error).toBe('not_listing_owner');
    const row = await db.listing.findUniqueOrThrow({ where: { id } });
    expect(row.pricePaise).toBe(450000);
  });

  it.each(['RESERVED', 'SOLD', 'REMOVED'] as const)('refuses an edit while %s', async (status) => {
    await db.listing.update({ where: { id }, data: { status } });
    const res = await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .send({ pricePaise: 100000 })
      .expect(409);
    expect(res.body).toMatchObject({ error: 'listing_not_editable', status });
  });

  it('404s for a listing that does not exist', async () => {
    const res = await request(ctx.app)
      .patch('/listings/00000000-0000-4000-8000-000000000000')
      .set(auth(seller.accessToken))
      .send({ pricePaise: 100000 })
      .expect(404);
    expect(res.body.error).toBe('listing_not_found');
  });

  it('rejects a malformed id before touching the database', async () => {
    await request(ctx.app)
      .patch('/listings/not-a-uuid')
      .set(auth(seller.accessToken))
      .send({ pricePaise: 100000 })
      .expect(400);
  });

  it('rejects an empty edit', async () => {
    await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .send({})
      .expect(400);
  });

  it('clears the sell-by date when sent null', async () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .send({ sellBy: soon })
      .expect(200);
    const res = await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .send({ sellBy: null })
      .expect(200);
    expect(res.body.listing.sellBy).toBeNull();
  });

  it('requires the disclaimer again when switching cash on', async () => {
    const refused = await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .send({ cashEnabled: true })
      .expect(400);
    expect(refused.body.issues).toContain('cash_disclaimer_required');

    const accepted = await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .send({ cashEnabled: true, acceptCashDisclaimer: true })
      .expect(200);
    expect(accepted.body.listing.cashEnabled).toBe(true);
  });

  it('keeps the acceptance timestamp when cash is switched back off', async () => {
    await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .send({ cashEnabled: true, acceptCashDisclaimer: true })
      .expect(200);
    const accepted = (await db.listing.findUniqueOrThrow({ where: { id } }))
      .cashDisclaimerAcceptedAt;

    await request(ctx.app)
      .patch(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .send({ cashEnabled: false })
      .expect(200);

    const row = await db.listing.findUniqueOrThrow({ where: { id } });
    expect(row.cashEnabled).toBe(false);
    expect(row.cashDisclaimerAcceptedAt).toEqual(accepted);
  });
});

describe('withdrawing a listing', () => {
  let id: string;
  beforeEach(async () => {
    id = (await createListing(seller.accessToken).expect(201)).body.listing.id;
  });

  it('marks the owner’s listing REMOVED rather than deleting it', async () => {
    await request(ctx.app).delete(`/listings/${id}`).set(auth(seller.accessToken)).expect(204);
    const row = await db.listing.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('REMOVED');
  });

  it('refuses a withdrawal by anyone else', async () => {
    const res = await request(ctx.app)
      .delete(`/listings/${id}`)
      .set(auth(other.accessToken))
      .expect(403);
    expect(res.body.error).toBe('not_listing_owner');
  });

  it('refuses while an order holds the listing', async () => {
    await db.order.create({
      data: {
        listingId: id,
        buyerId: other.userId,
        sellerId: seller.userId,
        status: 'pending_payment',
        paymentMode: 'ESCROW',
        amountPaise: 450000,
      },
    });
    const res = await request(ctx.app)
      .delete(`/listings/${id}`)
      .set(auth(seller.accessToken))
      .expect(409);
    expect(res.body.error).toBe('listing_has_active_order');
    expect((await db.listing.findUniqueOrThrow({ where: { id } })).status).toBe('ACTIVE');
  });

  it('allows a withdrawal once the order is terminal', async () => {
    await db.order.create({
      data: {
        listingId: id,
        buyerId: other.userId,
        sellerId: seller.userId,
        status: 'cancelled',
        paymentMode: 'ESCROW',
        amountPaise: 450000,
      },
    });
    await request(ctx.app).delete(`/listings/${id}`).set(auth(seller.accessToken)).expect(204);
  });
});

describe('my listings', () => {
  it('returns only the seller’s own, every status, newest first', async () => {
    const mine = (await createListing(seller.accessToken, { title: 'Mine one' })).body.listing.id;
    const removed = (await createListing(seller.accessToken, { title: 'Mine two' })).body.listing
      .id;
    await db.listing.update({ where: { id: removed }, data: { status: 'REMOVED' } });
    await createListing(other.accessToken, { title: 'Not mine' });

    const res = await request(ctx.app)
      .get('/listings/mine')
      .set(auth(seller.accessToken))
      .expect(200);
    const ids = res.body.items.map((l: { id: string }) => l.id);
    expect(ids).toHaveLength(2);
    expect(ids).toEqual([removed, mine]);
  });

  it('is not shadowed by the :id route', async () => {
    await request(ctx.app).get('/listings/mine').set(auth(seller.accessToken)).expect(200);
  });
});

describe('images', () => {
  let id: string;
  beforeEach(async () => {
    id = (await createListing(seller.accessToken).expect(201)).body.listing.id;
  });

  const attach = (token: string, listingId: string, count: number, bytes = PNG_BYTES) => {
    let req = request(ctx.app).post(`/listings/${listingId}/images`).set(auth(token));
    for (let i = 0; i < count; i++) req = req.attach('images', bytes, `photo${i}.png`);
    return req;
  };

  it('stores an upload and returns its URL', async () => {
    const res = await attach(seller.accessToken, id, 1).expect(201);
    expect(res.body.images).toHaveLength(1);
    expect(res.body.images[0].position).toBe(0);
    expect(res.body.images[0].url).toMatch(/^\/uploads\/listings\//);
    expect(ctx.storage.objects.size).toBe(1);
  });

  it('fills slots 0-4 and refuses a sixth image', async () => {
    await attach(seller.accessToken, id, 5).expect(201);
    const res = await attach(seller.accessToken, id, 1).expect(409);
    expect(res.body).toMatchObject({ error: 'too_many_images', max: 5, remaining: 0 });
    expect(await db.listingImage.count({ where: { listingId: id } })).toBe(5);
  });

  it('refuses a batch that would overflow, storing none of it', async () => {
    await attach(seller.accessToken, id, 4).expect(201);
    const before = ctx.storage.objects.size;
    await attach(seller.accessToken, id, 2).expect(409);
    expect(await db.listingImage.count({ where: { listingId: id } })).toBe(4);
    expect(ctx.storage.objects.size).toBe(before);
  });

  it('reuses the freed slot after an image is deleted', async () => {
    const created = (await attach(seller.accessToken, id, 5).expect(201)).body.images;
    const cover = created.find((i: { position: number }) => i.position === 0);

    await request(ctx.app)
      .delete(`/listings/${id}/images/${cover.id}`)
      .set(auth(seller.accessToken))
      .expect(204);

    const res = await attach(seller.accessToken, id, 1).expect(201);
    expect(res.body.images[0].position).toBe(0);
  });

  it('rejects a file that is not a real image, whatever it claims', async () => {
    const res = await request(ctx.app)
      .post(`/listings/${id}/images`)
      .set(auth(seller.accessToken))
      .attach('images', NOT_AN_IMAGE, { filename: 'sneaky.png', contentType: 'image/png' })
      .expect(400);
    expect(res.body.error).toBe('unsupported_image_type');
    expect(ctx.storage.objects.size).toBe(0);
  });

  it('rejects a file over the size limit', async () => {
    const small = createTestApp(db, { UPLOAD_MAX_BYTES: '100' });
    const listingId = (
      await request(small.app).post('/listings').set(auth(seller.accessToken)).send(validListing)
    ).body.listing.id;
    const res = await request(small.app)
      .post(`/listings/${listingId}/images`)
      .set(auth(seller.accessToken))
      .attach('images', Buffer.concat([PNG_BYTES, Buffer.alloc(200)]), 'big.png')
      .expect(413);
    expect(res.body.error).toBe('image_too_large');
  });

  it('rejects an upload with no file', async () => {
    const res = await request(ctx.app)
      .post(`/listings/${id}/images`)
      .set(auth(seller.accessToken))
      .expect(400);
    expect(res.body.error).toBe('no_images_uploaded');
  });

  it('refuses an upload to someone else’s listing', async () => {
    const res = await attach(other.accessToken, id, 1).expect(403);
    expect(res.body.error).toBe('not_listing_owner');
    expect(ctx.storage.objects.size).toBe(0);
  });

  it('refuses an upload once the listing is no longer ACTIVE', async () => {
    await db.listing.update({ where: { id }, data: { status: 'SOLD' } });
    const res = await attach(seller.accessToken, id, 1).expect(409);
    expect(res.body.error).toBe('listing_not_editable');
  });

  it('deletes an image from storage as well as the database', async () => {
    const image = (await attach(seller.accessToken, id, 1).expect(201)).body.images[0];
    await request(ctx.app)
      .delete(`/listings/${id}/images/${image.id}`)
      .set(auth(seller.accessToken))
      .expect(204);
    expect(await db.listingImage.count({ where: { listingId: id } })).toBe(0);
    expect(ctx.storage.objects.size).toBe(0);
  });

  it('refuses an image deletion by anyone else', async () => {
    const image = (await attach(seller.accessToken, id, 1).expect(201)).body.images[0];
    await request(ctx.app)
      .delete(`/listings/${id}/images/${image.id}`)
      .set(auth(other.accessToken))
      .expect(403);
    expect(await db.listingImage.count({ where: { listingId: id } })).toBe(1);
  });

  it('404s when the image belongs to another listing', async () => {
    const image = (await attach(seller.accessToken, id, 1).expect(201)).body.images[0];
    const otherListing = (await createListing(seller.accessToken, { title: 'Second item' })).body
      .listing.id;
    const res = await request(ctx.app)
      .delete(`/listings/${otherListing}/images/${image.id}`)
      .set(auth(seller.accessToken))
      .expect(404);
    expect(res.body.error).toBe('image_not_found');
  });

  it('shows the lowest-numbered image as the search cover', async () => {
    await attach(seller.accessToken, id, 2).expect(201);
    const res = await request(ctx.app).get('/listings').set(auth(other.accessToken)).expect(200);
    const row = res.body.items.find((l: { id: string }) => l.id === id);
    expect(row.imageCount).toBe(2);
    expect(row.coverImageUrl).toMatch(/^\/uploads\/listings\//);
  });
});

describe('wishlist', () => {
  let id: string;
  beforeEach(async () => {
    id = (await createListing(seller.accessToken).expect(201)).body.listing.id;
  });

  it('saves, lists and removes', async () => {
    await request(ctx.app).put(`/wishlist/${id}`).set(auth(other.accessToken)).expect(204);
    const saved = await request(ctx.app).get('/wishlist').set(auth(other.accessToken)).expect(200);
    expect(saved.body.items).toHaveLength(1);
    expect(saved.body.items[0].listing.id).toBe(id);

    await request(ctx.app).delete(`/wishlist/${id}`).set(auth(other.accessToken)).expect(204);
    const empty = await request(ctx.app).get('/wishlist').set(auth(other.accessToken)).expect(200);
    expect(empty.body.items).toEqual([]);
  });

  it('is idempotent: saving twice keeps one row', async () => {
    await request(ctx.app).put(`/wishlist/${id}`).set(auth(other.accessToken)).expect(204);
    await request(ctx.app).put(`/wishlist/${id}`).set(auth(other.accessToken)).expect(204);
    expect(await db.wishlistItem.count({ where: { userId: other.userId } })).toBe(1);
  });

  it('removing something that was never saved still succeeds', async () => {
    await request(ctx.app).delete(`/wishlist/${id}`).set(auth(other.accessToken)).expect(204);
  });

  it('refuses to save your own listing', async () => {
    const res = await request(ctx.app)
      .put(`/wishlist/${id}`)
      .set(auth(seller.accessToken))
      .expect(400);
    expect(res.body.error).toBe('cannot_wishlist_own_listing');
  });

  it('404s for a listing that does not exist', async () => {
    const res = await request(ctx.app)
      .put('/wishlist/00000000-0000-4000-8000-000000000000')
      .set(auth(other.accessToken))
      .expect(404);
    expect(res.body.error).toBe('listing_not_found');
  });

  it('keeps each user’s wishlist to themselves', async () => {
    await request(ctx.app).put(`/wishlist/${id}`).set(auth(other.accessToken)).expect(204);
    const mine = await request(ctx.app).get('/wishlist').set(auth(seller.accessToken)).expect(200);
    expect(mine.body.items).toEqual([]);
  });
});
