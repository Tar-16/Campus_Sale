import { z } from 'zod';

/**
 * Free text from a request: trimmed, length-limited and storable.
 *
 * Postgres `text` cannot hold a NUL character, so without the last check a
 * crafted `\u0000` would pass validation and surface as a 500 from the database.
 */
export const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !s.includes('\u0000'), 'text must not contain NUL characters');
