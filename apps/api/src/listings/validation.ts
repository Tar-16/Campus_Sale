import { z } from 'zod';
import { text } from '../lib/text.js';
import { LISTING_SORTS } from './search.js';

/** ₹1 to ₹10,00,000, in paise. A free item is a giveaway, not a listing. */
const MIN_PRICE_PAISE = 100;
const MAX_PRICE_PAISE = 100_000_000;

const title = text(3, 120);
const description = text(10, 4000);
const location = text(2, 120);
const pricePaise = z.coerce.number().int().min(MIN_PRICE_PAISE).max(MAX_PRICE_PAISE);
const condition = z.enum(['NEW', 'LIKE_NEW', 'GOOD', 'FAIR']);
const categorySlug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]{2,40}$/, 'categorySlug must be a category slug');

/**
 * A calendar day, not an instant: "sell by the 20th" means the 20th wherever the
 * seller is. Parsed from YYYY-MM-DD into UTC midnight, which is how a Postgres
 * DATE round-trips, and required to be today or later — a deadline in the past
 * is always a typo.
 */
const sellBy = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'sellBy must be a date as YYYY-MM-DD')
  .refine(isRealDay, 'sellBy must be a real date')
  .transform((s) => new Date(`${s}T00:00:00Z`))
  .refine((d) => d.getTime() >= startOfTodayUtc(), 'sellBy must not be in the past');

/** Round-trips the day: JavaScript would otherwise read 31 February as 3 March. */
function isRealDay(s: string): boolean {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}

function startOfTodayUtc(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/**
 * Enabling cash orders requires accepting the disclaimer in the same request.
 *
 * The platform does not mediate cash deals (docs/order-state-machine.md), so the
 * acceptance is what makes `cash_enabled` legal — the database enforces that a
 * timestamp exists (`listings_cash_requires_disclaimer`), and this is where the
 * timestamp comes from. Consent is re-asked every time the toggle is switched
 * on, never inferred from an older listing.
 */
const cashFields = {
  cashEnabled: z.boolean().optional(),
  acceptCashDisclaimer: z.boolean().optional(),
};

const requireDisclaimerWhenEnabling = (
  value: { cashEnabled?: boolean; acceptCashDisclaimer?: boolean },
  ctx: z.RefinementCtx,
) => {
  if (value.cashEnabled === true && value.acceptCashDisclaimer !== true) {
    ctx.addIssue({
      code: 'custom',
      path: ['acceptCashDisclaimer'],
      message: 'cash_disclaimer_required',
    });
  }
};

export const createListingBody = z
  .object({
    title,
    description,
    pricePaise,
    categorySlug,
    condition,
    location,
    sellBy: sellBy.nullish(),
    ...cashFields,
  })
  .superRefine(requireDisclaimerWhenEnabling);

export const updateListingBody = z
  .object({
    title: title.optional(),
    description: description.optional(),
    pricePaise: pricePaise.optional(),
    categorySlug: categorySlug.optional(),
    condition: condition.optional(),
    location: location.optional(),
    // null clears the date; undefined leaves it alone.
    sellBy: sellBy.nullish(),
    ...cashFields,
  })
  .superRefine(requireDisclaimerWhenEnabling)
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'no_fields_to_update');

/** `true`/`1`/`yes` all mean true; anything else is false. */
const boolish = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['true', '1', 'yes'].includes(v.toLowerCase())));

export const searchQuery = z
  .object({
    q: text(0, 120).optional(),
    category: categorySlug.optional(),
    minPrice: z.coerce.number().int().nonnegative().max(MAX_PRICE_PAISE).optional(),
    maxPrice: z.coerce.number().int().nonnegative().max(MAX_PRICE_PAISE).optional(),
    // Repeatable: ?condition=NEW&condition=GOOD, or a single value.
    condition: z
      .union([condition, z.array(condition)])
      .transform((v) => (Array.isArray(v) ? v : [v]))
      .optional(),
    cashOnly: boolish.optional(),
    sort: z.enum(LISTING_SORTS).optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
  })
  .refine(
    (v) => v.minPrice === undefined || v.maxPrice === undefined || v.minPrice <= v.maxPrice,
    'minPrice must not exceed maxPrice',
  );

export const uuidParam = z.uuid();
