import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { StatusCodes } from 'http-status-codes';
import {
  GetBucketLifecycleConfigurationCommand,
  GetBucketVersioningCommand,
  HeadObjectCommand,
  PutBucketLifecycleConfigurationCommand,
} from '@aws-sdk/client-s3';

const prefix = '_uploads/';
const expirationId = 'expire-temporary-photo-uploads';
const markerId = 'cleanup-expired-temporary-photo-upload-markers';

function uploadRules (versioned, days) {
  const scope = { Status: 'Enabled', Filter: { Prefix: prefix } };
  const expiration = { ...scope, ID: expirationId, Expiration: { Days: days } };
  if (!versioned) return [expiration];
  expiration.NoncurrentVersionExpiration = { NoncurrentDays: days };
  return [expiration, { ...scope, ID: markerId, Expiration: { ExpiredObjectDeleteMarker: true } }];
}

// Providers may return the same rules in a different order.
function sameRules (actual, expected) {
  if (actual.length !== expected.length) return false;
  const remaining = [...actual];
  return expected.every((rule) => {
    const index = remaining.findIndex((item) => isDeepStrictEqual(item, rule));
    if (index === -1) return false;
    remaining.splice(index, 1);
    return true;
  });
}

async function readConfiguration (client, Bucket) {
  try {
    const response = await client.send(new GetBucketLifecycleConfigurationCommand({ Bucket }));
    return { ...response, Rules: response.Rules ?? [] };
  } catch (error) {
    if (error.name !== 'NoSuchLifecycleConfiguration' && error.Code !== 'NoSuchLifecycleConfiguration') throw error;
    return { Rules: [] };
  }
}

export async function configureUploadLifecycle (client, Bucket, { days = 2, apply = false } = {}) {
  if (!Number.isSafeInteger(days) || days < 1) throw new Error('Retention must be a positive whole number of days.');
  const { Status } = await client.send(new GetBucketVersioningCommand({ Bucket }));
  if (Status !== undefined && !['Enabled', 'Suspended'].includes(Status)) {
    throw new Error(`Unknown bucket versioning status: ${Status}`);
  }
  const desired = uploadRules(Status !== undefined, days);
  const { Rules, TransitionDefaultMinimumObjectSize } = await readConfiguration(client, Bucket);
  const managed = Rules.filter(rule => [expirationId, markerId].includes(rule.ID));
  for (const rule of managed) {
    if (!isDeepStrictEqual(rule.Filter, { Prefix: prefix })) {
      throw new Error(`Refusing to replace ${rule.ID} outside the temporary upload scope.`);
    }
  }
  const changed = !sameRules(managed, desired);
  const result = { bucket: Bucket, versioning: Status ?? 'Unversioned', changed, rules: desired };
  if (!apply || !changed) return result;

  // S3 replaces the entire configuration, including the default for transitions.
  const rules = [...Rules.filter(rule => !managed.includes(rule)), ...desired];
  await client.send(new PutBucketLifecycleConfigurationCommand({
    Bucket,
    LifecycleConfiguration: { Rules: rules },
    TransitionDefaultMinimumObjectSize,
  }));
  const saved = await readConfiguration(client, Bucket);
  if (!sameRules(saved.Rules, rules) ||
      (TransitionDefaultMinimumObjectSize && saved.TransitionDefaultMinimumObjectSize !== TransitionDefaultMinimumObjectSize)) {
    throw new Error('Lifecycle rules did not match after applying. Inspect the bucket configuration.');
  }
  return result;
}

export async function checkMissingUploadRecovery (client, Bucket) {
  const Key = `${prefix}${crypto.randomUUID()}.jpg`;
  try {
    await client.send(new HeadObjectCommand({ Bucket, Key }));
    throw new Error(`Unexpected object found at ${Key}`);
  } catch (error) {
    const status = error.$metadata?.httpStatusCode;
    if (status === StatusCodes.NOT_FOUND || ['NotFound', 'NoSuchKey'].includes(error.name) || ['NotFound', 'NoSuchKey'].includes(error.Code)) {
      return { bucket: Bucket, missingStatus: StatusCodes.NOT_FOUND, ok: true };
    }
    if (status === StatusCodes.FORBIDDEN || ['Forbidden', 'AccessDenied'].includes(error.name) || ['Forbidden', 'AccessDenied'].includes(error.Code)) {
      throw new Error(
        'Storage returned 403 Forbidden instead of 404 Not Found for a missing temporary upload. ' +
        'Grant s3:ListBucket to the web process credentials so expired photos trigger 422 recovery instead of 500.'
      );
    }
    throw error;
  }
}
