import { resolve } from 'node:path';
import { loadConfig } from '../config.js';
import { createDb, type Db } from '../db.js';
import { WithDemoPhotos } from '../storage/demoPhotos.js';
import { LocalDiskStorage } from '../storage/localDisk.js';
import type { StorageProvider } from '../storage/provider.js';
import { SEED_USERS, insertCatalogue } from './catalogue.js';
import { demoPhotosFromEnv } from './demoPhotos.js';

/**
 * Fills an empty database with a campus that looks lived-in:
 *
 *   npm run db:seed -w @campus-sale/api
 *
 * Re-runnable: it removes the seed users and everything of theirs first, so the
 * result is the same whether it runs once or five times. Real accounts created
 * by logging in are left alone, since they are not in SEED_USERS.
 *
 * It does not create sessions or OTP codes: sign in as any of these emails
 * through the normal email-OTP flow and read the code from Mailpit.
 */

async function main() {
  const config = loadConfig();
  const photos = demoPhotosFromEnv();
  const db = createDb(config.databaseUrl);
  const storage = new WithDemoPhotos(
    new LocalDiskStorage(
      resolve(process.cwd(), config.uploads.dir),
      `${config.apiPublicUrl}/uploads`,
    ),
    config.webOrigin,
  );

  const domain = config.allowedEmailDomains[0]!;
  const emails = SEED_USERS.map((u) => `${u.handle}@${domain}`);

  try {
    await reset(db, storage, emails);
    const { listings, saved } = await insertCatalogue(db, storage, domain, photos);
    const withImages = await db.listingImage.count();
    console.log(
      `Seeded ${SEED_USERS.length} users, ${listings.size} listings, ${withImages} images, ${saved} saved items.`,
    );
    console.log(`Sign in as any of: ${emails.join(', ')}`);
    console.log(
      'Request a code from the login page and read it in Mailpit (http://localhost:8026).',
    );
  } finally {
    await db.$disconnect();
  }
}

/**
 * Removes everything belonging to the seed users, stored images included.
 *
 * Orders are checked first because they reference listings, and if a seed user
 * somehow has an order the script should say so rather than fail on a foreign
 * key halfway through. Storage objects are deleted alongside their rows, or
 * every re-run would leave another set of orphaned files behind.
 */
async function reset(db: Db, storage: StorageProvider, emails: string[]) {
  const users = await db.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
  if (users.length === 0) return;
  const ids = users.map((u) => u.id);

  const orders = await db.order.count({
    where: { OR: [{ buyerId: { in: ids } }, { sellerId: { in: ids } }] },
  });
  if (orders > 0) {
    throw new Error(
      `Seed users have ${orders} order(s). Refusing to delete them: orders carry ledger entries that cannot be removed. For a fresh local database use "npm run demo:reset" instead.`,
    );
  }

  const images = await db.listingImage.findMany({
    where: { listing: { sellerId: { in: ids } } },
    select: { storageKey: true },
  });
  for (const image of images) await storage.delete(image.storageKey);

  await db.wishlistItem.deleteMany({ where: { userId: { in: ids } } });
  await db.listingImage.deleteMany({ where: { listing: { sellerId: { in: ids } } } });
  await db.wishlistItem.deleteMany({ where: { listing: { sellerId: { in: ids } } } });
  await db.listing.deleteMany({ where: { sellerId: { in: ids } } });
  await db.refreshToken.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
