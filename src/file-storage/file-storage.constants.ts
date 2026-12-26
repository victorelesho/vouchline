/** Injection token for the file store (replaced by an in-memory one in tests). */
export const FILE_STORAGE = Symbol('FILE_STORAGE');

/** README sec. 7: 10 MB at most for each file. */
export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;

/** README sec. 7: photographs are shrunk to about this size, while text in photographed documents stays readable. */
export const TARGET_IMAGE_BYTES = 250 * 1024;

/** The longest side of a stored photo, in pixels, tried in order until the file is small enough. */
export const IMAGE_SIDE_STEPS = [2400, 2000, 1700, 1500];

/** JPEG quality tried at each side length, best first. Below the last one text starts to blur. */
export const JPEG_QUALITY_STEPS = [82, 74, 66];

export const CLOUDINARY_TIMEOUT_MS = 30_000;
