import pg from 'pg';

// Creates the end-to-end database if it is missing. Everything in it is erased
// on each run, so the name has to say that is what it is for.

const url = new URL(process.env.DATABASE_URL ?? '');
const name = url.pathname.slice(1);
if (!/^\w+_e2e$/.test(name)) {
  throw new Error(`The end-to-end database is erased on every run; "${name}" must end in _e2e.`);
}

url.pathname = '/postgres';
const client = new pg.Client({ connectionString: url.href });
await client.connect();
try {
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  // The name is only word characters (checked above), so it needs no escaping.
  if (!rowCount) await client.query(`CREATE DATABASE "${name}"`);
} finally {
  await client.end();
}
