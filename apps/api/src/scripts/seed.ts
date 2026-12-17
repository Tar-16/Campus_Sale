import { resolve } from 'node:path';
import { loadConfig } from '../config.js';
import { createDb, type Db } from '../db.js';
import type { ListingCondition } from '../generated/prisma/enums.js';
import { LocalDiskStorage } from '../storage/localDisk.js';
import type { StorageProvider } from '../storage/provider.js';
import { placeholderPng } from './placeholderImage.js';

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

const SEED_USERS = [
  { handle: 'aarav', name: 'Aarav Sharma' },
  { handle: 'diya', name: 'Diya Nair' },
  { handle: 'rohan', name: 'Rohan Mehta' },
  { handle: 'ishita', name: 'Ishita Rao' },
  { handle: 'kabir', name: 'Kabir Singh' },
] as const;

type Handle = (typeof SEED_USERS)[number]['handle'];

interface SeedListing {
  seller: Handle;
  category: string;
  title: string;
  description: string;
  /** Rupees; converted to paise on insert, so the table below reads naturally. */
  rupees: number;
  condition: ListingCondition;
  location: string;
  cash?: boolean;
  /** Days from now; omitted means no deadline. */
  sellByInDays?: number;
  images?: number;
}

const LISTINGS: SeedListing[] = [
  // --- Cycles ----------------------------------------------------------------
  {
    seller: 'aarav',
    category: 'cycles',
    title: 'Hero Sprint Pro 26T cycle',
    description:
      'Used for two years around campus. New tyres fitted last month, gears serviced in October. Small scratch on the frame near the seat post.',
    rupees: 4200,
    condition: 'GOOD',
    location: 'Hostel 5, Room 212',
    cash: true,
    images: 2,
  },
  {
    seller: 'rohan',
    category: 'cycles',
    title: 'Btwin Riverside 120 hybrid',
    description:
      'Bought new last semester, barely ridden because I switched to walking. Comes with the original bell and a front light.',
    rupees: 9500,
    condition: 'LIKE_NEW',
    location: 'Hostel 2 parking',
    sellByInDays: 20,
    images: 1,
  },
  {
    seller: 'diya',
    category: 'cycles',
    title: 'Single speed cycle, needs a new chain',
    description:
      'Frame and wheels are fine, the chain slips under load. Cheap fix at the gate cycle shop. Selling because I am graduating.',
    rupees: 1500,
    condition: 'FAIR',
    location: 'Near the library stand',
    cash: true,
  },
  {
    seller: 'kabir',
    category: 'cycles',
    title: 'Cycle lock and helmet set',
    description:
      'Heavy-duty D-lock with two keys, plus a medium helmet. Both about a year old and perfectly usable.',
    rupees: 700,
    condition: 'GOOD',
    location: 'Hostel 7 common room',
  },

  // --- Books -----------------------------------------------------------------
  {
    seller: 'diya',
    category: 'books',
    title: 'Introduction to Algorithms (Cormen), 3rd edition',
    description:
      'The CLRS everyone borrows and nobody returns. Hardcover, spine intact, a few pencil notes in the dynamic programming chapters.',
    rupees: 900,
    condition: 'GOOD',
    location: 'CSE department reading room',
    images: 1,
  },
  {
    seller: 'aarav',
    category: 'books',
    title: 'Engineering Mathematics by B.S. Grewal',
    description:
      'Standard first-year maths text. Covers the whole syllabus. Cover corner is bent, pages are clean.',
    rupees: 450,
    condition: 'GOOD',
    location: 'Hostel 5, Room 212',
  },
  {
    seller: 'rohan',
    category: 'books',
    title: 'Operating System Concepts (the dinosaur book)',
    description:
      'Ninth edition. Used it for one semester, highlighted the scheduling chapters. No torn pages.',
    rupees: 650,
    condition: 'GOOD',
    location: 'Hostel 2, Room 104',
    cash: true,
  },
  {
    seller: 'ishita',
    category: 'books',
    title: 'Signals and Systems by Oppenheim',
    description:
      'ECE core text, second edition. Bought second-hand myself, so the first fifty pages have someone else’s annotations.',
    rupees: 500,
    condition: 'FAIR',
    location: 'ECE block, lab 3',
  },
  {
    seller: 'kabir',
    category: 'books',
    title: 'GATE CSE previous years, solved',
    description:
      'Topic-wise solved papers up to last year. Genuinely useful for practice; I cleared with these.',
    rupees: 350,
    condition: 'GOOD',
    location: 'Hostel 7, Room 318',
    images: 1,
  },
  {
    seller: 'diya',
    category: 'books',
    title: 'Norman Nise, Control Systems Engineering',
    description:
      'Barely opened. I bought it in a fit of optimism and then the course got a different textbook.',
    rupees: 800,
    condition: 'NEW',
    location: 'Hostel 9, Room 11',
    sellByInDays: 30,
  },
  {
    seller: 'ishita',
    category: 'books',
    title: 'Three Penguin classics, bundle',
    description:
      'Crime and Punishment, Midnight’s Children and The God of Small Things. Read once each, kept on a shelf since.',
    rupees: 400,
    condition: 'GOOD',
    location: 'Hostel 9 common room',
    cash: true,
  },

  // --- Electronics -----------------------------------------------------------
  {
    seller: 'rohan',
    category: 'electronics',
    title: 'Casio FX-991EX scientific calculator',
    description:
      'The exam-approved one. Works perfectly, battery replaced this year. Slide cover included.',
    rupees: 950,
    condition: 'LIKE_NEW',
    location: 'Hostel 2, Room 104',
    images: 1,
  },
  {
    seller: 'aarav',
    category: 'electronics',
    title: 'Logitech K380 wireless keyboard',
    description:
      'Bluetooth, pairs with three devices. Quiet keys, good for the library. Includes batteries.',
    rupees: 1800,
    condition: 'GOOD',
    location: 'Hostel 5 study room',
    cash: true,
  },
  {
    seller: 'kabir',
    category: 'electronics',
    title: 'Dell 24 inch monitor, 1080p',
    description:
      'IPS panel, HDMI and VGA in. No dead pixels. Selling because I am moving to a laptop-only setup.',
    rupees: 6500,
    condition: 'GOOD',
    location: 'Hostel 7, Room 318',
    sellByInDays: 14,
    images: 2,
  },
  {
    seller: 'ishita',
    category: 'electronics',
    title: 'Arduino Uno with a starter kit',
    description:
      'Board, breadboard, jumper wires, a servo, an ultrasonic sensor and assorted LEDs. Everything works; used for one mini project.',
    rupees: 1200,
    condition: 'GOOD',
    location: 'ECE block, lab 3',
    images: 1,
  },
  {
    seller: 'diya',
    category: 'electronics',
    title: 'boAt Rockerz 450 headphones',
    description:
      'Over-ear, wireless. Battery still gives about ten hours. Earcup padding is slightly worn on the left side.',
    rupees: 900,
    condition: 'FAIR',
    location: 'Hostel 9, Room 11',
  },
  {
    seller: 'rohan',
    category: 'electronics',
    title: 'Table fan, 400mm, three speeds',
    description:
      'Survived two summers in a non-AC room, which is the only recommendation that matters. Quiet on speed one.',
    rupees: 1100,
    condition: 'GOOD',
    location: 'Hostel 2 parking',
    cash: true,
  },
  {
    seller: 'aarav',
    category: 'electronics',
    title: 'USB-C 65W laptop charger',
    description:
      'Universal GaN charger, works with most laptops and phones. Bought a spare, never needed it.',
    rupees: 1600,
    condition: 'NEW',
    location: 'Hostel 5, Room 212',
  },
  {
    seller: 'kabir',
    category: 'electronics',
    title: 'External hard disk, 1TB',
    description:
      'Seagate portable drive, USB 3.0. About four years old and still healthy; formatted and ready.',
    rupees: 2200,
    condition: 'GOOD',
    location: 'Library entrance',
  },

  // --- Hostel essentials -----------------------------------------------------
  {
    seller: 'ishita',
    category: 'hostel-essentials',
    title: 'Study table lamp, warm white',
    description:
      'Philips clip-on lamp with a flexible neck. Clips onto a hostel bed frame or a desk edge.',
    rupees: 450,
    condition: 'LIKE_NEW',
    location: 'Hostel 9, Room 11',
    images: 1,
  },
  {
    seller: 'aarav',
    category: 'hostel-essentials',
    title: 'Bucket, mug and a drying rack',
    description:
      'The complete first-week hostel kit. Blue bucket, matching mug, and a foldable rack that fits a balcony railing.',
    rupees: 350,
    condition: 'GOOD',
    location: 'Hostel 5, Room 212',
    cash: true,
  },
  {
    seller: 'diya',
    category: 'hostel-essentials',
    title: 'Mattress, single bed size',
    description:
      'Four inch foam mattress, used for two years with a cover on it throughout. No sagging in the middle.',
    rupees: 1400,
    condition: 'GOOD',
    location: 'Hostel 9, ground floor',
    sellByInDays: 10,
    cash: true,
  },
  {
    seller: 'rohan',
    category: 'hostel-essentials',
    title: 'Electric kettle, 1.5 litre',
    description:
      'Auto cut-off, stainless interior. Made a lot of instant noodles and is none the worse for it.',
    rupees: 600,
    condition: 'GOOD',
    location: 'Hostel 2 pantry',
  },
  {
    seller: 'kabir',
    category: 'hostel-essentials',
    title: 'Foldable clothes rack',
    description:
      'Stands on its own, folds flat against a wall. Holds a full week of laundry without complaining.',
    rupees: 500,
    condition: 'LIKE_NEW',
    location: 'Hostel 7, Room 318',
  },
  {
    seller: 'ishita',
    category: 'hostel-essentials',
    title: 'Desk organiser and a pinboard',
    description:
      'Wooden desk organiser with three compartments, plus a cork pinboard with pins. Both in good shape.',
    rupees: 300,
    condition: 'GOOD',
    location: 'Hostel 9 common room',
  },
  {
    seller: 'diya',
    category: 'hostel-essentials',
    title: 'Winter quilt, lightly used',
    description:
      'Warm enough for a north-campus January. Washed and dried before storing; no smell, no stains.',
    rupees: 800,
    condition: 'LIKE_NEW',
    location: 'Hostel 9, Room 11',
    images: 1,
  },

  // --- Notes -----------------------------------------------------------------
  {
    seller: 'kabir',
    category: 'notes',
    title: 'Handwritten DSA notes, full semester',
    description:
      'Two notebooks covering trees, graphs and dynamic programming, with the worked examples from tutorials. Legible, I promise.',
    rupees: 250,
    condition: 'GOOD',
    location: 'CSE department reading room',
    images: 1,
  },
  {
    seller: 'rohan',
    category: 'notes',
    title: 'Thermodynamics notes with solved problems',
    description:
      'One notebook of lecture notes plus a separate set of solved end-semester questions from the last three years.',
    rupees: 200,
    condition: 'GOOD',
    location: 'Mechanical block corridor',
    cash: true,
  },
  {
    seller: 'ishita',
    category: 'notes',
    title: 'Digital electronics lab records',
    description:
      'All experiments written up with circuit diagrams and observations. Useful as a reference while writing your own.',
    rupees: 150,
    condition: 'FAIR',
    location: 'ECE block, lab 3',
  },
  {
    seller: 'aarav',
    category: 'notes',
    title: 'First-year physics and chemistry notes',
    description:
      'Both semesters, bound separately. Includes the formula sheets I made before the end-semester exams.',
    rupees: 220,
    condition: 'GOOD',
    location: 'Hostel 5 study room',
  },

  // --- Other -----------------------------------------------------------------
  {
    seller: 'diya',
    category: 'other',
    title: 'Acoustic guitar with a gig bag',
    description:
      'Beginner-friendly cutaway, steel strings, recently restrung. Small ding on the lower bout that does not affect the sound.',
    rupees: 3500,
    condition: 'GOOD',
    location: 'Music room, student centre',
    cash: true,
    images: 2,
  },
  {
    seller: 'kabir',
    category: 'other',
    title: 'Badminton racquet pair with shuttles',
    description:
      'Two Yonex racquets, medium flex, plus a tube of shuttles. Grips replaced last month.',
    rupees: 1300,
    condition: 'GOOD',
    location: 'Sports complex',
    images: 1,
  },
  {
    seller: 'aarav',
    category: 'other',
    title: 'Formal shoes, size 9, worn twice',
    description:
      'Black leather, bought for a placement interview and worn exactly twice since. Box included.',
    rupees: 1200,
    condition: 'LIKE_NEW',
    location: 'Hostel 5, Room 212',
    sellByInDays: 25,
  },
  {
    seller: 'ishita',
    category: 'other',
    title: 'Trekking backpack, 45 litres',
    description:
      'Rain cover included, straps and zips all intact. Took it on three trips and it held up fine.',
    rupees: 1900,
    condition: 'GOOD',
    location: 'Hostel 9, Room 11',
    cash: true,
  },
];

