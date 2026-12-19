const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Connection-string parameters that make the driver ignore the host in the URL. */
const HOST_OVERRIDES = ['host', 'hostaddr', 'service'];

export interface ResetTarget {
  host: string;
  port: string;
  database: string;
  remote: boolean;
}

/**
 * Throws unless demo:reset may erase the database in DATABASE_URL: a Postgres on
 * this machine, or any other one when ALLOW_REMOTE_RESET is exactly "true". The
 * script drops the whole schema, so anything that cannot be read with certainty
 * is refused, and the override relaxes only the host check.
 *
 * It cannot see through an SSH tunnel or port-forward, which also looks like
 * localhost; that is why the script prints the database it is about to reset.
 */
export function assertResetAllowed(env: Record<string, string | undefined>): ResetTarget {
  const url = env['DATABASE_URL'];
  const refuse = (why: string): never => {
    throw new Error(`demo:reset refuses to run: ${why}. It erases the whole database.`);
  };

  if (env['NODE_ENV'] === 'production') refuse('NODE_ENV is production');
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
  if (!host) refuse('DATABASE_URL names no host');
  if (host.includes(',')) refuse('DATABASE_URL names several hosts');
  const remote = !LOCAL_HOSTS.includes(host);
  if (remote && env['ALLOW_REMOTE_RESET'] !== 'true') {
    refuse(`DATABASE_URL points at "${host}", not localhost, and ALLOW_REMOTE_RESET is not "true"`);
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
  return { host, port: parsed.port || '5432', database, remote };
}
