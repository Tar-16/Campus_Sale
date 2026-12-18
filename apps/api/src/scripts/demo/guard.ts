const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Connection-string parameters that make the driver ignore the host in the URL. */
const HOST_OVERRIDES = ['host', 'hostaddr', 'service'];

/**
 * Throws unless `url` points at a Postgres on this machine. demo:reset drops
 * the whole schema, so anything it cannot positively read as local is refused.
 *
 * It cannot see through an SSH tunnel or port-forward, which also looks like
 * localhost; that is why the script prints the database it is about to reset.
 */
export function assertLocalDatabase(
  url: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): { host: string; port: string; database: string } {
  const refuse = (why: string): never => {
    throw new Error(`demo:reset refuses to run: ${why}. It erases the whole database.`);
  };

  if (nodeEnv === 'production') refuse('NODE_ENV is production');
  if (!url) return refuse('DATABASE_URL is not set');

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return refuse('DATABASE_URL is not a valid URL');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    refuse('DATABASE_URL is not a postgresql:// URL');
  }
  const host = parsed.hostname.toLowerCase();
  if (!LOCAL_HOSTS.includes(host)) {
    refuse(`DATABASE_URL points at "${host || '(no host)'}", not localhost`);
  }
  for (const name of parsed.searchParams.keys()) {
    if (HOST_OVERRIDES.includes(name.toLowerCase())) {
      refuse(`DATABASE_URL has a "${name}" parameter, which can override the host`);
    }
  }
  const schema = parsed.searchParams.get('schema');
  if (schema && schema !== 'public') refuse(`DATABASE_URL uses the schema "${schema}", not public`);

  const database = decodeURIComponent(parsed.pathname.slice(1));
  if (!database) refuse('DATABASE_URL names no database');
  return { host, port: parsed.port || '5432', database };
}
