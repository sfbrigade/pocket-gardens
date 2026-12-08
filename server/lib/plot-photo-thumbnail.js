import pLimit from 'p-limit';
import sharp from 'sharp';
import s3 from '#lib/s3.js';
import { maxPhotoBytes } from '#lib/upload-policy.js';

const generate = pLimit(4);
const cachedThumbnails = new Map();
const pendingThumbnails = new Map();

export function plotPhotoThumbnail (assetPath) {
  const cached = cachedThumbnails.get(assetPath);
  if (cached) {
    cachedThumbnails.delete(assetPath);
    cachedThumbnails.set(assetPath, cached);
    return cached;
  }
  if (pendingThumbnails.has(assetPath)) return pendingThumbnails.get(assetPath);

  const pending = generate(async () => {
    const original = await s3.readObjectBytes(assetPath, maxPhotoBytes);
    if (!original) return null;

    let thumbnail;
    try {
      thumbnail = await sharp(original, { limitInputPixels: 64_000_000 })
        .autoOrient()
        .resize(160, 160, { withoutEnlargement: true })
        .webp({ quality: 72 })
        .toBuffer();
    } catch {
      return null;
    }
    if (cachedThumbnails.size >= 256) cachedThumbnails.delete(cachedThumbnails.keys().next().value);
    cachedThumbnails.set(assetPath, thumbnail);
    return thumbnail;
  }).finally(() => pendingThumbnails.delete(assetPath));

  pendingThumbnails.set(assetPath, pending);
  return pending;
}
