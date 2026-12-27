import sharp from 'sharp';
import s3 from '#lib/s3.js';

const widths = [160, 640, 1200];
const pending = new Map();

function variantKey (key, width) {
  return `_variants/${width}/${key}.webp`;
}

export async function deletePhotoObject (key) {
  await s3.deleteObject(key);
  if (!/^(plot|plant|maintenance_record)_photos\//.test(key)) return;
  const variants = widths.map(width => variantKey(key, width));
  // Keep a resize already in progress from recreating a deleted photo.
  await Promise.allSettled(variants.map(path => pending.get(path)));
  await s3.deleteKeys(variants);
}

async function resize (key, target, width) {
  if (await s3.objectExists(target)) return target;
  const source = await s3.getObjectBuffer(key);
  const image = await sharp(source)
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
  // A garden can be archived later. Only the authorized signed response may opt into caching.
  await s3.putObject(target, image, 'image/webp', 'private, no-store');
  return target;
}

export function photoVariant (key, width, log) {
  if (!widths.includes(width) || /\.gif$/i.test(key)) return key;
  const target = variantKey(key, width);
  if (!pending.has(target)) {
    const task = resize(key, target, width)
      .catch(err => {
        log.warn({ err, key, width }, 'Photo resize failed; serving the original');
        return key;
      })
      .finally(() => pending.delete(target));
    pending.set(target, task);
  }
  return pending.get(target);
}
