import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { EvidenceFileType } from '../entities/file-storage/evidence-file-type.enum.js';
import { inspectEvidence } from './evidence-inspector.js';
import { MAX_EVIDENCE_BYTES, TARGET_IMAGE_BYTES } from './file-storage.constants.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

/** A busy picture, so its PNG is far above the target and it has to be shrunk. */
async function bigPng(): Promise<Buffer> {
  const width = 1600;
  const height = 1100;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 3;
      pixels[at] = (x * 3 + y) & 255;
      pixels[at + 1] = (x ^ y) & 255;
      pixels[at + 2] = ((x * y) >> 4) & 255;
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

describe('evidence files (README sec. 7, backend.md 6.3)', () => {
  it('accepts a PDF as it is, whatever its name', async () => {
    const result = await inspectEvidence(PDF);
    expect(result.contentType).toBe(EvidenceFileType.Pdf);
    expect(result.extension).toBe('pdf');
    expect(result.bytes).toBe(PDF);
  });

  it('decides the type from the content: text pretending to be a file is refused', async () => {
    await expect(inspectEvidence(Buffer.from('MZ not really a picture, just text'))).rejects.toThrow(/Only PDF, JPEG and PNG/);
  });

  it('refuses an empty file and one over 10 MB', async () => {
    await expect(inspectEvidence(Buffer.alloc(0))).rejects.toThrow(/empty/);
    await expect(inspectEvidence(Buffer.concat([PDF, Buffer.alloc(MAX_EVIDENCE_BYTES)]))).rejects.toThrow(/10 MB/);
  });

  it('keeps a small image untouched', async () => {
    const small = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#336699' } }).png().toBuffer();
    const result = await inspectEvidence(small);
    expect(result.contentType).toBe(EvidenceFileType.Png);
    expect(result.bytes).toBe(small);
  });

  it('shrinks a large photo to about 250KB as a JPEG', async () => {
    const original = await bigPng();
    expect(original.length).toBeGreaterThan(TARGET_IMAGE_BYTES * 2);
    const result = await inspectEvidence(original);
    expect(result.contentType).toBe(EvidenceFileType.Jpeg);
    expect(result.extension).toBe('jpg');
    expect(result.bytes.length).toBeLessThan(original.length);
    expect(result.bytes.length).toBeLessThanOrEqual(TARGET_IMAGE_BYTES * 1.5);
    expect((await sharp(result.bytes).metadata()).format).toBe('jpeg');
  });
});
