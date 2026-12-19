import type { StorageProvider } from './provider.js';

/** Where the web app serves the demo photos: apps/web/public/demo. */
export const DEMO_PHOTO_PREFIX = 'demo/';

/**
 * Adds the demo listings' photos to a StorageProvider.
 *
 * They are static files of the web app, not uploads, so they are still there
 * when the API loses its disk (every restart, on a free host). Rows keep a key
 * like any other image, `demo/<file>`, and only this class knows it lives on the
 * web app. Uploads cannot collide with it: their keys start with `listings/`.
 */
export class WithDemoPhotos implements StorageProvider {
  constructor(
    private readonly uploads: StorageProvider,
    private readonly webOrigin: string,
  ) {}

  put(input: Parameters<StorageProvider['put']>[0]) {
    return this.uploads.put(input);
  }

  async delete(key: string): Promise<void> {
    // Deleting the listing's image removes the row; the shared file stays.
    if (!key.startsWith(DEMO_PHOTO_PREFIX)) await this.uploads.delete(key);
  }

  publicUrl(key: string): string {
    return key.startsWith(DEMO_PHOTO_PREFIX)
      ? `${this.webOrigin}/${key}`
      : this.uploads.publicUrl(key);
  }
}
