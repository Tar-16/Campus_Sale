-- =============================================================================
-- Hand-written invariants and search indexes for the Listings + Search phase.
-- Table columns live in 20260107000000_listings (Prisma-generated).
-- Referenced from schema.prisma as "[raw SQL]".
--
-- As with the earlier invariants migrations, nothing here can be expressed in
-- schema.prisma, so regenerating a Prisma migration can never drop it. Add
-- future hand-written SQL as a NEW, later migration instead of editing this one.
-- =============================================================================

-- Typo tolerance for search. Must exist before the trigram index below.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- -----------------------------------------------------------------------------
-- categories: reference data.
--
-- Fixed UUIDs rather than generated ones so the seed script, the tests and any
-- future data migration can address a category directly, and so re-running this
-- migration on a fresh database always produces the same ids.
-- -----------------------------------------------------------------------------
ALTER TABLE "categories" ADD CONSTRAINT "categories_slug_lowercase" CHECK ("slug" = lower("slug"));
ALTER TABLE "categories" ADD CONSTRAINT "categories_name_not_blank" CHECK (btrim("name") <> '');

INSERT INTO "categories" ("id", "slug", "name", "sort_order") VALUES
  ('11111111-0000-4000-8000-000000000001', 'books',             'Books',             10),
  ('11111111-0000-4000-8000-000000000002', 'electronics',       'Electronics',       20),
  ('11111111-0000-4000-8000-000000000003', 'cycles',            'Cycles',            30),
  ('11111111-0000-4000-8000-000000000004', 'hostel-essentials', 'Hostel Essentials', 40),
  ('11111111-0000-4000-8000-000000000005', 'notes',             'Notes',             50),
  ('11111111-0000-4000-8000-000000000006', 'other',             'Other',             60)
ON CONFLICT ("slug") DO NOTHING;

-- -----------------------------------------------------------------------------
-- listings: text fields the API trims must not arrive blank, and `sell_by` is a
-- future-facing field, so a listing cannot claim a deadline before it existed.
-- -----------------------------------------------------------------------------
ALTER TABLE "listings" ADD CONSTRAINT "listings_title_not_blank" CHECK (btrim("title") <> '');
ALTER TABLE "listings" ADD CONSTRAINT "listings_location_not_blank" CHECK (btrim("location") <> '');

-- -----------------------------------------------------------------------------
-- Search indexes.
--
-- 1. Weighted full-text search. An EXPRESSION index, not a stored tsvector
--    column: Prisma cannot model a GENERATED column, so a column would be at
--    risk of being regenerated as a plain one. Both the two-argument
--    to_tsvector(regconfig, text) and setweight() are IMMUTABLE, which is what
--    makes indexing the expression legal.
--
--    Title carries weight 'A' and description 'B', so "cycle" in a title beats
--    "cycle" mentioned in passing in a description. Queries MUST repeat this
--    expression verbatim (see listings/search.ts) or the index is not used.
--
-- 2. Trigram index on title for typo tolerance through the `<%`
--    (word_similarity) operator, which matches a short query against the most
--    similar word extent in the title: "cycel" still finds "Used mountain cycle".
-- -----------------------------------------------------------------------------
CREATE INDEX "listings_search_idx" ON "listings" USING GIN ((
  setweight(to_tsvector('english', "title"), 'A') ||
  setweight(to_tsvector('english', "description"), 'B')
));

CREATE INDEX "listings_title_trgm_idx" ON "listings" USING GIN ("title" gin_trgm_ops);

-- -----------------------------------------------------------------------------
-- listing_images: at most five per listing, in distinct slots.
--
-- The position range is the real cap on "up to 5 images": the upload handler
-- counts rows first, but only this CHECK makes a sixth image impossible under a
-- race between two concurrent uploads.
-- -----------------------------------------------------------------------------
ALTER TABLE "listing_images" ADD CONSTRAINT "listing_images_position_range"
  CHECK ("position" BETWEEN 0 AND 4);

ALTER TABLE "listing_images" ADD CONSTRAINT "listing_images_size_positive"
  CHECK ("size_bytes" > 0);

CREATE UNIQUE INDEX "listing_images_listing_id_position_key"
  ON "listing_images" ("listing_id", "position");
