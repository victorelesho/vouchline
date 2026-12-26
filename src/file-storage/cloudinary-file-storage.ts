import { createHash, randomUUID } from 'node:crypto';
import axios, { type AxiosInstance } from 'axios';
import type { FileStorage } from '../entities/file-storage/file-storage.interface.js';
import { CLOUDINARY_TIMEOUT_MS } from './file-storage.constants.js';

export interface CloudinaryOptions {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  /** Starts with a slash, such as /vouchline. */
  folder: string;
  /** For tests; the real adapter builds its own. */
  client?: AxiosInstance;
  /** The current time in whole seconds since 1970, from the clock service. */
  now: () => number;
}

/** What Cloudinary calls it when a file is kept private and every download needs a signed request. */
const DELIVERY_TYPE = 'authenticated';

/**
 * Cloudinary behind the file-store contract, with direct API calls (README sec. 10). Files are `raw`
 * resources of type `authenticated`, so there is no public link: every read is a signed request made
 * by the backend. The storage key is the public id, which starts with the configured folder.
 */
export class CloudinaryFileStorage implements FileStorage {
  private readonly client: AxiosInstance;
  private readonly folder: string;
  private readonly now: () => number;

  constructor(private readonly options: CloudinaryOptions) {
    this.client = options.client ?? axios.create({ timeout: CLOUDINARY_TIMEOUT_MS });
    this.folder = options.folder.replace(/^\/+|\/+$/g, '');
    this.now = options.now;
  }

  async save({ bytes, extension }: { bytes: Buffer; extension: string }): Promise<string> {
    const publicId = `${this.folder}/${randomUUID()}.${extension}`;
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(bytes)]), `upload.${extension}`);
    for (const [name, value] of Object.entries(this.signed({ public_id: publicId, type: DELIVERY_TYPE }))) {
      form.set(name, value);
    }
    await this.client.post(this.url('upload'), form);
    return publicId;
  }

  async read(storageKey: string): Promise<Buffer> {
    const response = await this.client.get<ArrayBuffer>(this.url('download'), {
      params: this.signed({ public_id: storageKey, type: DELIVERY_TYPE }),
      responseType: 'arraybuffer',
    });
    return Buffer.from(response.data);
  }

  async remove(storageKey: string): Promise<void> {
    const form = new URLSearchParams(this.signed({ public_id: storageKey, type: DELIVERY_TYPE }));
    await this.client.post(this.url('destroy'), form);
  }

  private url(action: 'upload' | 'download' | 'destroy'): string {
    return `https://api.cloudinary.com/v1_1/${this.options.cloudName}/raw/${action}`;
  }

  /** Adds the timestamp, API key and signature. Cloudinary signs the sorted `name=value` pairs joined with `&`, then the secret (SHA-1). */
  private signed(params: Record<string, string>): Record<string, string> {
    const withTime = { ...params, timestamp: String(this.now()) };
    const toSign = Object.entries(withTime)
      .filter(([, value]) => value !== '')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, value]) => `${name}=${value}`.replace(/&/g, '%26'))
      .join('&');
    const signature = createHash('sha1').update(toSign + this.options.apiSecret).digest('hex');
    return { ...withTime, api_key: this.options.apiKey, signature };
  }
}
