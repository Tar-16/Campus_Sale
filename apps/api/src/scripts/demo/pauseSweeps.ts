import pg from 'pg';
import { SWEEP_PAUSE_LOCK } from '../../orders/sweepPause.js';

/**
 * Makes every API on this database skip its order sweeps until the returned
 * function is called, or this process ends. The lock belongs to a connection, so
 * it gets one of its own: Prisma's pool may use a different one for each query.
 */
export async function pauseSweeps(
  databaseUrl: string,
  waitMs = 10_000,
): Promise<() => Promise<void>> {
  const client = new pg.Client({ connectionString: databaseUrl, keepAlive: true });
  // Without a listener, a dropped connection would end the process with a stack trace.
  client.on('error', (e: Error) =>
    console.error(
      `Lost the connection that pauses the API's order sweeps (${e.message}). If this run fails, run it again.`,
    ),
  );
  await client.connect();
  try {
    // A sweep holds it only for an instant, so a long wait means another reset.
    await client.query(`SET lock_timeout = ${Math.trunc(waitMs)}`);
    await client.query('SELECT pg_advisory_lock($1::bigint)', [SWEEP_PAUSE_LOCK]);
  } catch (e) {
    await client.end();
    if ((e as { code?: string }).code === '55P03') {
      throw new Error('Another demo:reset is running on this database. Nothing was erased.', {
        cause: e,
      });
    }
    throw e;
  }
  return () => client.end();
}
