/**
 * Where listing images live.
 *
 * The one-day build writes to local disk (LocalDiskStorage); a hosted build
 * swaps in Cloudinary or S3 (docs/DEFERRED.md) without touching the listings
 * code. That is only true if nothing above this interface knows about paths or
 * URLs, so:
 *
 *  - callers hold a KEY, never a URL or a filesystem path. `listing_images.storage_key`
 *    stores the key, and the public URL is derived at read time by `publicUrl`,
 *    so moving buckets never requires rewriting rows;
 *  - keys are opaque to callers: only the provider knows how to turn one into a
 *    location.
 */
export interface StoredObject {
  key: string;
  sizeBytes: number;
  contentType: string;
}

export interface StorageProvider {
  /** Stores bytes under a provider-chosen key derived from `prefix` and `extension`. */
  put(input: {
    prefix: string;
    extension: string;
    contentType: string;
    body: Buffer;
  }): Promise<StoredObject>;

  /** Removes an object. Missing keys resolve silently: deletion is idempotent. */
  delete(key: string): Promise<void>;

  /** Absolute or app-relative URL a browser can load the object from. */
  publicUrl(key: string): string;
}
