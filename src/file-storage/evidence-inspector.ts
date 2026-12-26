import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { EvidenceFileType } from '../entities/file-storage/evidence-file-type.enum.js';
import { invalidInput } from '../domains/domain-errors.js';
import { IMAGE_SIDE_STEPS, JPEG_QUALITY_STEPS, MAX_EVIDENCE_BYTES, TARGET_IMAGE_BYTES } from './file-storage.constants.js';

export interface InspectedEvidence {
  bytes: Buffer;
  contentType: EvidenceFileType;
  /** Lower case, without the dot. */
  extension: string;
}

const EXTENSION: Record<EvidenceFileType, string> = {
  [EvidenceFileType.Pdf]: 'pdf',
  [EvidenceFileType.Jpeg]: 'jpg',
  [EvidenceFileType.Png]: 'png',
};

/**
 * What an uploaded file really is, decided from its bytes and never from its name or the type the browser
 * claimed (backend.md 6.3). Only PDF, JPEG and PNG up to 10 MB pass. A photo above the target size is
 * shrunk to about 250KB as a JPEG, trying gentler settings first so text stays readable (README sec. 7);
 * a PDF is stored as it is.
 */
export async function inspectEvidence(bytes: Buffer): Promise<InspectedEvidence> {
  if (bytes.length === 0) throw invalidInput('The file is empty.');
  if (bytes.length > MAX_EVIDENCE_BYTES) throw invalidInput('The file is larger than 10 MB.');
  const detected = await fileTypeFromBuffer(bytes);
  const contentType = Object.values(EvidenceFileType).find((type) => type === detected?.mime);
  if (!contentType) throw invalidInput('Only PDF, JPEG and PNG files can be uploaded.');
  if (contentType === EvidenceFileType.Pdf || bytes.length <= TARGET_IMAGE_BYTES) {
    return { bytes, contentType, extension: EXTENSION[contentType] };
  }
  return { bytes: await shrinkImage(bytes), contentType: EvidenceFileType.Jpeg, extension: EXTENSION[EvidenceFileType.Jpeg] };
}

async function shrinkImage(bytes: Buffer): Promise<Buffer> {
  let smallest: Buffer | null = null;
  try {
    for (const side of IMAGE_SIDE_STEPS) {
      for (const quality of JPEG_QUALITY_STEPS) {
        const attempt = await sharp(bytes)
          .rotate()
          .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality, mozjpeg: true })
          .toBuffer();
        if (attempt.length <= TARGET_IMAGE_BYTES) return attempt;
        if (!smallest || attempt.length < smallest.length) smallest = attempt;
      }
    }
  } catch {
    throw invalidInput('The image could not be read.');
  }
  // Very detailed images stay a little above the target rather than becoming unreadable.
  return smallest!;
}
