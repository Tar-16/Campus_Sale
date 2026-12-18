import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createTestDb } from '../test/helpers.js';
import { LISTINGS, insertCatalogue } from './catalogue.js';
import { DEMO_PHOTO_DIR, demoPhotosFromEnv, readDemoPhoto } from './demoPhotos.js';

const withPhoto = LISTINGS.filter((l) => l.photo);

describe('DEMO_PHOTOS', () => {
  it('defaults to the real photos and accepts both modes', () => {
    expect(demoPhotosFromEnv({})).toBe('real');
    expect(demoPhotosFromEnv({ DEMO_PHOTOS: '' })).toBe('real');
    expect(demoPhotosFromEnv({ DEMO_PHOTOS: 'real' })).toBe('real');
    expect(demoPhotosFromEnv({ DEMO_PHOTOS: 'generated' })).toBe('generated');
  });

  it('rejects anything else', () => {
    expect(() => demoPhotosFromEnv({ DEMO_PHOTOS: 'fake' })).toThrow(/real or generated/);
  });
});

describe('the bundled photos', () => {
  it('are each used by exactly one listing', () => {
    const files = readdirSync(DEMO_PHOTO_DIR).filter((f) => !f.startsWith('.'));
    expect(withPhoto.map((l) => l.photo).sort()).toEqual(files.sort());
  });

  it('are JPEGs at most 1200px wide', () => {
    for (const { photo } of withPhoto) {
      const width = jpegWidth(readDemoPhoto(photo!));
      expect(width, photo).toBeGreaterThan(0);
      expect(width, photo).toBeLessThanOrEqual(1200);
    }
  });

  it('are all credited, next to the right listing', () => {
    const credits = readFileSync(new URL('../../../../docs/CREDITS.md', import.meta.url), 'utf8');
    for (const { photo, title } of withPhoto)
      expect(credits).toContain(`| \`${photo}\` | ${title} |`);
  });
});

describe('insertCatalogue', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let close: () => Promise<void>;
  beforeEach(async () => {
    ({ db, close } = await createTestDb());
  }, 60_000);
  afterEach(() => close());

  async function seed(photos: 'real' | 'generated') {
    const { config, storage } = createTestApp(db);
    await insertCatalogue(db, storage, config.allowedEmailDomains[0]!, photos);
    const images = await db.listingImage.findMany();
    const bare = await db.listing.count({ where: { images: { none: {} } } });
    return { images, bare };
  }

  it('stores the photographs, and leaves a few listings without one', async () => {
    const { images, bare } = await seed('real');
    expect(images).toHaveLength(withPhoto.length);
    expect(images.every((i) => i.mimeType === 'image/jpeg')).toBe(true);
    expect(bare).toBe(LISTINGS.length - withPhoto.length);
    expect(bare).toBeGreaterThanOrEqual(3);
  });

  it('draws the coloured tiles instead when asked', async () => {
    const { images, bare } = await seed('generated');
    expect(images).toHaveLength(LISTINGS.reduce((n, l) => n + (l.images ?? 0), 0));
    expect(images.every((i) => i.mimeType === 'image/png')).toBe(true);
    expect(bare).toBe(LISTINGS.filter((l) => !l.images).length);
  });
});

/** Width from the frame header (SOF0 to SOF2), or 0 if these are not JPEG bytes. */
function jpegWidth(jpeg: Buffer): number {
  if (jpeg.readUInt16BE(0) !== 0xffd8) return 0;
  for (let at = 2; at + 9 < jpeg.length; at += 2 + jpeg.readUInt16BE(at + 2)) {
    const marker = jpeg.readUInt16BE(at);
    if (marker >= 0xffc0 && marker <= 0xffc2) return jpeg.readUInt16BE(at + 7);
  }
  return 0;
}
