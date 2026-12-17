import { deflateSync } from 'node:zlib';

/**
 * Builds a small PNG with a vertical two-tone gradient.
 *
 * The seed script needs real image bytes so the demo exercises the actual
 * StorageProvider and the real `<img>` path rather than a special case for fake
 * data. Written by hand because pulling an image library into the dependency
 * tree to draw a rectangle would be a poor trade, and because an obviously
 * synthetic tile is more honest than stock photos of other people's bicycles.
 */
export function placeholderPng(
  width: number,
  height: number,
  top: [number, number, number],
  bottom: [number, number, number],
): Buffer {
  // Raw scanlines: each row is a filter byte (0 = none) followed by RGB pixels.
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const t = height === 1 ? 0 : y / (height - 1);
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0;
    for (let c = 0; c < 3; c++) {
      const value = Math.round(top[c]! + (bottom[c]! - top[c]!) * t);
      for (let x = 0; x < width; x++) raw[rowStart + 1 + x * 3 + c] = value;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  // bytes 10-12: compression, filter and interlace methods, all 0 (the only
  // values the PNG specification defines).

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.byteLength, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
