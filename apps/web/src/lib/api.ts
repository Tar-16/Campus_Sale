import { API_URL } from './config';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: 'STUDENT' | 'ADMIN';
}

/** A failure the API reported, carrying its stable machine-readable code. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }

  /** Seconds to wait, when the API said we are going too fast. */
  get retryAfterSeconds(): number | undefined {
    const v = this.body['retryAfterSeconds'];
    return typeof v === 'number' ? v : undefined;
  }
}

/** Notified when a refresh establishes or ends a session. */
export interface SessionListener {
  onSession?: (user: PublicUser) => void;
  onSignedOut?: () => void;
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  /** Serialised as a JSON body. */
  json?: unknown;
  /** Internal: set once a request has already been retried after a refresh. */
  retried?: boolean;
}

/**
 * Talks to the API and keeps the session alive.
 *
 * The access token is held in memory only, never in localStorage, so a cross-site
 * script cannot read it; the refresh token is an httpOnly cookie the browser
 * sends on its own. When a call comes back 401, the client refreshes once and
 * replays the call. Refreshes are single-flight: several calls failing at the
 * same time share one refresh, because the API rotates the token and treats a
 * second, independent rotation of the same token as a possible replay.
 */
export class ApiClient {
  private accessToken: string | null = null;
  private refreshing: Promise<string | null> | null = null;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  private readonly listeners = new Set<SessionListener>();

  constructor(options: { baseUrl?: string; fetchImpl?: typeof fetch } = {}) {
    this.baseUrl = options.baseUrl ?? API_URL;
    // Bind, or fetch throws "Illegal invocation" when detached from window.
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
  }

  /**
   * Listen for session changes. Returns the unsubscribe function, so a React
   * effect can clean up after itself instead of reassigning callbacks.
   */
  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitSession(user: PublicUser) {
    for (const l of this.listeners) l.onSession?.(user);
  }

  private emitSignedOut() {
    for (const l of this.listeners) l.onSignedOut?.();
  }

  setAccessToken(token: string | null) {
    this.accessToken = token;
  }

  hasAccessToken() {
    return this.accessToken !== null;
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { json, retried, headers, ...rest } = options;
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...rest,
      // Sends and accepts the refresh cookie; the API allows this one origin.
      credentials: 'include',
      headers: {
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
        ...headers,
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });

    // One retry, and never for the refresh call itself, so a dead session cannot
    // loop.
    if (res.status === 401 && !retried && path !== '/auth/refresh') {
      const token = await this.refresh();
      if (token) return this.request<T>(path, { ...options, retried: true });
    }

    if (res.status === 204) return undefined as T;

    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new ApiError(
        res.status,
        typeof body['error'] === 'string' ? body['error'] : 'unknown_error',
        body,
      );
    }
    return body as T;
  }

  /** Rotate the refresh cookie for a new access token. At most one in flight. */
  refresh(): Promise<string | null> {
    this.refreshing ??= this.runRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async runRefresh(): Promise<string | null> {
    try {
      const session = await this.request<{ accessToken: string; user: PublicUser }>(
        '/auth/refresh',
        {
          method: 'POST',
        },
      );
      this.accessToken = session.accessToken;
      this.emitSession(session.user);
      return session.accessToken;
    } catch {
      // Expired, unknown, or detected as a replay: the session is over.
      this.accessToken = null;
      this.emitSignedOut();
      return null;
    }
  }

  // --- Auth endpoints --------------------------------------------------------

  requestOtp(email: string) {
    return this.request<{ ok: true }>('/auth/request-otp', { method: 'POST', json: { email } });
  }

  verifyOtp(input: { email: string; code: string; name?: string }) {
    return this.request<{ accessToken: string; user: PublicUser }>('/auth/verify-otp', {
      method: 'POST',
      json: input,
    });
  }

  async logout() {
    try {
      await this.request<void>('/auth/logout', { method: 'POST' });
    } finally {
      this.accessToken = null;
      this.emitSignedOut();
    }
  }

  me() {
    return this.request<{ user: PublicUser }>('/auth/me');
  }
}

export const api = new ApiClient();
