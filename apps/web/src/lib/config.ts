/**
 * Base URL of the API. Set VITE_API_URL in .env; falls back to the dev default.
 * On Vercel it is /api, which vercel.ts forwards to the real one, so the refresh
 * cookie belongs to the web app's own site.
 */
export const API_URL =
  (import.meta.env['VITE_API_URL'] as string | undefined) ?? 'http://localhost:4000';

/**
 * Where the chat socket connects: the API's own URL, also when requests go
 * through a proxy (VITE_SOCKET_URL). It needs no cookie, since the socket signs in
 * with the access token.
 */
export const SOCKET_URL = (import.meta.env['VITE_SOCKET_URL'] as string | undefined) || API_URL;
