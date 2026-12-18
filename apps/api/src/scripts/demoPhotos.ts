import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Which pictures the demo listings get. Only the seed scripts read DEMO_PHOTOS,
// so it lives here and not in the server's config.

const MODES = ['real', 'generated'] as const;
export type DemoPhotos = (typeof MODES)[number];

/** Photographs bundled with the repo. Sources and photographers: docs/CREDITS.md. */
export const DEMO_PHOTO_DIR = fileURLToPath(new URL('./assets/', import.meta.url));

/** `real` (the default) uses the photographs, `generated` the plain coloured tiles. */
export function demoPhotosFromEnv(env: NodeJS.ProcessEnv = process.env): DemoPhotos {
  const value = env.DEMO_PHOTOS || 'real';
  const mode = MODES.find((m) => m === value);
  if (!mode) throw new Error(`DEMO_PHOTOS must be ${MODES.join(' or ')}, not "${value}".`);
  return mode;
}

export function readDemoPhoto(file: string): Buffer {
  return readFileSync(`${DEMO_PHOTO_DIR}${file}`);
}
