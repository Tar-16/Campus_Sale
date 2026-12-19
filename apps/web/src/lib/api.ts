import { API_URL } from './config';
import type {
  Category,
  Listing,
  ListingCondition,
  ListingImage,
  ListingSort,
  ListingSummary,
} from './listings';
import type { Order, OrderEvent, OrderTab, PaymentMode } from './orders';
import type {
  AppliedPayment,
  CheckoutResult,
  Dispute,
  Earnings,
  MockCheckout,
  OpenedPayment,
} from './payments';
import type {
  AdminReport,
  AppNotification,
  Conversation,
  Message,
  ModerationState,
  Rating,
  ReportReason,
  Review,
} from './trust';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: 'STUDENT' | 'ADMIN';
}

/** The seeded accounts a public demo lets anyone use. */
export type DemoRole = 'buyer' | 'seller' | 'admin';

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
  /** Sent as multipart form data; the browser sets the boundary header itself. */
  form?: FormData;
  /** Internal: set once a request has already been retried after a refresh. */
  retried?: boolean;
}

/** Everything the browse page can ask for. Prices are paise, as in the API. */
export interface ListingQuery {
  q?: string;
  category?: string;
  minPricePaise?: number;
  maxPricePaise?: number;
  conditions?: ListingCondition[];
  cashOnly?: boolean;
  sort?: ListingSort;
  cursor?: string;
  limit?: number;
}

/** The fields a seller fills in. Absent keys are left unchanged on an edit. */
export interface ListingInput {
  title?: string;
  description?: string;
  pricePaise?: number;
  categorySlug?: string;
  condition?: ListingCondition;
  location?: string;
  sellBy?: string | null;
  cashEnabled?: boolean;
  acceptCashDisclaimer?: boolean;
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

  /** The current access token, for the chat socket's handshake. */
  getAccessToken() {
    return this.accessToken;
  }

  /**
   * An admin banned this account: the API answers 403 `account_banned` on every
   * call. End the session here so the app drops to the login page.
   */
  endBannedSession() {
    this.accessToken = null;
    this.emitSignedOut();
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { json, form, retried, headers, ...rest } = options;
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...rest,
      // Sends and accepts the refresh cookie; the API allows this one origin.
      credentials: 'include',
      headers: {
        // FormData sets its own Content-Type, including the multipart boundary;
        // setting it here would produce a body the server cannot parse.
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
        ...headers,
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      ...(form === undefined ? {} : { body: form }),
    });

    // One retry, and never for the refresh call itself, so a dead session cannot
    // loop.
    if (res.status === 401 && !retried && path !== '/auth/refresh') {
      const token = await this.refresh();
      if (token) return this.request<T>(path, { ...options, retried: true });
    }

