/** What the app asks of any file store. Each vendor is an adapter behind this contract (CLAUDE.md sec. 5.3). */
export interface FileStorage {
  /** Stores the bytes privately and returns the key that finds them again. */
  save(input: { bytes: Buffer; extension: string }): Promise<string>;
  /** The stored bytes. Throws when the key is unknown. */
  read(storageKey: string): Promise<Buffer>;
  /** Removes a stored file. Removing one that is already gone is not an error. */
  remove(storageKey: string): Promise<void>;
}
