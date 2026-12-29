import { replaceAsset } from '#lib/assets.js';
import { deletePhotoObject } from '#lib/photo-variants.js';
import { ValidationError } from '#lib/validation-error.js';

export async function cleanupPhotoObjects (keys, log) {
  const results = await Promise.allSettled(keys.map(deletePhotoObject));
  for (const result of results) {
    if (result.status === 'rejected') log.warn({ err: result.reason }, 'Photo storage cleanup could not complete');
  }
}

// Only delete copied objects when rollback is confirmed; ambiguous commit errors
// can still leave committed records pointing at those copies.
export async function cleanupFailedPhotoCopies (copied, log, { error, callbackCompleted }) {
  const expired = error.code === 'P2028' && error.meta?.operation === 'commit' && Number.isFinite(error.meta?.timeout);
  if (!callbackCompleted || error.code === 'P2034' || expired) {
    await cleanupPhotoObjects(copied, log);
  } else if (copied.length) {
    log.warn({ err: error, copied }, 'Commit outcome is uncertain. Retaining photo objects.');
  }
}

export async function attachPhoto ({ delegate, table, field = 'photos', data, filename, assetOptions, syncAsset = replaceAsset }) {
  const row = await delegate.create({ data: { ...data, file: filename } });
  await syncAsset({ table, id: row.id, attribute: 'file', previousFile: null, newFile: filename, field, ...assetOptions });
  return row;
}

// Run inside the caller's transaction. Copy new assets before deleting old ones.
export async function syncPhotos ({
  delegate,
  table,
  field = 'photos',
  parentFk,
  parentId,
  filenames,
  photos,
  missingPhotoMessage,
  assetOptions,
  syncAsset = replaceAsset,
}) {
  const desired = (photos ?? filenames ?? []).filter((item) => (
    (typeof item === 'object' && item !== null) || (typeof item === 'string' && item.length > 0)
  ));
  const existing = await delegate.findMany({
    where: { [parentFk]: parentId },
    orderBy: { position: 'asc' },
  });
  const existingById = new Map(existing.map((row) => [row.id, row]));
  const retainedIds = new Set();
  for (const item of desired) {
    if (typeof item !== 'object' || item.id === undefined) continue;
    if (!existingById.has(item.id) || retainedIds.has(item.id)) {
      throw new ValidationError(field, missingPhotoMessage ?? `Photo ${item.id} not found`);
    }
    retainedIds.add(item.id);
  }

  const added = [];
  const keptIds = new Set();
  for (const [position, item] of desired.entries()) {
    const filename = typeof item === 'string' ? item : item.upload;
    const match = typeof item === 'string'
      ? existing.find((row) => row.file === filename && !keptIds.has(row.id) && !retainedIds.has(row.id))
      : (item.id !== undefined ? existingById.get(item.id) : undefined);
    if (match) {
      keptIds.add(match.id);
      if (match.position !== position) {
        await delegate.update({ where: { id: match.id }, data: { position } });
      }
    } else {
      added.push(await delegate.create({ data: { [parentFk]: parentId, position, file: filename } }));
    }
  }

  const removed = existing.filter((row) => !keptIds.has(row.id));
  for (const row of removed) {
    await delegate.delete({ where: { id: row.id } });
  }

  for (const row of added) {
    await syncAsset({ table, id: row.id, attribute: 'file', previousFile: null, newFile: row.file, field, ...assetOptions });
  }
  for (const row of removed) {
    if (row.file) {
      await syncAsset({ table, id: row.id, attribute: 'file', previousFile: row.file, newFile: null, field, ...assetOptions });
    }
  }
}