    if (res.status === 204) return undefined as T;

    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 403 && body['error'] === 'account_banned') this.endBannedSession();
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

  /** Public settings, readable before signing in. */
  config() {
    return this.request<{ demoMode: boolean }>('/config');
  }

  /** Demo mode only: the API has no such route otherwise. */
  demoLogin(role: DemoRole) {
    return this.request<{ accessToken: string; user: PublicUser }>('/auth/demo-login', {
      method: 'POST',
      json: { role },
    });
  }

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

  // --- Listings --------------------------------------------------------------

  categories() {
    return this.request<{ categories: Category[] }>('/categories');
  }

  listings(query: ListingQuery = {}) {
    const params = new URLSearchParams();
    if (query.q) params.set('q', query.q);
    if (query.category) params.set('category', query.category);
    if (query.minPricePaise !== undefined) params.set('minPrice', String(query.minPricePaise));
    if (query.maxPricePaise !== undefined) params.set('maxPrice', String(query.maxPricePaise));
    // Repeated rather than comma-joined: the API reads ?condition=NEW&condition=GOOD.
    for (const c of query.conditions ?? []) params.append('condition', c);
    if (query.cashOnly) params.set('cashOnly', 'true');
    if (query.sort) params.set('sort', query.sort);
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    const qs = params.toString();
    return this.request<{ items: ListingSummary[]; nextCursor: string | null }>(
      `/listings${qs ? `?${qs}` : ''}`,
    );
  }

  myListings() {
    return this.request<{ items: Listing[] }>('/listings/mine');
  }

  listing(id: string) {
    return this.request<{ listing: Listing }>(`/listings/${id}`);
  }

  createListing(input: ListingInput) {
    return this.request<{ listing: Listing }>('/listings', { method: 'POST', json: input });
  }

  updateListing(id: string, input: ListingInput) {
    return this.request<{ listing: Listing }>(`/listings/${id}`, { method: 'PATCH', json: input });
  }

  withdrawListing(id: string) {
    return this.request<void>(`/listings/${id}`, { method: 'DELETE' });
  }

  uploadListingImages(id: string, files: File[]) {
    const form = new FormData();
    for (const file of files) form.append('images', file);
    return this.request<{ images: ListingImage[] }>(`/listings/${id}/images`, {
      method: 'POST',
      form,
    });
  }

  deleteListingImage(listingId: string, imageId: string) {
    return this.request<void>(`/listings/${listingId}/images/${imageId}`, { method: 'DELETE' });
  }

  // --- Wishlist --------------------------------------------------------------

  wishlist() {
    return this.request<{ items: { savedAt: string; listing: Listing }[] }>('/wishlist');
  }

  addToWishlist(listingId: string) {
    return this.request<void>(`/wishlist/${listingId}`, { method: 'PUT' });
  }

  removeFromWishlist(listingId: string) {
    return this.request<void>(`/wishlist/${listingId}`, { method: 'DELETE' });
  }

  // --- Orders ----------------------------------------------------------------

  createOrder(input: {
    listingId: string;
    paymentMode: PaymentMode;
    acceptCashDisclaimer?: boolean;
  }) {
    return this.request<{ order: Order }>('/orders', { method: 'POST', json: input });
  }

  orders(tab: OrderTab) {
    return this.request<{ items: Order[] }>(`/orders?role=${tab}`);
  }

  order(id: string) {
    return this.request<{ order: Order }>(`/orders/${id}`);
  }

  orderEvent(id: string, event: OrderEvent) {
    return this.request<{ order: Order }>(`/orders/${id}/events`, {
      method: 'POST',
      json: { event },
    });
  }

  // --- Payments --------------------------------------------------------------

  /**
   * Opens a payment attempt. `idempotencyKey` names the attempt: sending the
   * same key again (a double click, a retry) returns the same checkout.
   */
  openPayment(orderId: string, idempotencyKey: string) {
    return this.request<OpenedPayment>(`/payments/${orderId}`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
    });
  }

  /** Hands the provider's signed checkout result to the API, which verifies it. */
  submitCheckoutResult(result: CheckoutResult) {
    return this.request<AppliedPayment>('/payments/checkout-result', {
      method: 'POST',
      json: { result },
    });
  }

  /** The mock provider's hosted page: what it shows. */
  mockCheckout(providerPaymentId: string) {
    return this.request<{ payment: MockCheckout }>(`/mock-gateway/payments/${providerPaymentId}`);
  }

  /** The mock provider's hosted page: the buyer pressed a button. */
  completeMockCheckout(providerPaymentId: string, outcome: 'success' | 'failure') {
    return this.request<{ result: CheckoutResult }>(
      `/mock-gateway/payments/${providerPaymentId}/complete`,
      { method: 'POST', json: { outcome } },
    );
  }

  // --- Escrow ----------------------------------------------------------------

  /** Buyer: a new handover code. Replaces any code shown before. */
  issueHandoverCode(orderId: string) {
    return this.request<{ code: string; maxAttempts: number }>(`/orders/${orderId}/handover-code`, {
      method: 'POST',
    });
  }

  /** Seller: the buyer's code, to complete the order and release the funds. */
  submitHandoverCode(orderId: string, code: string) {
    return this.request<{ order: Order }>(`/orders/${orderId}/handover`, {
      method: 'POST',
      json: { code },
    });
  }

  raiseDispute(orderId: string, reason: string) {
    return this.request<{ order: Order }>(`/orders/${orderId}/dispute`, {
      method: 'POST',
      json: { reason },
    });
  }

  earnings() {
    return this.request<Earnings>('/earnings');
  }

  adminDisputes() {
    return this.request<{ items: Dispute[] }>('/admin/disputes');
  }

  resolveDispute(orderId: string, decision: 'refund' | 'release', note: string) {
    return this.request<{ order: Order }>(`/admin/disputes/${orderId}/resolve`, {
      method: 'POST',
      json: { decision, note },
    });
  }

  // --- Chat ------------------------------------------------------------------

  conversations() {
    return this.request<{ items: Conversation[] }>('/conversations');
  }

  conversation(id: string) {
    return this.request<{ conversation: Conversation }>(`/conversations/${id}`);
  }

  /** "Message seller": finds or starts the buyer's conversation about a listing. */
  openListingConversation(listingId: string) {
    return this.request<{ conversation: Conversation }>(`/conversations/listing/${listingId}`, {
      method: 'POST',
    });
  }

  openOrderConversation(orderId: string) {
    return this.request<{ conversation: Conversation }>(`/conversations/order/${orderId}`, {
      method: 'POST',
    });
  }

  /** Newest first. */
  messages(conversationId: string, cursor?: string) {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.request<{ items: Message[]; nextCursor: string | null }>(
      `/conversations/${conversationId}/messages${qs}`,
    );
  }

  /** The REST fallback when the socket is down. */
  sendMessage(conversationId: string, body: string) {
    return this.request<{ message: Message }>(`/conversations/${conversationId}/messages`, {
      method: 'POST',
      json: { body },
    });
  }

  markConversationRead(conversationId: string) {
    return this.request<void>(`/conversations/${conversationId}/read`, { method: 'POST' });
  }

  // --- Notifications ---------------------------------------------------------

  notifications(cursor?: string) {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.request<{ items: AppNotification[]; nextCursor: string | null }>(
      `/notifications${qs}`,
    );
  }

  unreadNotificationCount() {
    return this.request<{ count: number }>('/notifications/unread-count');
  }

  markNotificationRead(id: string) {
    return this.request<void>(`/notifications/${id}/read`, { method: 'POST' });
  }

  markAllNotificationsRead() {
    return this.request<void>('/notifications/read-all', { method: 'POST' });
  }

  // --- Reviews and profiles --------------------------------------------------

  orderReviews(orderId: string) {
    return this.request<{ items: Review[]; canReview: boolean }>(`/orders/${orderId}/reviews`);
  }

  submitReview(orderId: string, input: { rating: number; text: string }) {
    return this.request<{ review: Review }>(`/orders/${orderId}/reviews`, {
      method: 'POST',
      json: input,
    });
  }

  profile(userId: string) {
    return this.request<{
      user: { id: string; name: string; memberSince: string; banned?: boolean };
      sellerRating: Rating;
      reviews: Review[];
      listings: Listing[];
    }>(`/users/${userId}`);
  }

  // --- Reports and moderation ------------------------------------------------

  report(input: {
    targetType: 'LISTING' | 'USER';
    targetId: string;
    reason: ReportReason;
    details: string;
  }) {
    return this.request<{ report: { id: string; status: string } }>('/reports', {
      method: 'POST',
      json: input,
    });
  }

  adminReports(status: 'OPEN' | 'RESOLVED' | 'DISMISSED' = 'OPEN') {
    return this.request<{ items: AdminReport[] }>(`/admin/reports?status=${status}`);
  }

  moderationState() {
    return this.request<ModerationState>('/admin/moderation');
  }

  dismissReport(reportId: string) {
    return this.request<void>(`/admin/reports/${reportId}/dismiss`, { method: 'POST' });
  }

  hideListing(listingId: string, reason: string) {
    return this.request<void>(`/admin/listings/${listingId}/hide`, {
      method: 'POST',
      json: { reason },
    });
  }

  restoreListing(listingId: string) {
    return this.request<void>(`/admin/listings/${listingId}/restore`, { method: 'POST' });
  }

  banUser(userId: string, reason: string) {
    return this.request<void>(`/admin/users/${userId}/ban`, { method: 'POST', json: { reason } });
  }

  unbanUser(userId: string) {
    return this.request<void>(`/admin/users/${userId}/unban`, { method: 'POST' });
  }
}

export const api = new ApiClient();
