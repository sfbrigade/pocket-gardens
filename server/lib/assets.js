import { StatusCodes } from 'http-status-codes';
import path from 'node:path';

import { deletePhotoObject } from '#lib/photo-variants.js';
import { validatePhotoUpload } from '#lib/photo-upload.js';
import s3 from '#lib/s3.js';
import { ValidationError } from '#lib/validation-error.js';

export function assetKey (table, id, attribute, file) {
  if (typeof file !== 'string' || !file || file === '.' || file === '..' || /[/\\\0]/.test(file)) return null;
  // Legacy Better Auth images could be URL strings. Other tables need their literal keys for cleanup.
  if (table === 'users' && /[?#%]/.test(file)) return null;
  return path.posix.join(table, String(id), attribute, file);
}

export function assetUrl (table, id, attribute, file) {
  const key = assetKey(table, id, attribute, file);
  return key ? `/api/assets/${key}` : null;
}

export async function replaceAsset ({ table, id, attribute, previousFile, newFile, field, retainUpload = false, onCopyTarget, onRemoveTarget }) {
  if (previousFile === newFile) return;

  if (newFile) {
    const newKey = assetKey(table, id, attribute, newFile);
    if (!newKey) throw new ValidationError(field, 'Invalid upload filename');
    const sourceETag = await validatePhotoUpload(newFile, field);
    onCopyTarget?.(newKey);
    try {
      await s3.copyObject(path.posix.join(process.env.AWS_S3_BUCKET, '_uploads', newFile), newKey, sourceETag);
    } catch (error) {
      if (error.$metadata?.httpStatusCode === StatusCodes.PRECONDITION_FAILED) {
        throw new ValidationError(field, 'The photo changed while saving. Reattach it and try again.');
      }
      throw error;
    }
    if (!retainUpload) await s3.deleteObject(path.posix.join('_uploads', newFile));
  }

  if (previousFile) {
    const previousKey = assetKey(table, id, attribute, previousFile);
    if (!previousKey) return;
    if (onRemoveTarget) onRemoveTarget(previousKey);
    else await deletePhotoObject(previousKey);
  }
}
