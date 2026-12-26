import { createHash } from 'node:crypto';
import type { AxiosInstance } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { CloudinaryFileStorage } from './cloudinary-file-storage.js';

const sha1 = (text: string) => createHash('sha1').update(text).digest('hex');

function build() {
  const post = vi.fn(async () => ({ data: {} }));
  const get = vi.fn(async () => ({ data: new Uint8Array([1, 2, 3]).buffer }));
  const storage = new CloudinaryFileStorage({
    cloudName: 'demo',
    apiKey: 'key-1',
    apiSecret: 'the-secret',
    folder: '/vouchline',
    client: { post, get } as unknown as AxiosInstance,
    now: () => 1_700_000_000,
  });
  return { storage, post, get };
}

describe('the Cloudinary file store', () => {
  it('stores a file privately under the configured folder, with a signed request', async () => {
    const { storage, post } = build();
    const key = await storage.save({ bytes: Buffer.from('data'), extension: 'pdf' });
    expect(key).toMatch(/^vouchline\/[0-9a-f-]{36}\.pdf$/);
    const [url, form] = post.mock.calls[0] as unknown as [string, FormData];
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/raw/upload');
    expect(form.get('type')).toBe('authenticated');
    expect(form.get('public_id')).toBe(key);
    expect(form.get('api_key')).toBe('key-1');
    expect(form.get('signature')).toBe(sha1(`public_id=${key}&timestamp=1700000000&type=authenticated` + 'the-secret'));
  });

  it('never sends the secret', async () => {
    const { storage, post } = build();
    await storage.save({ bytes: Buffer.from('data'), extension: 'png' });
    const form = (post.mock.calls[0] as unknown as [string, FormData])[1];
    expect([...form.values()].map(String).join(' ')).not.toContain('the-secret');
  });

  it('reads a file through a signed download request', async () => {
    const { storage, get } = build();
    const bytes = await storage.read('vouchline/abc.pdf');
    expect([...bytes]).toEqual([1, 2, 3]);
    const [url, config] = get.mock.calls[0] as unknown as [string, { params: Record<string, string> }];
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/raw/download');
    expect(config.params.signature).toBe(sha1('public_id=vouchline/abc.pdf&timestamp=1700000000&type=authenticated' + 'the-secret'));
  });

  it('removes a file with a signed request', async () => {
    const { storage, post } = build();
    await storage.remove('vouchline/abc.pdf');
    const [url, body] = post.mock.calls[0] as unknown as [string, URLSearchParams];
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/raw/destroy');
    expect(body.get('public_id')).toBe('vouchline/abc.pdf');
  });
});
