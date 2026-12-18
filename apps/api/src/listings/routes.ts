import { type RequestHandler, Router } from 'express';
import multer from 'multer';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { requireAuth } from '../auth/middleware.js';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/httpError.js';
import type { StorageProvider } from '../storage/provider.js';
import { ACTIVE_ORDER_STATUSES } from '../orders/stateMachine.js';
import { sellerRating, sellerRatings } from '../reviews/ratings.js';
import { MAX_IMAGES_PER_LISTING, detectImageType } from './images.js';
import { toPublicListing, toPublicSummary } from './serialize.js';
import { searchListings } from './search.js';
import { createListingBody, searchQuery, updateListingBody, uuidParam } from './validation.js';

const listingInclude = {
  seller: { select: { id: true, name: true } },
  category: { select: { slug: true, name: true } },
  images: { select: { id: true, storageKey: true, position: true } },
} as const;

export function listingsRouter(deps: { config: Config; db: Db; storage: StorageProvider }): Router {
  const { config, db, storage } = deps;
  const router = Router();

  // Images are held in memory, then handed to the StorageProvider: multer must
  // not write to disk itself, or the provider abstraction is bypassed and a
  // cloud build would still be writing local temp files.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.uploads.maxBytes, files: MAX_IMAGES_PER_LISTING, fields: 0 },
  });

  // Every listings route needs a session: this is a campus marketplace, and
  // nothing here is meant to be readable by the open internet.
  router.use(requireAuth(config, db));

  /** The listing, or 404; `requireOwner` also rejects other people's listings. */
  async function loadOwned(listingId: string, userId: string) {
    const listing = await db.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw notFound('listing_not_found');
    // Ownership failures are 403 rather than 404: the listing is public to every
    // signed-in student anyway, so hiding its existence buys nothing.
    if (listing.sellerId !== userId) throw forbidden('not_listing_owner');
    return listing;
  }

  /**
   * Edits (including image changes) are only allowed on an ACTIVE listing.
   *
   * Once an order exists the buyer agreed to a specific item, so changing its
   * price or photos out from under them is not an edit but a bait-and-switch;
   * SOLD and REMOVED listings are history and stay as they were.
   */
  function requireEditable(listing: { status: string }) {
    if (listing.status !== 'ACTIVE') {
      throw conflict('listing_not_editable', { status: listing.status });
    }
  }

  async function categoryIdForSlug(slug: string): Promise<string> {
    const category = await db.category.findUnique({ where: { slug }, select: { id: true } });
    if (!category) throw badRequest('unknown_category', { categorySlug: slug });
    return category.id;
  }

  // --- Reference data --------------------------------------------------------

  router.get('/categories', async (_req, res) => {
    const categories = await db.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { slug: true, name: true },
    });
    res.json({ categories });
  });

  // --- Search and browse -----------------------------------------------------

  router.get('/listings', async (req, res) => {
    const query = searchQuery.parse(req.query);
    const page = await searchListings(db, config, {
      q: query.q,
      categorySlug: query.category,
      minPricePaise: query.minPrice,
      maxPricePaise: query.maxPrice,
      conditions: query.condition,
      cashOnly: query.cashOnly,
      sort: query.sort,
      cursor: query.cursor,
      limit: query.limit,
    });
    const ratings = await sellerRatings(
      db,
      page.items.map((row) => row.sellerId),
    );
    res.json({
      items: page.items.map((row) => toPublicSummary(row, storage, ratings.get(row.sellerId))),
      nextCursor: page.nextCursor,
    });
  });

  /** The signed-in seller's own listings, every status, newest first. */
  router.get('/listings/mine', async (req, res) => {
    const listings = await db.listing.findMany({
      where: { sellerId: req.auth!.userId },
      include: listingInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const rating = await sellerRating(db, req.auth!.userId);
    res.json({
      items: listings.map((l) => toPublicListing({ ...l, sellerRating: rating }, storage)),
    });
  });

  router.get('/listings/:id', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const listing = await db.listing.findUnique({
      where: { id },
      include: { ...listingInclude, seller: { select: { id: true, name: true, bannedAt: true } } },
    });
    if (!listing) throw notFound('listing_not_found');
    // Hidden by a moderator, or the seller is banned: gone for everyone except
    // the seller (who sees it marked hidden) and admins. Order pages do not
    // depend on this route, so existing orders keep working.
    const privileged = listing.sellerId === req.auth!.userId || req.auth!.role === 'ADMIN';
    if ((listing.hiddenAt || listing.seller.bannedAt) && !privileged) {
      throw notFound('listing_not_found');
    }
    const rating = await sellerRating(db, listing.sellerId);
    res.json({ listing: toPublicListing({ ...listing, sellerRating: rating }, storage) });
  });

  // --- Create, edit, remove --------------------------------------------------

  router.post('/listings', async (req, res) => {
    const body = createListingBody.parse(req.body);
    const listing = await db.listing.create({
      data: {
        sellerId: req.auth!.userId,
        categoryId: await categoryIdForSlug(body.categorySlug),
        title: body.title,
        description: body.description,
        pricePaise: body.pricePaise,
        condition: body.condition,
        location: body.location,
        sellBy: body.sellBy ?? null,
        cashEnabled: body.cashEnabled ?? false,
        cashDisclaimerAcceptedAt: body.cashEnabled ? new Date() : null,
      },
      include: listingInclude,
    });
    res.status(201).json({ listing: toPublicListing(listing, storage) });
  });

  router.patch('/listings/:id', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const body = updateListingBody.parse(req.body);
    const existing = await loadOwned(id, req.auth!.userId);
    requireEditable(existing);

    // Switching cash on records a fresh acceptance; switching it off keeps the
    // old timestamp, because it is a record of what the seller agreed to and
    // when, not a flag.
    const turningCashOn = body.cashEnabled === true && !existing.cashEnabled;

    const listing = await db.listing.update({
      where: { id },
      data: {
        ...(body.title !== undefined && { title: body.title }),
        ...(body.description !== undefined && { description: body.description }),
        ...(body.pricePaise !== undefined && { pricePaise: body.pricePaise }),
        ...(body.condition !== undefined && { condition: body.condition }),
        ...(body.location !== undefined && { location: body.location }),
        ...(body.sellBy !== undefined && { sellBy: body.sellBy }),
        ...(body.categorySlug !== undefined && {
          categoryId: await categoryIdForSlug(body.categorySlug),
        }),
        ...(body.cashEnabled !== undefined && { cashEnabled: body.cashEnabled }),
        ...(turningCashOn && { cashDisclaimerAcceptedAt: new Date() }),
      },
      include: listingInclude,
    });
    res.json({ listing: toPublicListing(listing, storage) });
  });

  /**
   * Withdraws a listing.
   *
   * REMOVED, not deleted: orders, reviews and the ledger point at listings, and
   * a marketplace that forgets what was sold cannot settle a dispute. Refused
   * while an order holds the listing, so a seller cannot walk away mid-deal.
   */
  router.delete('/listings/:id', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    await loadOwned(id, req.auth!.userId);

    const activeOrders = await db.order.count({
      where: { listingId: id, status: { in: [...ACTIVE_ORDER_STATUSES] } },
    });
    if (activeOrders > 0) throw conflict('listing_has_active_order');

    // Conditional: an order created after the count above has already flipped the
    // listing to RESERVED in its own transaction, and must win.
    const removed = await db.listing.updateMany({
      where: { id, status: { not: 'RESERVED' } },
      data: { status: 'REMOVED' },
    });
    if (removed.count === 0) throw conflict('listing_has_active_order');
    res.status(204).end();
  });

  // --- Images ----------------------------------------------------------------

  // Runs before multer, so a stranger cannot make the API buffer 25 MB of images
  // just to be told the listing is not theirs.
  const canAddImages: RequestHandler = async (req, _res, next) => {
    const id = uuidParam.parse(req.params.id);
    requireEditable(await loadOwned(id, req.auth!.userId));
    next();
  };

  router.post(
    '/listings/:id/images',
    canAddImages,
    upload.array('images', MAX_IMAGES_PER_LISTING),
    async (req, res) => {
      const id = uuidParam.parse(req.params.id);
      const files = (req.files ?? []) as Express.Multer.File[];
      if (files.length === 0) throw badRequest('no_images_uploaded');

      // Checked again: an order may have reserved it while the upload ran.
      requireEditable(await loadOwned(id, req.auth!.userId));

      // Validated before anything is written, so a rejected batch leaves no
      // orphaned objects in storage.
      const detected = files.map((f) => ({ file: f, type: detectImageType(f.buffer, f.mimetype) }));

      const created = await db.$transaction(async (tx) => {
        // Locks the listing row for the rest of the transaction, so two uploads
        // racing for the last slots cannot both read the same free positions. The
        // position CHECK and unique index are the backstop if this ever regresses.
        await tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${id}::uuid FOR UPDATE`;

        const taken = (
          await tx.listingImage.findMany({ where: { listingId: id }, select: { position: true } })
        ).map((i) => i.position);

        // Lowest free slots, not max+1: deleting the cover frees position 0, and
        // reusing it keeps positions inside the 0-4 the CHECK allows.
        const free = [...Array(MAX_IMAGES_PER_LISTING).keys()].filter((p) => !taken.includes(p));
        if (detected.length > free.length) {
          throw conflict('too_many_images', {
            max: MAX_IMAGES_PER_LISTING,
            current: taken.length,
            remaining: free.length,
          });
        }

        const rows = [];
        for (const [index, { file, type }] of detected.entries()) {
          const stored = await storage.put({
            prefix: `listings/${id}`,
            extension: type.extension,
            contentType: type.mime,
            body: file.buffer,
          });
          rows.push(
            await tx.listingImage.create({
              data: {
                listingId: id,
                storageKey: stored.key,
                mimeType: stored.contentType,
                sizeBytes: stored.sizeBytes,
                position: free[index]!,
              },
              select: { id: true, storageKey: true, position: true },
            }),
          );
        }
        return rows;
      });

      res.status(201).json({
        images: created.map((i) => ({
          id: i.id,
          url: storage.publicUrl(i.storageKey),
          position: i.position,
        })),
      });
    },
  );

  router.delete('/listings/:id/images/:imageId', async (req, res) => {
    const id = uuidParam.parse(req.params.id);
    const imageId = uuidParam.parse(req.params.imageId);
    const existing = await loadOwned(id, req.auth!.userId);
    requireEditable(existing);

    const image = await db.listingImage.findUnique({ where: { id: imageId } });
    if (!image || image.listingId !== id) throw notFound('image_not_found');

    // Row first: an object left in storage is wasted bytes, while a row pointing
    // at a deleted object is a broken image on the page.
    await db.listingImage.delete({ where: { id: imageId } });
    await storage.delete(image.storageKey);
    res.status(204).end();
  });

  // --- Wishlist --------------------------------------------------------------

  router.get('/wishlist', async (req, res) => {
    const items = await db.wishlistItem.findMany({
      // Moderated listings drop out of everyone's saved list too.
      where: {
        userId: req.auth!.userId,
        listing: { hiddenAt: null, seller: { bannedAt: null } },
      },
      orderBy: [{ createdAt: 'desc' }],
      include: { listing: { include: listingInclude } },
    });
    const ratings = await sellerRatings(
      db,
      items.map((w) => w.listing.sellerId),
    );
    res.json({
      items: items.map((w) => ({
        savedAt: w.createdAt.toISOString(),
        listing: toPublicListing(
          { ...w.listing, sellerRating: ratings.get(w.listing.sellerId) },
          storage,
        ),
      })),
    });
  });

  router.put('/wishlist/:listingId', async (req, res) => {
    const listingId = uuidParam.parse(req.params.listingId);
    const listing = await db.listing.findUnique({ where: { id: listingId } });
    if (!listing || listing.hiddenAt) throw notFound('listing_not_found');
    if (listing.sellerId === req.auth!.userId) throw badRequest('cannot_wishlist_own_listing');

    // PUT and an upsert, so saving twice is the same as saving once: the
    // frontend's heart button does not have to know the current state.
    await db.wishlistItem.upsert({
      where: { userId_listingId: { userId: req.auth!.userId, listingId } },
      create: { userId: req.auth!.userId, listingId },
      update: {},
    });
    res.status(204).end();
  });

  router.delete('/wishlist/:listingId', async (req, res) => {
    const listingId = uuidParam.parse(req.params.listingId);
    await db.wishlistItem.deleteMany({ where: { userId: req.auth!.userId, listingId } });
    // 204 whether or not a row was there: removing something already absent is
    // the state the caller asked for.
    res.status(204).end();
  });

  return router;
}

/** Turns multer's own failures into the API's error shape. */
export function uploadErrorToHttpError(err: unknown): HttpError | null {
  if (!(err instanceof multer.MulterError)) return null;
  switch (err.code) {
    case 'LIMIT_FILE_SIZE':
      return new HttpError('image_too_large', 413);
    case 'LIMIT_FILE_COUNT':
    case 'LIMIT_UNEXPECTED_FILE':
      return new HttpError('too_many_images', 400, { max: MAX_IMAGES_PER_LISTING });
    default:
      return new HttpError('invalid_upload', 400);
  }
}
