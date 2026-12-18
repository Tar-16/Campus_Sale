import type { Db } from '../../db.js';

/** A settable clock, so a month of history can be played through the real services. */
export class SimulatedClock {
  private at = new Date();
  /** Each reading is a second later, so rows written in turn also sort in turn. */
  readonly now = () => {
    this.at = new Date(this.at.getTime() + 1_000);
    return this.at;
  };

  hoursAgo(hours: number) {
    this.at = new Date(Date.now() - hours * 3_600_000);
  }
}

const HAS_UPDATED_AT = ['User', 'Listing', 'Order', 'Payment'];

type Row = Record<string, unknown>;

/**
 * A database client whose new rows are dated by `clock` instead of the wall
 * clock. The services take `now` for the decisions they make, but leave
 * created_at to the database, and audit and ledger rows can never be corrected
 * afterwards (they are append-only), so the date has to be right on insert.
 */
export function backdated(db: Db, clock: SimulatedClock): Db {
  const stamp = (model: string, row: Row): Row => ({
    ...(model === 'WebhookEvent' ? { receivedAt: clock.now() } : { createdAt: clock.now() }),
    ...(HAS_UPDATED_AT.includes(model) ? { updatedAt: clock.now() } : {}),
    ...row,
  });
  const stampAll = (model: string, data: unknown) =>
    Array.isArray(data) ? data.map((r: Row) => stamp(model, r)) : stamp(model, data as Row);

  const extended = db.$extends({
    query: {
      $allModels: {
        create({ model, args, query }) {
          // HandoverCode has no created_at; nothing else lacks one.
          if (model === 'HandoverCode' || model === 'Category') return query(args);
          return query({ ...args, data: stamp(model, args.data as Row) } as typeof args);
        },
        createManyAndReturn({ model, args, query }) {
          return query({ ...args, data: stampAll(model, args.data) } as typeof args);
        },
        createMany({ model, args, query }) {
          return query({ ...args, data: stampAll(model, args.data) } as typeof args);
        },
        update({ model, args, query }) {
          const data = { ...(args.data as Row) };
          if (HAS_UPDATED_AT.includes(model)) data['updatedAt'] ??= clock.now();
          // A collapsed message notification is re-dated to its latest message.
          if (model === 'Notification' && 'createdAt' in data) data['createdAt'] = clock.now();
          return query({ ...args, data } as typeof args);
        },
      },
    },
  });
  // Query extensions change behaviour, not the methods the services call.
  return extended as unknown as Db;
}
