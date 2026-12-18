import { ChatService } from '../../chat/service.js';
import type { Config } from '../../config.js';
import type { Db } from '../../db.js';
import { issueHandoverCode, submitHandoverCode } from '../../escrow/handover.js';
import type { ReportReason } from '../../generated/prisma/enums.js';
import { MemoryRateLimitStore } from '../../lib/rateLimit.js';
import { createOrder } from '../../orders/service.js';
import {
  type Actor,
  type OrderEvent,
  SYSTEM_ACTOR,
  orderTransition,
} from '../../orders/stateMachine.js';
import { RecordingOrderScheduler } from '../../orders/timeouts.js';
import { MockGateway, RecordingWebhookDispatcher } from '../../payments/mock/gateway.js';
import { MockPaymentProvider } from '../../payments/mock/provider.js';
import { PaymentService } from '../../payments/service.js';
import type { StorageProvider } from '../../storage/provider.js';
import { type Handle, insertCatalogue, insertListing } from '../catalogue.js';
import type { DemoPhotos } from '../demoPhotos.js';
import { SimulatedClock, backdated } from './clock.js';

// Everything the demo shows, on top of the seed catalogue. Orders are not
// inserted as rows: each one is created, paid, disputed and completed through
// the same functions the API calls, with the clock set back, so its audit log,
// ledger, notifications and deadlines are what the real app would have written.

type Person = Handle | 'vikram' | 'neha' | 'admin';

const EXTRA_USERS: { handle: Exclude<Person, Handle>; name: string }[] = [
  { handle: 'admin', name: 'Meera Iyer' },
  { handle: 'vikram', name: 'Vikram Das' },
  { handle: 'neha', name: 'Neha Verma' },
];

/** Long enough that the unpaid demo order is still waiting when someone looks. */
const DEMO_PAYMENT_TIMEOUT_MINUTES = 48 * 60;

export interface DemoSummary {
  emails: Record<Person, string>;
  orders: Record<string, number>;
  listings: number;
  reviews: number;
  messages: number;
  openReports: number;
}

