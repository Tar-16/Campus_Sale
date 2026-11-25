import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Applies every migration, in folder order, to an in-process Postgres (PGlite)
// and checks the DB-level invariants. No Docker or network needed.
const migrationsDir = fileURLToPath(new URL('../prisma/migrations/', import.meta.url));

let db: PGlite;
let seller: string;
let buyer: string;
let buyer2: string;
let suffix: string;

async function user(email: string) {
  const r = await db.query<{ id: string }>(
    `insert into users(id,email,name,updated_at) values (gen_random_uuid(),$1,'n',now()) returning id`,
    [email],
  );
  return r.rows[0]!.id;
}

async function listing(opts: { cashEnabled?: boolean; disclaimer?: boolean } = {}) {
  const r = await db.query<{ id: string }>(
    `insert into listings(id,seller_id,title,description,price_paise,cash_enabled,cash_disclaimer_accepted_at,updated_at)
     values (gen_random_uuid(),$1,'t','d',5000,$2,$3,now()) returning id`,
    [seller, opts.cashEnabled ?? false, opts.disclaimer ? new Date() : null],
  );
  return r.rows[0]!.id;
}

function order(
  listingId: string,
  status: string,
  mode: string,
  o: { buyerId?: string; disclaimers?: boolean; amount?: number } = {},
) {
  const d = o.disclaimers ? new Date() : null;
  return db.query(
    `insert into orders(id,listing_id,buyer_id,seller_id,status,payment_mode,amount_paise,
       buyer_disclaimer_accepted_at,seller_disclaimer_accepted_at,updated_at)
     values (gen_random_uuid(),$1,$2,$3,$4::"OrderStatus",$5::"PaymentMode",$6,$7,$7,now())`,
    [listingId, o.buyerId ?? buyer, seller, status, mode, o.amount ?? 5000, d],
  );
}

function ledger(orderId: string, amount: number, key: string) {
  return db.query(
    `insert into ledger_entries(id,order_id,group_id,entry_type,account,direction,amount_paise,idempotency_key)
     values (gen_random_uuid(),$1,gen_random_uuid(),'PAYMENT_CAPTURED','ESCROW_HELD','CREDIT',$2,$3)`,
    [orderId, amount, key],
  );
}

beforeAll(async () => {
  db = new PGlite();
  const dirs = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const d of dirs) await db.exec(readFileSync(`${migrationsDir}${d}/migration.sql`, 'utf8'));
});
afterAll(() => db.close());

beforeEach(async () => {
  // ledger_entries is append-only, so rows can never be cleaned up between tests.
  // Each test instead gets its own users (unique emails) and listings.
  suffix = crypto.randomUUID().slice(0, 8);
  seller = await user(`seller-${suffix}@campus.edu`);
  buyer = await user(`buyer-${suffix}@campus.edu`);
  buyer2 = await user(`buyer2-${suffix}@campus.edu`);
});

describe('money', () => {
  it('rejects non-positive listing price', async () => {
    await expect(
      db.query(
        `insert into listings(id,seller_id,title,description,price_paise,updated_at) values (gen_random_uuid(),$1,'t','d',0,now())`,
        [seller],
      ),
    ).rejects.toThrow(/listings_price_paise_positive/);
  });
  it('rejects non-positive order amount', async () => {
    await expect(
      order(await listing(), 'pending_payment', 'ESCROW', { amount: 0 }),
    ).rejects.toThrow(/orders_amount_paise_positive/);
  });
});

describe('users', () => {
  it('rejects mixed-case email', async () => {
    await expect(user('Mixed@Campus.edu')).rejects.toThrow(/users_email_lowercase/);
  });
  it('rejects duplicate email', async () => {
    await expect(user(`buyer-${suffix}@campus.edu`)).rejects.toThrow(/users_email_key/);
  });
});

describe('listings cash opt-in', () => {
  it('rejects cash_enabled without disclaimer', async () => {
    await expect(listing({ cashEnabled: true })).rejects.toThrow(
      /listings_cash_requires_disclaimer/,
    );
  });
  it('allows cash_enabled with disclaimer', async () => {
    await expect(listing({ cashEnabled: true, disclaimer: true })).resolves.toBeTruthy();
  });
  it('allows a disclaimer with cash disabled, and defaults to disabled', async () => {
    await expect(listing({ disclaimer: true })).resolves.toBeTruthy();
    const r = await db.query<{ cash_enabled: boolean }>(
      `select cash_enabled from listings where id = $1`,
      [await listing()],
    );
    expect(r.rows[0]!.cash_enabled).toBe(false);
  });
});

