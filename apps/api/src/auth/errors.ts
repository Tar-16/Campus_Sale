/** An expected, client-facing auth failure. `code` is stable and machine-readable. */
export class AuthError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}
