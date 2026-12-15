import { pick } from 'es-toolkit';
import s3 from '#lib/s3.js';
import { ValidationError } from '#lib/validation-error.js';

export async function cleanupPhotoObjects (keys, log) {
  const results = await Promise.allSettled(keys.map((key) => s3.deleteObject(key)));
  for (const result of results) {
    if (result.status === 'rejected') log.warn({ err: result.reason }, 'Photo storage cleanup could not complete');
  }
}

// A failed callback, a write conflict, or an expired commit confirms rollback.
// Other commit errors can leave live records pointing at the new copies.
export async function cleanupFailedPhotoCopies (copied, log, { error, callbackCompleted }) {
  const expired = error.code === 'P2028' && error.meta?.operation === 'commit' && Number.isFinite(error.meta?.timeout);
  if (!callbackCompleted || error.code === 'P2034' || expired) {
    await cleanupPhotoObjects(copied, log);
  } else if (copied.length) {
    log.warn({ err: error, copied }, 'Commit outcome is uncertain. Retaining photo objects.');
  }
}

export async function preparePhotoAttachment ({ delegate, PhotoClass, data, filename, assetOptions }) {
  const row = await delegate.create({ data });
  const photo = new PhotoClass(row);
  const copy = photo.setAsset('file', filename, assetOptions);
  await delegate.update({
    where: { id: row.id },
    data: pick(row, [...photo.changes]),
  });
  return copy;
}

/**
 * Replace-all photo gallery using setAsset (same deferred S3 copy as User.picture).
 *
 * Creates/updates/deletes photo rows on `delegate` immediately. Returns handlers
 * that copy or delete S3 objects; callers must `await runPhotoHandlers(handlers)`
 * inside the same Prisma `$transaction`.
 *
 * @param {object} options
 * @param {object} options.delegate Prisma delegate (e.g. tx.plotPhoto)
 * @param {new (data: object) => { setAsset: Function, changes: Set<string> }} options.PhotoClass
 * @param {string} options.parentFk 'plotId' | 'plantId' | 'maintenanceRecordId'
 * @param {string} options.parentId
 * @param {string[]} options.filenames desired filenames in gallery order
 * @param {Array<{id: string}|{upload: string}>} options.photos desired explicit photo entries
 * @param {string} [options.missingPhotoMessage] error for an invalid retained ID
 * @param {object} [options.assetOptions] copy and removal options for setAsset
 * @returns {Promise<Array<Function|undefined>>}
 */
export async function syncPhotos ({
  delegate,
  PhotoClass,
  parentFk,
  parentId,
  filenames,
  photos,
  missingPhotoMessage,
  assetOptions,
}) {
  const desired = (photos ?? filenames ?? []).filter((item) => (
    (typeof item === 'object' && item !== null) || (typeof item === 'string' && item.length > 0)
  ));
  const existing = await delegate.findMany({
    where: { [parentFk]: parentId },
    orderBy: { position: 'asc' },
  });

  // Resolve all retained photos before writing any rows.
  const keptIds = new Set();
  const matches = desired.map((item) => {
    const { id } = item;
    const match = existing.find((row) => (
      !keptIds.has(row.id) && (id ? row.id === id : typeof item === 'string' && row.file === item)
    ));
    if (id && !match) throw new ValidationError('photos', missingPhotoMessage ?? `Photo ${id} not found`);
    if (match) keptIds.add(match.id);
    return match;
  });

  const handlers = [];
  for (const [i, match] of matches.entries()) {
    if (match) {
      if (match.position !== i) {
        await delegate.update({
          where: { id: match.id },
          data: { position: i },
        });
      }
      continue;
    }
    const item = desired[i];
    handlers.push(await preparePhotoAttachment({
      delegate,
      PhotoClass,
      data: { [parentFk]: parentId, position: i },
      filename: typeof item === 'string' ? item : item.upload,
      assetOptions,
    }));
  }

  for (const row of existing) {
    if (keptIds.has(row.id)) continue;
    const photo = new PhotoClass(row);
    handlers.push(photo.setAsset('file', null, assetOptions));
    await delegate.delete({ where: { id: row.id } });
  }

  return handlers;
}

/**
 * @param {Array<Function|undefined>} handlers
 */
export async function runPhotoHandlers (handlers) {
  for (const handler of handlers) {
    await handler?.();
  }
}
