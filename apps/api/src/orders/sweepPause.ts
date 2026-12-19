import type { Db } from '../db.js';

// demo:reset writes orders with the clock set back. Until it has moved one on,
// that order looks overdue, and a running API's sweep would time it out halfway
// through. So the script holds this Postgres advisory lock (see
// scripts/demo/pauseSweeps.ts), and a sweep that finds it held skips its turn.

/** Any number nothing else locks on in this database. */
export const SWEEP_PAUSE_LOCK = 7_402_601;

/** True while demo:reset is rebuilding the database. */
export async function sweepsPaused(db: Db): Promise<boolean> {
  // Shared, so that several APIs never look like a reset to each other. It is
  // released as soon as this statement ends.
  const [row] = await db.$queryRaw<{ free: boolean }[]>`
    SELECT pg_try_advisory_xact_lock_shared(${SWEEP_PAUSE_LOCK}::bigint) AS "free"`;
  return !row!.free;
}
