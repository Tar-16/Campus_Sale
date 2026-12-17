/**
 * An expected, client-facing failure.
 *
 * `code` is a stable machine-readable string (never a sentence): the frontend
 * switches on it, so changing one is a breaking API change while changing the
 * English around it is not. The app's single error handler turns these into
 * `{ error: code, ...extra }` with the given status; anything else becomes a 500.
 */
export class HttpError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = new.target.name;
  }
}

export const notFound = (code = 'not_found') => new HttpError(code, 404);
export const forbidden = (code = 'forbidden') => new HttpError(code, 403);
export const badRequest = (code = 'invalid_request', extra?: Record<string, unknown>) =>
  new HttpError(code, 400, extra);
export const conflict = (code: string, extra?: Record<string, unknown>) =>
  new HttpError(code, 409, extra);
