import { randomUUID } from 'node:crypto';
import type { StorageProvider, StoredObject } from './provider.js';

/** In-process StorageProvider for tests: no disk, no cleanup. */
export class MemoryStorage implements StorageProvider {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  async put({
    prefix,
    extension,
    contentType,
    body,
  }: {
    prefix: string;
    extension: string;
    contentType: string;
    body: Buffer;
  }): Promise<StoredObject> {
    const key = `${prefix}/${randomUUID()}.${extension}`;
    this.objects.set(key, { body, contentType });
    return { key, sizeBytes: body.byteLength, contentType };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  publicUrl(key: string): string {
    return `/uploads/${key}`;
  }
}
