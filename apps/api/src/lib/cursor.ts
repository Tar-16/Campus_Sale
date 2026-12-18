import { z } from 'zod';
import { badRequest } from './httpError.js';

// Keyset-paging cursors for lists ordered by (created_at DESC, id DESC): the
// last row's position, base64url JSON. Clients treat it as opaque, but it comes
// back from them, so it is validated like any other input before it reaches a
// query.

const cursorSchema = z.object({ t: z.iso.datetime(), id: z.uuid() });

export const encodeCursor = (createdAt: Date, id: string) =>
  Buffer.from(JSON.stringify({ t: createdAt.toISOString(), id })).toString('base64url');

export function decodeCursor(raw: string): { t: Date; id: string } {
  try {
    const c = cursorSchema.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    return { t: new Date(c.t), id: c.id };
  } catch {
    throw badRequest('invalid_cursor');
  }
}
