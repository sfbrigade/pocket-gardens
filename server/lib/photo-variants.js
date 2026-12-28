import sharp from 'sharp';
import s3 from '#lib/s3.js';

const previewTables = new Set(['plot_photos', 'plant_photos', 'maintenance_record_photos']);
const widths = [160, 640];
const pending = new Map();

function supportsPreview (key) {
  return previewTables.has(key.split('/', 1)[0]);
}

function variantKey (key, width) {
  return `_variants/${width}/${key}.webp`;
}

export async function deletePhotoObject (key) {
  await s3.deleteObject(key);
  if (!supportsPreview(key)) return;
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
  await s3.putObject(target, image, 'image/webp', 'private, no-store');
  return target;
}

export function photoVariant (key, width, log) {
  if (!widths.includes(width) || !supportsPreview(key) || /\.gif$/i.test(key)) return key;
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
