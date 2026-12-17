import { HttpError } from '../lib/httpError.js';

/**
 * The most images one listing may have.
 *
 * Mirrored by `CHECK (position BETWEEN 0 AND 4)` in the listings invariants
 * migration. The constant is the friendly error; the CHECK is the guarantee.
 * Changing one without the other is a bug, hence this note.
 */
export const MAX_IMAGES_PER_LISTING = 5;

interface ImageType {
  mime: string;
  extension: string;
  /** Returns true when the buffer's leading bytes match this format. */
  matches: (b: Buffer) => boolean;
}

const startsWith = (b: Buffer, bytes: number[], offset = 0) =>
  b.length >= offset + bytes.length && bytes.every((byte, i) => b[offset + i] === byte);

/**
 * The formats a browser can display and a phone camera produces.
 *
 * Recognised by their magic bytes, not by the `Content-Type` the client claims:
 * the header is attacker-controlled, so trusting it would let anyone store a
 * `.jpg` that is really an HTML or SVG document and have the API serve it back
 * from our own origin. SVG is excluded for the same reason — it is a script
 * carrier, and nobody sells a textbook as a vector drawing.
 */
const TYPES: ImageType[] = [
  { mime: 'image/jpeg', extension: 'jpg', matches: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  {
    mime: 'image/png',
    extension: 'png',
    matches: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    mime: 'image/webp',
    extension: 'webp',
    // "RIFF" .... "WEBP"
    matches: (b) =>
      startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8),
  },
];

export const ALLOWED_IMAGE_MIME_TYPES = TYPES.map((t) => t.mime);

/**
 * Identifies an upload by its content, or rejects it.
 *
 * `claimedMime` is only used to fail fast with a clearer message; the verdict
 * always comes from the bytes.
 */
export function detectImageType(body: Buffer, claimedMime?: string): ImageType {
  const detected = TYPES.find((t) => t.matches(body));
  if (!detected) {
    throw new HttpError('unsupported_image_type', 400, {
      allowed: ALLOWED_IMAGE_MIME_TYPES,
      claimed: claimedMime,
    });
  }
  return detected;
}