describe('orders', () => {
  it('rejects buyer == seller', async () => {
    await expect(
      order(await listing(), 'pending_payment', 'ESCROW', { buyerId: seller }),
    ).rejects.toThrow(/orders_buyer_not_seller/);
  });

  it('allows only one active order per listing', async () => {
    const l = await listing();
    await order(l, 'pending_payment', 'ESCROW');
    await expect(order(l, 'paid_held', 'ESCROW', { buyerId: buyer2 })).rejects.toThrow(
      /orders_one_active_order_per_listing/,
    );
  });
  it('allows a new order once the previous one is terminal', async () => {
    const l = await listing();
    await order(l, 'expired', 'ESCROW');
    await expect(order(l, 'pending_payment', 'ESCROW', { buyerId: buyer2 })).resolves.toBeTruthy();
  });
  it('allows many terminal orders on one listing', async () => {
    const l = await listing();
    await order(l, 'expired', 'ESCROW');
    await order(l, 'cancelled', 'ESCROW', { buyerId: buyer2 });
    await expect(order(l, 'refunded', 'ESCROW')).resolves.toBeTruthy();
  });

  it.each([
    ['paid_held', 'CASH'],
    ['disputed', 'CASH'],
    ['pending_payment', 'CASH'],
    ['refunded', 'CASH'],
    ['expired', 'CASH'],
    ['reserved', 'ESCROW'],
    ['no_show', 'ESCROW'],
  ])('rejects %s for %s (with disclaimers present)', async (status, mode) => {
    await expect(order(await listing(), status, mode, { disclaimers: true })).rejects.toThrow(
      /orders_status_matches_payment_mode/,
    );
  });
  it.each([
    ['pending_payment', 'ESCROW'],
    ['paid_held', 'ESCROW'],
    ['disputed', 'ESCROW'],
    ['reserved', 'CASH'],
    ['no_show', 'CASH'],
  ])('accepts %s for %s', async (status, mode) => {
    await expect(order(await listing(), status, mode, { disclaimers: true })).resolves.toBeTruthy();
  });

  it('rejects cash reserved/completed/no_show without both disclaimers', async () => {
    for (const s of ['reserved', 'completed', 'no_show']) {
      await expect(order(await listing(), s, 'CASH')).rejects.toThrow(
        /orders_cash_disclaimer_before_reserved/,
      );
    }
  });
  it('allows cash cancelled without disclaimers', async () => {
    await expect(order(await listing(), 'cancelled', 'CASH')).resolves.toBeTruthy();
  });
});

describe('webhook_events', () => {
  const insert = (provider: string, id: string) =>
    db.query(
      `insert into webhook_events(id,provider,provider_event_id,event_type,payload) values (gen_random_uuid(),$1,$2,'x','{}')`,
      [provider, id],
    );
  it('rejects a duplicate (provider, event id)', async () => {
    await insert('rzp', `evt-${suffix}`);
    await expect(insert('rzp', `evt-${suffix}`)).rejects.toThrow(
      /webhook_events_provider_provider_event_id_key/,
    );
  });
  it('allows the same event id from a different provider', async () => {
    await insert('rzp', `evt-${suffix}`);
    await expect(insert('other', `evt-${suffix}`)).resolves.toBeTruthy();
  });
});

describe('ledger_entries (append-only)', () => {
  let orderId: string;
  beforeEach(async () => {
    const l = await listing();
    await order(l, 'pending_payment', 'ESCROW');
    orderId = (await db.query<{ id: string }>(`select id from orders where listing_id=$1`, [l]))
      .rows[0]!.id;
    await ledger(orderId, 5000, `k-${crypto.randomUUID()}`);
  });
  it('rejects UPDATE', async () => {
    await expect(db.query(`update ledger_entries set amount_paise = 1`)).rejects.toThrow(
      /append-only: UPDATE/,
    );
  });
  it('rejects DELETE', async () => {
    await expect(db.query(`delete from ledger_entries`)).rejects.toThrow(/append-only: DELETE/);
  });
  it('rejects TRUNCATE', async () => {
    await expect(db.query(`truncate ledger_entries`)).rejects.toThrow(/append-only: TRUNCATE/);
  });
  it('rejects non-positive amounts', async () => {
    await expect(ledger(orderId, 0, 'zero')).rejects.toThrow(/ledger_amount_paise_positive/);
  });
  it('rejects a repeated idempotency key', async () => {
    await ledger(orderId, 100, 'dup');
    await expect(ledger(orderId, 100, 'dup')).rejects.toThrow(/ledger_entries_idempotency_key_key/);
  });
});
