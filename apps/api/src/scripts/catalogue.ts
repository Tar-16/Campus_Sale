import type { Db } from '../db.js';
import type { ListingCondition } from '../generated/prisma/enums.js';
import { DEMO_PHOTO_PREFIX } from '../storage/demoPhotos.js';
import type { StorageProvider, StoredObject } from '../storage/provider.js';
import { type DemoPhotos, readDemoPhoto } from './demoPhotos.js';
import { placeholderPng } from './placeholderImage.js';

// The campus both seed scripts start from: five students, their listings with
// photos, and a few saved items. seed.ts adds it to an existing
// database; demo/reset.ts builds order history on top of it.

export const SEED_USERS = [
  { handle: 'aarav', name: 'Aarav Sharma' },
  { handle: 'diya', name: 'Diya Nair' },
  { handle: 'rohan', name: 'Rohan Mehta' },
  { handle: 'ishita', name: 'Ishita Rao' },
  { handle: 'kabir', name: 'Kabir Singh' },
] as const;

export type Handle = (typeof SEED_USERS)[number]['handle'];

export interface SeedListing {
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
  /** File in apps/web/public/demo, used when DEMO_PHOTOS=real. Omitted: the listing has no photo. */
  photo?: string;
  /** How many coloured tiles to draw when DEMO_PHOTOS=generated. */
  images?: number;
}

export const LISTINGS: SeedListing[] = [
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
    photo: 'mountain-bike.jpg',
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
    photo: 'hybrid-bike.jpg',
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
    photo: 'old-roadster.jpg',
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
    photo: 'cycle-helmet.jpg',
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
    photo: 'blue-hardcover.jpg',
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
    photo: 'grey-hardcover.jpg',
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
    photo: 'open-textbooks.jpg',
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
    photo: 'textbook-diagram.jpg',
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
    photo: 'three-books.jpg',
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
    photo: 'calculator.jpg',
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
    photo: 'compact-keyboard.jpg',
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
    photo: 'monitor.jpg',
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
    photo: 'arduino-kit.jpg',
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
    photo: 'headphones.jpg',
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
    photo: 'table-fan.jpg',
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
    photo: 'wall-charger.jpg',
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
    photo: 'portable-drive.jpg',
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
    photo: 'desk-lamp.jpg',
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
    photo: 'buckets-and-mugs.jpg',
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
    photo: 'mattress.jpg',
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
    photo: 'electric-kettle.jpg',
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
    photo: 'clothes-rack.jpg',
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
    photo: 'desk-organiser.jpg',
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
    photo: 'quilt.jpg',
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
    photo: 'handwritten-notes.jpg',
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
    photo: 'worked-problems.jpg',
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
    photo: 'acoustic-guitar.jpg',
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
    photo: 'badminton-racquets.jpg',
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
    photo: 'formal-shoes.jpg',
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
    photo: 'trekking-backpack.jpg',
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

export interface Catalogue {
  users: Map<Handle, string>;
  /** Listing id by title; titles in the table above are unique. */
  listings: Map<string, string>;
  saved: number;
}

/** Inserts the users, listings, images and saved items. Expects none of them to exist. */
export async function insertCatalogue(
  db: Db,
  storage: StorageProvider,
  domain: string,
  photos: DemoPhotos,
): Promise<Catalogue> {
  const users = new Map<Handle, string>();
  for (const user of SEED_USERS) {
    const row = await db.user.create({
      data: { email: `${user.handle}@${domain}`, name: user.name },
    });
    users.set(user.handle, row.id);
  }

  const listings = new Map<string, string>();
  for (const [index, item] of LISTINGS.entries()) {
    // Spread creation times over the past month so "newest first" has a real
    // order and the browse page does not look generated in one go.
    const createdAt = new Date(Date.now() - (LISTINGS.length - index) * 19 * 3_600_000);
    listings.set(
      item.title,
      await insertListing(
        db,
        storage,
        { ...item, sellerId: users.get(item.seller)!, createdAt },
        photos,
      ),
    );
  }

  // Each user saves a few listings that are not their own, so the wishlist page
  // is not empty on first look.
  let saved = 0;
  for (const [index, { handle }] of SEED_USERS.entries()) {
    const mine = LISTINGS.filter((_, i) => i % SEED_USERS.length === index).slice(0, 3);
    for (const item of mine.filter((l) => l.seller !== handle)) {
      await db.wishlistItem.create({
        data: { userId: users.get(handle)!, listingId: listings.get(item.title)! },
      });
      saved++;
    }
  }
  return { users, listings, saved };
}

export async function insertListing(
  db: Db,
  storage: StorageProvider,
  item: Omit<SeedListing, 'seller'> & { sellerId: string; createdAt: Date },
  photos: DemoPhotos,
): Promise<string> {
  const category = await db.category.findUnique({ where: { slug: item.category } });
  if (!category) throw new Error(`seed references unknown category: ${item.category}`);

  const listing = await db.listing.create({
    data: {
      sellerId: item.sellerId,
      categoryId: category.id,
      title: item.title,
      description: item.description,
      pricePaise: item.rupees * 100,
      condition: item.condition,
      location: item.location,
      sellBy: item.sellByInDays ? dayFromNow(item.sellByInDays) : null,
      cashEnabled: item.cash ?? false,
      cashDisclaimerAcceptedAt: item.cash ? item.createdAt : null,
      createdAt: item.createdAt,
    },
  });

  const images = photos === 'real' ? realImages(item) : await drawImages(storage, listing.id, item);
  for (const [position, stored] of images.entries()) {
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
  return listing.id;
}

/** Nothing is uploaded: the web app already serves the photographs. */
function realImages(item: Pick<SeedListing, 'photo'>): StoredObject[] {
  if (!item.photo) return [];
  return [
    {
      key: `${DEMO_PHOTO_PREFIX}${item.photo}`,
      contentType: 'image/jpeg',
      sizeBytes: readDemoPhoto(item.photo).byteLength,
    },
  ];
}

async function drawImages(
  storage: StorageProvider,
  listingId: string,
  item: Pick<SeedListing, 'category' | 'images'>,
): Promise<StoredObject[]> {
  const [top, bottom] = CATEGORY_COLOURS[item.category] ?? CATEGORY_COLOURS['other']!;
  const stored: StoredObject[] = [];
  for (let position = 0; position < (item.images ?? 0); position++) {
    // A slightly different shade per slot, so a gallery of two is visibly two.
    const shift = position * 18;
    const shade = (colour: [number, number, number]) =>
      colour.map((c) => Math.max(0, c - shift)) as [number, number, number];
    stored.push(
      await storage.put({
        prefix: `listings/${listingId}`,
        extension: 'png',
        contentType: 'image/png',
        body: placeholderPng(800, 600, shade(top), shade(bottom)),
      }),
    );
  }
  return stored;
}

/** Midnight UTC `days` from today, matching how a DATE column round-trips. */
function dayFromNow(days: number): Date {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
