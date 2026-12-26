import { randomUUID } from 'node:crypto';
import type { FileStorage } from '../../src/entities/file-storage/file-storage.interface.js';

/** Stands in for the file store in tests: keeps files in memory and sends nothing anywhere. */
export class MemoryFileStorage implements FileStorage {
  readonly files = new Map<string, Buffer>();

  async save({ bytes, extension }: { bytes: Buffer; extension: string }): Promise<string> {
    const key = `test/${randomUUID()}.${extension}`;
    this.files.set(key, bytes);
    return key;
  }

  async read(storageKey: string): Promise<Buffer> {
    const bytes = this.files.get(storageKey);
    if (!bytes) throw new Error(`No stored file ${storageKey}.`);
    return bytes;
  }

  async remove(storageKey: string): Promise<void> {
    this.files.delete(storageKey);
  }
}
