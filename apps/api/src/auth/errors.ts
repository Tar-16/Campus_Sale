import { HttpError } from '../lib/httpError.js';

/**
 * An expected, client-facing auth failure. `code` is stable and machine-readable.
 *
 * A subclass of HttpError purely so the app's error handler has one branch for
 * every expected failure; the distinct type is kept because the auth code throws
 * and catches it specifically (for example to clear the refresh cookie).
 */
export class AuthError extends HttpError {}