/** A calm, distinguishable tile per category, so the demo is not a wall of grey. */
const CATEGORY_COLOURS: Record<string, [[number, number, number], [number, number, number]]> = {
  books: [
    [0xf1, 0xe4, 0xcd],
    [0xc9, 0xa9, 0x7a],
  ],
  electronics: [
    [0xd8, 0xe4, 0xf0],
    [0x8e, 0xa8, 0xc4],
  ],
  cycles: [
    [0xd6, 0xeb, 0xe0],
    [0x86, 0xb8, 0xa1],
  ],
  'hostel-essentials': [
    [0xf2, 0xe2, 0xe2],
    [0xc9, 0x9d, 0x9d],
  ],
  notes: [
    [0xf4, 0xef, 0xdb],
    [0xcf, 0xc3, 0x92],
  ],
  other: [
    [0xe6, 0xe2, 0xef],
    [0xa8, 0x9e, 0xbf],
  ],
};

async function main() {
  const config = loadConfig();
  const db = createDb(config.databaseUrl);
  const storage = new LocalDiskStorage(
    resolve(process.cwd(), config.uploads.dir),
    `${config.apiPublicUrl}/uploads`,
  );

  const domain = config.allowedEmailDomains[0]!;
  const emails = SEED_USERS.map((u) => `${u.handle}@${domain}`);

  try {
    await reset(db, storage, emails);

    const users = new Map<Handle, string>();
    for (const [index, user] of SEED_USERS.entries()) {
      const row = await db.user.create({ data: { email: emails[index]!, name: user.name } });
      users.set(user.handle, row.id);
    }

    const categories = new Map(
      (await db.category.findMany({ select: { slug: true, id: true } })).map((c) => [c.slug, c.id]),
    );

    const listingIds: string[] = [];
    for (const [index, item] of LISTINGS.entries()) {
      const categoryId = categories.get(item.category);
      if (!categoryId) throw new Error(`seed references unknown category: ${item.category}`);

      const listing = await db.listing.create({
        data: {
          sellerId: users.get(item.seller)!,
          categoryId,
          title: item.title,
          description: item.description,
          pricePaise: item.rupees * 100,
          condition: item.condition,
          location: item.location,
          sellBy: item.sellByInDays ? dayFromNow(item.sellByInDays) : null,
          cashEnabled: item.cash ?? false,
          cashDisclaimerAcceptedAt: item.cash ? new Date() : null,
          // Spread creation times over the past month so "newest first" has a
          // real order and the browse page does not look generated in one go.
          createdAt: new Date(Date.now() - (LISTINGS.length - index) * 19 * 3_600_000),
        },
      });
      listingIds.push(listing.id);

      const [top, bottom] = CATEGORY_COLOURS[item.category] ?? CATEGORY_COLOURS['other']!;
      for (let position = 0; position < (item.images ?? 0); position++) {
        // A slightly different shade per slot, so a gallery of two is visibly two.
        const shift = position * 18;
        const png = placeholderPng(
          800,
          600,
          top.map((c) => Math.max(0, c - shift)) as [number, number, number],
          bottom.map((c) => Math.max(0, c - shift)) as [number, number, number],
        );
        const stored = await storage.put({
          prefix: `listings/${listing.id}`,
          extension: 'png',
          contentType: 'image/png',
          body: png,
        });
        await db.listingImage.create({
          data: {
            listingId: listing.id,
            storageKey: stored.key,
            mimeType: stored.contentType,
            sizeBytes: stored.sizeBytes,
            position,
          },
        });
      }
    }

    // A few saved items, so the wishlist page is not empty on first look. Each
    // user saves listings that are not their own.
    let saved = 0;
    for (const [index, handle] of SEED_USERS.map((u) => u.handle).entries()) {
      const userId = users.get(handle)!;
      for (const listingId of listingIds
        .filter((_, i) => i % SEED_USERS.length === index)
        .slice(0, 3)) {
        const listing = await db.listing.findUniqueOrThrow({ where: { id: listingId } });
        if (listing.sellerId === userId) continue;
        await db.wishlistItem.create({ data: { userId, listingId } });
        saved++;
      }
    }

    const withImages = await db.listingImage.count();
    console.log(
      `Seeded ${SEED_USERS.length} users, ${listingIds.length} listings, ${withImages} images, ${saved} saved items.`,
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
      `Seed users have ${orders} order(s). Refusing to delete them: orders carry ledger entries that cannot be removed. Reset the database instead (npx prisma migrate reset).`,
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

/** Midnight UTC `days` from today, matching how a DATE column round-trips. */
function dayFromNow(days: number): Date {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
