import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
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

async function listing(
  opts: { cashEnabled?: boolean; disclaimer?: boolean; title?: string; location?: string } = {},
) {
  const r = await db.query<{ id: string }>(
    `insert into listings(id,seller_id,category_id,title,description,price_paise,condition,location,
       cash_enabled,cash_disclaimer_accepted_at,updated_at)
     values (gen_random_uuid(),$1,$2,$3,'d',5000,'GOOD',$4,$5,$6,now()) returning id`,
    [
      seller,
      OTHER_CATEGORY,
      opts.title ?? 't',
      opts.location ?? 'Hostel 1',
      opts.cashEnabled ?? false,
      opts.disclaimer ? new Date() : null,
    ],
  );
  return r.rows[0]!.id;
}

/** Seeded by 20260108000000_listings_invariants with this fixed id. */
const OTHER_CATEGORY = '11111111-0000-4000-8000-000000000006';

function image(listingId: string, position: number, sizeBytes = 100) {
  return db.query(
    `insert into listing_images(id,listing_id,storage_key,mime_type,size_bytes,position)
     values (gen_random_uuid(),$1,$2,'image/png',$3,$4)`,
    [listingId, `k-${crypto.randomUUID()}`, sizeBytes, position],
  );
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

/** One balanced movement: a DEBIT and a CREDIT line in the same group. */
function ledger(orderId: string, amount: number, key: string) {
  return db.query(
    `with g as (select gen_random_uuid() as id)
     insert into ledger_entries(id,order_id,group_id,entry_type,account,direction,amount_paise,idempotency_key)
     select gen_random_uuid(),$1,g.id,'PAYMENT_CAPTURED',a.account::"LedgerAccount",a.direction::"LedgerDirection",$2,$3 || a.suffix
     from g, (values ('BUYER','DEBIT',''),('ESCROW_HELD','CREDIT',':credit')) as a(account,direction,suffix)`,
    [orderId, amount, key],
  );
}

/** A single ledger line in a group of its own, i.e. an unbalanced movement. */
function ledgerLine(orderId: string, groupId: string, direction: string, amount: number) {
  return db.query(
    `insert into ledger_entries(id,order_id,group_id,entry_type,account,direction,amount_paise,idempotency_key)
     values (gen_random_uuid(),$1,$2,'PAYMENT_CAPTURED','ESCROW_HELD',$3::"LedgerDirection",$4,$5)`,
    [orderId, groupId, direction, amount, `line-${crypto.randomUUID()}`],
  );
}

beforeAll(async () => {
  // The listings migration enables pg_trgm for search, so the extension has to
  // be available to this instance too.
  db = new PGlite({ extensions: { pg_trgm } });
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
        `insert into listings(id,seller_id,category_id,title,description,price_paise,condition,location,updated_at)
         values (gen_random_uuid(),$1,$2,'t','d',0,'GOOD','Hostel 1',now())`,
        [seller, OTHER_CATEGORY],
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

describe('categories (seeded reference data)', () => {
  it('seeds the six campus categories with stable ids', async () => {
    const r = await db.query<{ slug: string }>(`select slug from categories order by sort_order`);
    expect(r.rows.map((c) => c.slug)).toEqual([
      'books',
      'electronics',
      'cycles',
      'hostel-essentials',
      'notes',
      'other',
    ]);
    const other = await db.query<{ name: string }>(`select name from categories where id = $1`, [
      OTHER_CATEGORY,
    ]);
    expect(other.rows[0]!.name).toBe('Other');
  });
  it('rejects a mixed-case slug', async () => {
    await expect(
      db.query(
        `insert into categories(id,slug,name,sort_order) values (gen_random_uuid(),'Mixed','Mixed',99)`,
      ),
    ).rejects.toThrow(/categories_slug_lowercase/);
  });
  it('rejects a blank name', async () => {
    await expect(
      db.query(
        `insert into categories(id,slug,name,sort_order) values (gen_random_uuid(),'blank','  ',99)`,
      ),
    ).rejects.toThrow(/categories_name_not_blank/);
  });
});

describe('listings text fields', () => {
  it('rejects a blank title', async () => {
    await expect(listing({ title: '   ' })).rejects.toThrow(/listings_title_not_blank/);
  });
  it('rejects a blank location', async () => {
    await expect(listing({ location: '' })).rejects.toThrow(/listings_location_not_blank/);
  });
  it('requires a category', async () => {
    await expect(
      db.query(
        `insert into listings(id,seller_id,category_id,title,description,price_paise,condition,location,updated_at)
         values (gen_random_uuid(),$1,gen_random_uuid(),'t','d',500,'GOOD','H1',now())`,
        [seller],
      ),
    ).rejects.toThrow(/listings_category_id_fkey/);
  });
});

describe('listing_images', () => {
  it('allows five images in slots 0-4', async () => {
    const l = await listing();
    for (let p = 0; p < 5; p++) await image(l, p);
    const r = await db.query<{ n: bigint }>(
      `select count(*) as n from listing_images where listing_id = $1`,
      [l],
    );
    expect(Number(r.rows[0]!.n)).toBe(5);
  });
  it('rejects a sixth slot', async () => {
    const l = await listing();
    await expect(image(l, 5)).rejects.toThrow(/listing_images_position_range/);
  });
  it('rejects a negative slot', async () => {
    await expect(image(await listing(), -1)).rejects.toThrow(/listing_images_position_range/);
  });
  it('rejects two images in the same slot', async () => {
    const l = await listing();
    await image(l, 0);
    await expect(image(l, 0)).rejects.toThrow(/listing_images_listing_id_position_key/);
  });
  it('allows the same slot on different listings', async () => {
    await image(await listing(), 0);
    await expect(image(await listing(), 0)).resolves.toBeTruthy();
  });
  it('rejects a zero size', async () => {
    await expect(image(await listing(), 0, 0)).rejects.toThrow(/listing_images_size_positive/);
  });
  it('deletes images with their listing', async () => {
    const l = await listing();
    await image(l, 0);
    await db.query(`delete from listings where id = $1`, [l]);
    const r = await db.query<{ n: bigint }>(
      `select count(*) as n from listing_images where listing_id = $1`,
      [l],
    );
    expect(Number(r.rows[0]!.n)).toBe(0);
  });
});

describe('wishlist_items', () => {
  const save = (userId: string, listingId: string) =>
    db.query(`insert into wishlist_items(id,user_id,listing_id) values (gen_random_uuid(),$1,$2)`, [
      userId,
      listingId,
    ]);

  it('rejects saving the same listing twice', async () => {
    const l = await listing();
    await save(buyer, l);
    await expect(save(buyer, l)).rejects.toThrow(/wishlist_items_user_id_listing_id_key/);
  });
  it('allows two users to save the same listing', async () => {
    const l = await listing();
    await save(buyer, l);
    await expect(save(buyer2, l)).resolves.toBeTruthy();
  });
  it('is removed when the listing goes', async () => {
    const l = await listing();
    await save(buyer, l);
    await db.query(`delete from listings where id = $1`, [l]);
    const r = await db.query<{ n: bigint }>(
      `select count(*) as n from wishlist_items where listing_id = $1`,
      [l],
    );
    expect(Number(r.rows[0]!.n)).toBe(0);
  });
  it('is removed when the user goes', async () => {
    const l = await listing();
    await save(buyer, l);
    await db.query(`delete from wishlist_items where user_id = $1`, [buyer]);
    await db.query(`delete from users where id = $1`, [buyer]);
    const r = await db.query<{ n: bigint }>(
      `select count(*) as n from wishlist_items where user_id = $1`,
      [buyer],
    );
    expect(Number(r.rows[0]!.n)).toBe(0);
  });
});

describe('search indexes', () => {
  it('has pg_trgm available for typo tolerance', async () => {
    const r = await db.query<{ s: number }>(`select similarity('cycle','cycle') as s`);
    expect(r.rows[0]!.s).toBe(1);
  });
  it('created both GIN indexes on listings', async () => {
    const r = await db.query<{ indexname: string }>(
      `select indexname from pg_indexes where tablename = 'listings' order by indexname`,
    );
    const names = r.rows.map((i) => i.indexname);
    expect(names).toContain('listings_search_idx');
    expect(names).toContain('listings_title_trgm_idx');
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

describe('ledger_entries (balanced per group, checked at commit)', () => {
  let orderId: string;
  let otherOrderId: string;
  beforeEach(async () => {
    for (const assign of [(id: string) => (orderId = id), (id: string) => (otherOrderId = id)]) {
      const l = await listing();
      await order(l, 'pending_payment', 'ESCROW');
      assign(
        (await db.query<{ id: string }>(`select id from orders where listing_id=$1`, [l])).rows[0]!
          .id,
      );
    }
  });

  it('rejects a lone line outside a transaction', async () => {
    await expect(ledgerLine(orderId, crypto.randomUUID(), 'DEBIT', 500)).rejects.toThrow(
      /unbalanced/,
    );
  });

  it('accepts lines inserted one by one when the group balances by COMMIT', async () => {
    const group = crypto.randomUUID();
    await db.transaction(async (tx) => {
      for (const [direction, amount] of [
        ['DEBIT', 500],
        ['CREDIT', 300],
        ['CREDIT', 200],
      ] as const) {
        await tx.query(
          `insert into ledger_entries(id,order_id,group_id,entry_type,account,direction,amount_paise,idempotency_key)
           values (gen_random_uuid(),$1,$2,'RELEASE_TO_SELLER','ESCROW_HELD',$3::"LedgerDirection",$4,$5)`,
          [orderId, group, direction, amount, `split-${crypto.randomUUID()}`],
        );
      }
    });
    const r = await db.query(`select 1 from ledger_entries where group_id=$1`, [group]);
    expect(r.rows).toHaveLength(3);
  });

  it('rolls back a transaction whose group does not balance at COMMIT', async () => {
    const group = crypto.randomUUID();
    await expect(
      db.transaction(async (tx) => {
        await tx.query(
          `insert into ledger_entries(id,order_id,group_id,entry_type,account,direction,amount_paise,idempotency_key)
           values (gen_random_uuid(),$1,$2,'REFUND_TO_BUYER','ESCROW_HELD','DEBIT',500,$3),
                  (gen_random_uuid(),$1,$2,'REFUND_TO_BUYER','BUYER','CREDIT',499,$4)`,
          [orderId, group, `a-${group}`, `b-${group}`],
        );
      }),
    ).rejects.toThrow(/unbalanced: debits - credits = 1 paise/);
    const r = await db.query(`select 1 from ledger_entries where group_id=$1`, [group]);
    expect(r.rows).toHaveLength(0);
  });

  it('rejects a group that spans two orders', async () => {
    const group = crypto.randomUUID();
    await expect(
      db.query(
        `insert into ledger_entries(id,order_id,group_id,entry_type,account,direction,amount_paise,idempotency_key)
         values (gen_random_uuid(),$1,$3,'PAYMENT_CAPTURED','BUYER','DEBIT',500,$4),
                (gen_random_uuid(),$2,$3,'PAYMENT_CAPTURED','ESCROW_HELD','CREDIT',500,$5)`,
        [orderId, otherOrderId, group, `x-${group}`, `y-${group}`],
      ),
    ).rejects.toThrow(/spans 2 orders/);
  });
});

describe('payments', () => {
  let orderId: string;
  beforeEach(async () => {
    const l = await listing();
    await order(l, 'pending_payment', 'ESCROW');
    orderId = (await db.query<{ id: string }>(`select id from orders where listing_id=$1`, [l]))
      .rows[0]!.id;
  });

  function payment(status: string, o: { amount?: number; capturedAt?: Date | null } = {}) {
    const id = crypto.randomUUID();
    return db.query(
      `insert into payments(id,order_id,provider,provider_payment_id,checkout_url,idempotency_key,amount_paise,status,captured_at,updated_at)
       values ($1,$2,'mock',$3,'http://x',$4,$5,$6::"PaymentStatus",$7,now())`,
      [
        id,
        orderId,
        `pay-${id}`,
        `key-${id}`,
        o.amount ?? 5000,
        status,
        o.capturedAt === undefined ? new Date() : o.capturedAt,
      ],
    );
  }

  it('allows only one captured payment per order', async () => {
    await payment('captured');
    await payment('failed', { capturedAt: null });
    await payment('refund_pending');
    await expect(payment('captured')).rejects.toThrow(/payments_one_captured_per_order/);
  });

  it('rejects a non-positive amount', async () => {
    await expect(payment('created', { amount: 0, capturedAt: null })).rejects.toThrow(
      /payments_amount_paise_positive/,
    );
  });

  it('requires captured_at once money was taken', async () => {
    await expect(payment('captured', { capturedAt: null })).rejects.toThrow(
      /payments_captured_at_set/,
    );
  });

  it('requires the provider refund id on a refunded payment', async () => {
    await expect(payment('refunded')).rejects.toThrow(/payments_refund_recorded/);
  });

  it('rejects negative handover attempts', async () => {
    await expect(
      db.query(
        `insert into handover_codes(order_id,code_hash,attempts,issued_at) values ($1,'h',-1,now())`,
        [orderId],
      ),
    ).rejects.toThrow(/handover_codes_attempts_nonnegative/);
  });
});

describe('chat and trust', () => {
  const conversation = (listingId: string, kind: string, orderId: string | null, b = buyer) =>
    db.query(
      `insert into conversations(id,kind,listing_id,order_id,buyer_id,seller_id)
       values (gen_random_uuid(),$1::"ConversationKind",$2,$3,$4,$5) returning id`,
      [kind, listingId, orderId, b, seller],
    );

  it('one LISTING conversation per buyer per listing; kind and order_id agree', async () => {
    const l = await listing();
    await conversation(l, 'LISTING', null);
    await expect(conversation(l, 'LISTING', null)).rejects.toThrow(
      /conversations_one_listing_thread_per_buyer/,
    );
    await conversation(l, 'LISTING', null, buyer2);
    await expect(conversation(l, 'ORDER', null)).rejects.toThrow(/conversations_kind_order/);
  });

  it('rejects empty and oversized messages', async () => {
    const c = (await conversation(await listing(), 'LISTING', null)).rows[0] as { id: string };
    for (const body of ['', 'x'.repeat(4001)]) {
      await expect(
        db.query(
          `insert into messages(id,conversation_id,sender_id,body) values (gen_random_uuid(),$1,$2,$3)`,
          [c.id, buyer, body],
        ),
      ).rejects.toThrow(/messages_body_length/);
    }
  });

  it('reviews: rating 1-5, never of oneself, one per side per order', async () => {
    const l = await listing({ cashEnabled: true, disclaimer: true });
    await order(l, 'completed', 'CASH', { disclaimers: true });
    const { id: orderId } = (
      await db.query<{ id: string }>(`select id from orders where listing_id = $1`, [l])
    ).rows[0]!;
    const review = (rating: number, reviewer = buyer, reviewee = seller) =>
      db.query(
        `insert into reviews(id,order_id,reviewer_id,reviewee_id,reviewee_role,rating)
         values (gen_random_uuid(),$1,$2,$3,'SELLER',$4)`,
        [orderId, reviewer, reviewee, rating],
      );
    await expect(review(0)).rejects.toThrow(/reviews_rating_range/);
    await expect(review(6)).rejects.toThrow(/reviews_rating_range/);
    await expect(review(5, buyer, buyer)).rejects.toThrow(/reviews_not_self/);
    await review(5);
    await expect(review(4)).rejects.toThrow(/reviews_order_id_reviewer_id_key/);
  });

  it('reports: target matches type, not self, one open per reporter and target', async () => {
    const l = await listing();
    const report = (type: string, listingId: string | null, userId: string | null) =>
      db.query(
        `insert into reports(id,reporter_id,target_type,listing_id,target_user_id,reason)
         values (gen_random_uuid(),$1,$2::"ReportTarget",$3,$4,'SPAM')`,
        [buyer, type, listingId, userId],
      );
    await expect(report('LISTING', null, seller)).rejects.toThrow(/reports_target_matches_type/);
    await expect(report('USER', null, buyer)).rejects.toThrow(/reports_not_self/);
    await report('LISTING', l, null);
    await expect(report('LISTING', l, null)).rejects.toThrow(/reports_one_open_per_listing/);
    await db.query(
      `update reports set status = 'DISMISSED', resolved_at = now() where listing_id = $1`,
      [l],
    );
    await report('LISTING', l, null);
  });

  it('one unread message notification per user and conversation', async () => {
    const c = (await conversation(await listing(), 'LISTING', null)).rows[0] as { id: string };
    const note = () =>
      db.query(
        `insert into notifications(id,user_id,type,body,link,conversation_id)
         values (gen_random_uuid(),$1,'NEW_MESSAGE','b','/m',$2)`,
        [seller, c.id],
      );
    await note();
    await expect(note()).rejects.toThrow(/notifications_one_unread_per_conversation/);
    await db.query(`update notifications set read_at = now() where conversation_id = $1`, [c.id]);
    await note();
  });
});
