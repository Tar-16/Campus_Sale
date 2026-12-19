import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { loadConfig } from '../../config.js';
import { createDb, type Db } from '../../db.js';
import { WithDemoPhotos } from '../../storage/demoPhotos.js';
import { LocalDiskStorage } from '../../storage/localDisk.js';
import type { StorageProvider } from '../../storage/provider.js';
import { demoPhotosFromEnv } from '../demoPhotos.js';
import { assertResetAllowed } from './guard.js';
import { buildDemo } from './history.js';
import { pauseSweeps } from './pauseSweeps.js';

/**
 * Erases the database and fills it with a demo of every feature:
 *
 *   npm run demo:reset
 *
 * Everything in the database goes, real accounts included. It runs only when
 * DATABASE_URL points at localhost, or with ALLOW_REMOTE_RESET=true for a hosted
 * demo (see guard.ts and docs/DEPLOY.md). The API may stay running: its
 * order sweeps wait until this is done (see pauseSweeps.ts).
 * DEMO_PHOTOS=generated swaps the photographs for plain coloured tiles.
 */
async function main() {
  const target = assertResetAllowed(process.env);
  const config = loadConfig();
  const photos = demoPhotosFromEnv();
  if (target.remote && photos !== 'real') {
    // The tiles are written to this machine's disk, where the remote API cannot see them.
    throw new Error('A remote database needs DEMO_PHOTOS=real: the photos are on the web app.');
  }
  // Before anything is erased, and never released early: the process ending does it.
  const resumeSweeps = await pauseSweeps(config.databaseUrl);
  console.log(`Erasing "${target.database}" on ${target.host}:${target.port}…`);

  const storage = new WithDemoPhotos(
    new LocalDiskStorage(
      resolve(process.cwd(), config.uploads.dir),
      `${config.apiPublicUrl}/uploads`,
    ),
    config.webOrigin,
  );
  const db = createDb(config.databaseUrl);
  try {
    // A remote API's uploads are on its own disk, not this one.
    if (!target.remote) await deleteStoredImages(db, storage);
    // Not row by row: the ledger and audit log reject DELETE and TRUNCATE by design.
    await db.$executeRawUnsafe('DROP SCHEMA IF EXISTS public CASCADE');
    await db.$executeRawUnsafe('CREATE SCHEMA public');
  } finally {
    await db.$disconnect();
  }

  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: config.databaseUrl },
    // Its output only matters if it fails, and then it is part of the error.
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });

  // A new client: the old one's connections knew the dropped tables.
  const fresh = createDb(config.databaseUrl);
  try {
    const demo = await buildDemo({ db: fresh, config, storage, photos });
    const orders = Object.entries(demo.orders).map(([status, n]) => `${n} ${status}`);
    console.log(
      [
        `Ready: ${demo.listings} listings, ${demo.reviews} reviews, ${demo.messages} messages, ${demo.openReports} open reports.`,
        `Orders: ${orders.join(', ')}.`,
        '',
        target.remote
          ? `Accounts (ALLOWED_EMAIL_DOMAINS on the API must start with ${config.allowedEmailDomains[0]}):`
          : 'Sign in with one of these, and read the code in Mailpit (http://localhost:8026):',
        `  ${demo.emails.aarav}  a student who is buying and selling`,
        `  ${demo.emails.admin}  the admin, with disputes and reports waiting`,
        `  ${demo.emails.diya}, ${demo.emails.rohan}, ${demo.emails.ishita}, ${demo.emails.kabir}`,
        '',
        `Open orders have real deadlines: run this again before a demo if it is older than a day.`,
      ].join('\n'),
    );
  } finally {
    await fresh.$disconnect();
    await resumeSweeps();
  }
}

/** The files behind the rows about to go, or every reset would leave a set of orphans. */
async function deleteStoredImages(db: Db, storage: StorageProvider) {
  const [{ exists } = { exists: false }] = await db.$queryRaw<{ exists: boolean }[]>`
    SELECT to_regclass('public.listing_images') IS NOT NULL AS "exists"`;
  if (!exists) return;
  for (const image of await db.listingImage.findMany({ select: { storageKey: true } })) {
    await storage.delete(image.storageKey);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
