import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import type { StorageProvider, StoredObject } from './provider.js';

/**
 * Stores objects as files under one root directory, served back by the API's
 * static handler at `urlPrefix`.
 *
 * The root is outside the source tree and git-ignored (see .gitignore): uploads
 * are user data, not code, and a repository that accumulates strangers' photos
 * is a mistake that is tedious to undo.
 */
export class LocalDiskStorage implements StorageProvider {
  constructor(
    private readonly root: string,
    private readonly urlPrefix: string,
  ) {}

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
    // The caller supplies the prefix (a listing id), never the filename: the
    // random name means an upload can neither overwrite another object nor be
    // guessed from the listing id alone.
    const key = `${prefix}/${randomUUID()}.${extension}`;
    const path = this.resolve(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
    return { key, sizeBytes: body.byteLength, contentType };
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }

  publicUrl(key: string): string {
    return `${this.urlPrefix}/${key}`;
  }

  /**
   * Key -> absolute path, refusing anything that escapes the root.
   *
   * Keys are built by `put` today, so traversal is not reachable from a request;
   * the check is here because that is one refactor away from being untrue, and a
   * path-traversal write is not a bug worth discovering in production.
   */
  private resolve(key: string): string {
    const path = normalize(join(this.root, key));
    if (path !== this.root && !path.startsWith(this.root + sep)) {
      throw new Error(`storage key escapes the root: ${key}`);
    }
    return path;
  }
}
