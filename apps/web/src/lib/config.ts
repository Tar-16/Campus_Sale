/** Base URL of the API. Set VITE_API_URL in .env; falls back to the dev default. */
export const API_URL =
  (import.meta.env['VITE_API_URL'] as string | undefined) ?? 'http://localhost:4000';