/** Fills an empty, migrated database. */
export async function buildDemo(deps: {
  db: Db;
  config: Config;
  storage: StorageProvider;
  photos: DemoPhotos;
}): Promise<DemoSummary> {
  const clock = new SimulatedClock();
  const db = backdated(deps.db, clock);
  const { now } = clock;
  const config: Config = {
    ...deps.config,
    // The chat limit is per real second; a month of messages is written in one.
    chat: { ...deps.config.chat, rateLimitMax: Number.MAX_SAFE_INTEGER },
  };
  const domain = config.allowedEmailDomains[0]!;
  const ctx = { db, config, now };

  const webhooks = new RecordingWebhookDispatcher();
  const gateway = new MockGateway(config.payments.mockWebhookSecret, webhooks, 0);
  const payments = new PaymentService({
    db,
    config,
    now,
    provider: new MockPaymentProvider(config.payments.mockWebhookSecret, config.webOrigin),
    // Nothing to schedule: the API's periodic sweep finds the deadlines itself.
    scheduler: new RecordingOrderScheduler(),
  });
  const chat = new ChatService({
    db,
    config,
    rateLimitStore: new MemoryRateLimitStore(),
    storage: deps.storage,
  });

  // --- People and listings ----------------------------------------------------

  clock.hoursAgo(32 * 24);
  const catalogue = await insertCatalogue(db, deps.storage, domain, deps.photos);
  const people = new Map<Person, string>(catalogue.users);
  const emailOf = (p: Person) => `${p}@${domain}`;
  for (const { handle, name } of EXTRA_USERS) {
    const user = await db.user.create({
      data: { email: emailOf(handle), name, role: handle === 'admin' ? 'ADMIN' : 'STUDENT' },
    });
    people.set(handle, user.id);
  }

  const id = (p: Person) => people.get(p)!;
  const listingId = (title: string) => {
    const found = catalogue.listings.get(title);
    if (!found) throw new Error(`demo references unknown listing: ${title}`);
    return found;
  };
  const actor = (p: Person) =>
    ({ type: 'user', userId: id(p), isAdmin: p === 'admin' }) satisfies Actor;

  // --- What people do ---------------------------------------------------------

  async function order(title: string, buyer: Person, mode: 'ESCROW' | 'CASH' = 'ESCROW') {
    const created = await createOrder(ctx, {
      listingId: listingId(title),
      buyerId: id(buyer),
      paymentMode: mode,
      acceptCashDisclaimer: mode === 'CASH',
    });
    return { id: created.id, title, buyer };
  }
  type DemoOrder = Awaited<ReturnType<typeof order>>;

  let attempt = 0;
  /** One trip through the mock checkout: the browser's callback, then the webhook. */
  async function pay(o: DemoOrder, status: 'captured' | 'failed' = 'captured') {
    const { payment } = await payments.createPayment(
      o.id,
      id(o.buyer),
      `demo-${o.id}-${++attempt}`,
    );
    const signed = gateway.complete(
      { providerPaymentId: payment.providerPaymentId, amountPaise: payment.amountPaise, status },
      o.id,
    );
    await payments.confirmCheckout(signed);
    const delivery = webhooks.deliveries.at(-1)!;
    await payments.handleWebhook(Buffer.from(delivery.rawBody), delivery.signature);
  }

  async function handOver(o: DemoOrder, seller: Person) {
    const { code } = await issueHandoverCode(ctx, o.id, id(o.buyer));
    await submitHandoverCode(ctx, o.id, actor(seller), code);
  }

  async function event(
    o: DemoOrder,
    name: OrderEvent,
    by: Person | 'system',
    metadata?: Record<string, string>,
  ) {
    const who = by === 'system' ? SYSTEM_ACTOR : actor(by);
    await orderTransition(ctx, o.id, name, who, { metadata });
    await payments.processRefunds({ orderId: o.id });
  }

  async function review(o: DemoOrder, by: Person, rating: number, text: string) {
    const row = await db.order.findUniqueOrThrow({ where: { id: o.id } });
    const asBuyer = row.buyerId === id(by);
    await db.review.create({
      data: {
        orderId: o.id,
        reviewerId: id(by),
        revieweeId: asBuyer ? row.sellerId : row.buyerId,
        revieweeRole: asBuyer ? 'SELLER' : 'BUYER',
        rating,
        text,
      },
    });
  }

  /** A conversation, one message every few minutes from `startHoursAgo`. */
  async function talk(
    conversation: { id: string },
    startHoursAgo: number,
    lines: [Person, string][],
  ) {
    for (const [i, [who, body]] of lines.entries()) {
      clock.hoursAgo(startHoursAgo - i * 0.08);
      await chat.markRead(conversation.id, id(who));
      await chat.send(conversation.id, id(who), body);
    }
  }
  const askAbout = (title: string, buyer: Person) =>
    chat.openForListing(listingId(title), id(buyer));
  const orderChat = (o: DemoOrder) => chat.openForOrder(o.id, id(o.buyer));

  async function report(
    by: Person,
    target: { listing: string } | { user: Person },
    reason: ReportReason,
    details: string,
  ) {
    const onListing = 'listing' in target;
    return db.report.create({
      data: {
        reporterId: id(by),
        targetType: onListing ? 'LISTING' : 'USER',
        listingId: onListing ? target.listing : null,
        targetUserId: onListing ? null : id(target.user),
        reason,
        details,
      },
    });
  }

  // --- Completed orders, oldest first -----------------------------------------

  clock.hoursAgo(500);
  const cormen = await order('Introduction to Algorithms (Cormen), 3rd edition', 'rohan');
  await pay(cormen);
  await talk(await orderChat(cormen), 498, [
    ['rohan', 'Paid. Is the CSE reading room at 5 today okay?'],
    ['diya', 'Yes, I am there till 6. I will be at the table near the window.'],
    ['rohan', 'Great, see you.'],
  ]);
  clock.hoursAgo(494);
  await handOver(cormen, 'diya');
  clock.hoursAgo(490);
  await review(
    cormen,
    'rohan',
    5,
    'Exactly as described, pencil notes and all. Very quick meetup.',
  );
  clock.hoursAgo(489);
  await review(cormen, 'diya', 5, 'Paid straight away and was on time.');

  clock.hoursAgo(480);
  const maths = await order('Engineering Mathematics by B.S. Grewal', 'ishita');
  await pay(maths);
  clock.hoursAgo(470);
  await handOver(maths, 'aarav');
  clock.hoursAgo(460);
  await review(maths, 'ishita', 5, 'Clean pages, fair price. Brought it to my block.');

  clock.hoursAgo(460);
  const dinosaur = await order('Operating System Concepts (the dinosaur book)', 'kabir', 'CASH');
  clock.hoursAgo(440);
  await event(dinosaur, 'confirm_meetup', 'kabir');
  clock.hoursAgo(439);
  await event(dinosaur, 'confirm_meetup', 'rohan');
  clock.hoursAgo(430);
  await review(dinosaur, 'kabir', 4, 'More highlighting than I expected, but complete.');

  // Nobody entered a code or complained, so the dispute window closed and the
  // payment was released by itself.
  clock.hoursAgo(450);
  const signals = await order('Signals and Systems by Oppenheim', 'diya');
  await pay(signals);
  clock.hoursAgo(450 - config.orders.disputeWindowDays * 24 - 0.1);
  await event(signals, 'auto_release', 'system');

  clock.hoursAgo(420);
  const gate = await order('GATE CSE previous years, solved', 'aarav');
  await pay(gate);
  clock.hoursAgo(400);
  await handOver(gate, 'kabir');
  clock.hoursAgo(396);
  await review(gate, 'aarav', 5, 'Solutions are actually readable. Recommended.');
  clock.hoursAgo(390);
  await review(gate, 'kabir', 5, 'Smooth. Came to my hostel to collect it.');

  clock.hoursAgo(400);
  const calculator = await order('Casio FX-991EX scientific calculator', 'ishita');
  await pay(calculator);
  clock.hoursAgo(380);
  await handOver(calculator, 'rohan');
  clock.hoursAgo(375);
  await review(calculator, 'ishita', 5, 'Works perfectly, cover included.');

  // The first payment failed; the second went through. Aarav has not reviewed
  // the buyer yet, so the review form can be shown.
  clock.hoursAgo(300);
  const charger = await order('USB-C 65W laptop charger', 'kabir');
  await pay(charger, 'failed');
  clock.hoursAgo(299.9);
  await pay(charger);
  clock.hoursAgo(280);
  await handOver(charger, 'aarav');
  clock.hoursAgo(270);
  await review(charger, 'kabir', 4, 'Good charger. Meetup moved once, otherwise fine.');

  // --- Orders that ended some other way ---------------------------------------

  clock.hoursAgo(350);
  const btwin = await order('Btwin Riverside 120 hybrid', 'kabir');
  clock.hoursAgo(349.9);
  await event(btwin, 'cancel', 'kabir');

  clock.hoursAgo(330);
  const arduino = await order('Arduino Uno with a starter kit', 'rohan');
  await pay(arduino);
  clock.hoursAgo(320);
  await event(arduino, 'cancel', 'ishita');

  clock.hoursAgo(310);
  const fan = await order('Table fan, 400mm, three speeds', 'diya');
  clock.hoursAgo(310 - config.orders.paymentTimeoutMinutes / 60 - 0.1);
  await event(fan, 'payment_timeout', 'system');

  clock.hoursAgo(230);
  const mattress = await order('Mattress, single bed size', 'kabir', 'CASH');
  clock.hoursAgo(230 - config.orders.cashReservationHours - 0.1);
  await event(mattress, 'no_show', 'system');

  // --- Disputes: two decided, two waiting for the admin -------------------------

  clock.hoursAgo(260);
  const lamp = await order('Study table lamp, warm white', 'aarav');
  await pay(lamp);
  clock.hoursAgo(250);
  await event(lamp, 'raise_dispute', 'aarav', {
    reason: 'The clip is stiffer than I expected and the light is yellow, not white.',
  });
  clock.hoursAgo(240);
  await event(lamp, 'admin_release', 'admin', {
    note: 'The listing says warm white, and the clip works. Released to the seller.',
  });

  clock.hoursAgo(190);
  const rack = await order('Foldable clothes rack', 'rohan');
  await pay(rack);
  clock.hoursAgo(180);
  await event(rack, 'raise_dispute', 'rohan', {
    reason: 'One of the legs is bent and it falls over with three shirts on it.',
  });
  clock.hoursAgo(170);
  await event(rack, 'admin_refund', 'admin', {
    note: 'The seller agreed that the leg was bent. Refunded in full.',
  });

  clock.hoursAgo(50);
  const disk = await order('External hard disk, 1TB', 'ishita');
  await pay(disk);
  clock.hoursAgo(21);
  await event(disk, 'raise_dispute', 'ishita', {
    reason: 'It disconnects every few minutes on two different laptops. I kept the disk with me.',
  });

  clock.hoursAgo(40);
  const headphones = await order('boAt Rockerz 450 headphones', 'aarav');
  await pay(headphones);
  await talk(await orderChat(headphones), 30, [
    ['aarav', 'Hi, the left earcup cuts out when I turn my head. Was it like this before?'],
    ['diya', 'No, it was fine when I used it last week. Try it with the cable?'],
    ['aarav', 'Same with the cable. I would rather return them.'],
  ]);
  clock.hoursAgo(6);
  await event(headphones, 'raise_dispute', 'aarav', {
    reason: 'The left side cuts out whenever I move. The listing only mentions worn padding.',
  });

  // --- In progress --------------------------------------------------------------

  await talk(await askAbout('Hero Sprint Pro 26T cycle', 'kabir'), 60, [
    ['kabir', 'Hi! Is the cycle still available? Can I try it before paying?'],
    ['aarav', 'Yes, still available. You can ride it around the hostel block first.'],
    ['kabir', 'Nice. Any issue with the gears?'],
    ['aarav', 'None. Serviced in October, shifts cleanly.'],
  ]);
  await talk(await askAbout('Acoustic guitar with a gig bag', 'rohan'), 26, [
    ['rohan', 'Would you take 3,000 for the guitar?'],
    ['diya', '3,300 and I will add a spare set of strings.'],
  ]);

  clock.hoursAgo(20);
  const monitor = await order('Dell 24 inch monitor, 1080p', 'aarav');
  await pay(monitor);
  await talk(await orderChat(monitor), 18, [
    ['aarav', 'Payment done. When can I come and see it running?'],
    ['kabir', 'After 7 this evening, Hostel 7 room 318. I will keep it plugged in.'],
    ['aarav', 'Perfect. I will bring a bag for it.'],
    ['kabir', 'Show me the code once you are happy with it.'],
  ]);

  clock.hoursAgo(10);
  const bucket = await order('Bucket, mug and a drying rack', 'ishita', 'CASH');

  clock.hoursAgo(9);
  const keyboard = await order('Logitech K380 wireless keyboard', 'diya');
  await pay(keyboard);
  await talk(await orderChat(keyboard), 8, [
    ['diya', 'Hi, I have paid for the keyboard. Library entrance at 4?'],
    ['aarav', 'Works for me. Batteries are already in it.'],
    ['diya', 'Great. I will try it with my tablet and then give you the code.'],
  ]);

  // One side has confirmed the cash meetup; the order waits for the other.
  clock.hoursAgo(3);
  await event(bucket, 'confirm_meetup', 'ishita');

  clock.hoursAgo(1);
  const unpaid = {
    orders: { ...config.orders, paymentTimeoutMinutes: DEMO_PAYMENT_TIMEOUT_MINUTES },
  };
  await createOrder(
    { ...ctx, config: { ...config, ...unpaid } },
    {
      listingId: listingId('Electric kettle, 1.5 litre'),
      buyerId: id('aarav'),
      paymentMode: 'ESCROW',
    },
  );

  // --- Moderation -----------------------------------------------------------------

  const extraListing = (
    seller: Person,
    hoursAgo: number,
    item: Omit<Parameters<typeof insertListing>[2], 'sellerId' | 'createdAt'>,
  ) => {
    clock.hoursAgo(hoursAgo);
    return insertListing(
      db,
      deps.storage,
      { ...item, sellerId: id(seller), createdAt: now() },
      deps.photos,
    );
  };

  const phone = await extraListing('vikram', 120, {
    category: 'electronics',
    title: 'Phone, sealed box, today only',
    description: 'Brand new and sealed. Send the full amount to my UPI first and I will deliver.',
    rupees: 9000,
    condition: 'NEW',
    location: 'I will message you',
  });
  clock.hoursAgo(110);
  await report('rohan', { listing: phone }, 'SCAM', 'Asks for UPI payment before meeting.');
  await report('diya', { user: 'vikram' }, 'SCAM', 'Asked me to pay outside the site.');
  // Same writes as ModerationService, which also ends sessions nobody here has.
  clock.hoursAgo(100);
  const resolved = { status: 'RESOLVED', resolvedAt: now(), resolvedById: id('admin') } as const;
  await db.listing.update({
    where: { id: phone },
    data: { hiddenAt: now(), hiddenReason: 'Asks buyers to pay outside escrow' },
  });
  await db.user.update({
    where: { id: id('vikram') },
    data: { bannedAt: now(), banReason: 'Asked buyers to pay outside escrow' },
  });
  await db.report.updateMany({
    where: { OR: [{ listingId: phone }, { targetUserId: id('vikram') }] },
    data: resolved,
  });

  const assignments = await extraListing('neha', 30, {
    category: 'notes',
    title: 'I will write your lab report',
    description: 'Any subject, two-day turnaround. Share your data and I will do the rest.',
    rupees: 300,
    condition: 'NEW',
    location: 'Library',
  });
  clock.hoursAgo(14);
  await report(
    'kabir',
    { listing: assignments },
    'PROHIBITED_ITEM',
    'This is paid coursework, not something second-hand.',
  );
  clock.hoursAgo(12);
  await report('ishita', { user: 'neha' }, 'SPAM', 'Sent me the same offer three times.');

  // Anything older than two days has been seen, so the bell shows recent news only.
  await db.notification.updateMany({
    where: { readAt: null, createdAt: { lt: new Date(Date.now() - 48 * 3_600_000) } },
    data: { readAt: new Date(Date.now() - 47 * 3_600_000) },
  });

  const byStatus = await db.order.groupBy({ by: ['status'], _count: true });
  return {
    emails: Object.fromEntries([...people.keys()].map((p) => [p, emailOf(p)])) as Record<
      Person,
      string
    >,
    orders: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
    listings: await db.listing.count(),
    reviews: await db.review.count(),
    messages: await db.message.count(),
    openReports: await db.report.count({ where: { status: 'OPEN' } }),
  };
}
