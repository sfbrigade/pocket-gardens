import { assetKey } from '#lib/assets.js';
import { deletePhotoObject } from '#lib/photo-variants.js';
import { attachPhoto } from '#lib/photos.js';
import { uploadFilenamePattern } from '#lib/upload-policy.js';
import { ValidationError } from '#lib/validation-error.js';
import s3 from '#lib/s3.js';

export async function changeMaintenancePhotos (tx, record, photos, assetOptions) {
  const delegate = tx.maintenanceRecordPhoto;
  const kept = photos.flatMap(({ id }) => id ? [id] : []);
  if (kept.some((id) => !record.photos.some((photo) => photo.id === id))) {
    throw new ValidationError('photos', 'Photo does not belong to this maintenance record');
  }
  for (const [position, entry] of photos.entries()) {
    if (entry.id) {
      await delegate.update({ where: { id: entry.id }, data: { position } });
    } else {
      await attachPhoto({
        delegate,
        table: 'maintenance_record_photos',
        field: 'photos',
        data: { maintenanceRecordId: record.id, position },
        filename: entry.upload,
        assetOptions,
      });
    }
  }
  const removed = record.photos.filter(({ id }) => !kept.includes(id)).map(({ id }) => id);
  if (removed.length) {
    await delegate.updateMany({
      where: { id: { in: removed } },
      data: { pendingRemovalAt: new Date() },
    });
  }
}

// Pending photo rows are the retry queue. Never remove them until S3 confirms
// deletion; an already-missing object is also a successful, idempotent delete.
export async function cleanupMaintenancePhotos (prisma, log, { recordId, limit = 100 } = {}) {
  const where = { pendingRemovalAt: { not: null }, ...(recordId && { maintenanceRecordId: recordId }) };
  let removed = 0;
  let after;
  // Walk past failures during scheduled cleanup. A request only processes one batch.
  while (true) {
    const rows = await prisma.maintenanceRecordPhoto.findMany({
      where: { ...where, ...(after && { id: { gt: after } }) },
      select: { id: true, file: true },
      orderBy: { id: 'asc' },
      take: limit,
    });
    for (const row of rows) {
      try {
        if (row.file) await deletePhotoObject(assetKey('maintenance_record_photos', row.id, 'file', row.file));
        // API uploads use a unique UUID filename. Finish cleanup of its known
        // staging copy as well if an earlier post-save cleanup was interrupted.
        if (uploadFilenamePattern.test(row.file || '')) await s3.deleteObject(`_uploads/${row.file}`);
        const result = await prisma.maintenanceRecordPhoto.deleteMany({ where: { id: row.id, pendingRemovalAt: { not: null } } });
        removed += result.count;
      } catch (error) { log.warn({ err: error, photoId: row.id }, 'Maintenance photo erasure is pending; retry cleanup'); }
    }
    if (recordId || rows.length < limit) break;
    after = rows.at(-1).id;
  }
  return removed;
}
