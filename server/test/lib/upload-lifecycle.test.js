import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GetBucketLifecycleConfigurationCommand,
  GetBucketVersioningCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketLifecycleConfigurationCommand,
} from '@aws-sdk/client-s3';
import { checkMissingUploadRecovery, configureUploadLifecycle } from '#lib/upload-lifecycle.js';

function bucket ({ status, configuration, readError, afterWrite = config => config } = {}) {
  const writes = [];
  return {
    writes,
    async send (command) {
      assert.equal(command.input.Bucket, 'photos');
      if (command instanceof GetBucketVersioningCommand) return { Status: status };
      if (command instanceof GetBucketLifecycleConfigurationCommand) {
        if (readError) throw readError;
        if (!configuration) throw Object.assign(new Error(), { name: 'NoSuchLifecycleConfiguration' });
        return structuredClone(configuration);
      }
      assert.ok(command instanceof PutBucketLifecycleConfigurationCommand);
      writes.push(command.input);
      const { LifecycleConfiguration, TransitionDefaultMinimumObjectSize } = command.input;
      configuration = afterWrite({ ...LifecycleConfiguration, TransitionDefaultMinimumObjectSize });
    },
  };
}

test('checking an unconfigured bucket plans only temporary expiration without writing', async () => {
  const client = bucket();
  const result = await configureUploadLifecycle(client, 'photos');
  assert.equal(client.writes.length, 0);
  assert.equal(result.changed, true);
  assert.deepEqual(result.rules, [{
    ID: 'expire-temporary-photo-uploads',
    Status: 'Enabled',
    Filter: { Prefix: '_uploads/' },
    Expiration: { Days: 2 },
  }]);
  await configureUploadLifecycle(client, 'photos', { apply: true });
  assert.deepEqual(client.writes[0].LifecycleConfiguration.Rules, result.rules);
  assert.equal((await configureUploadLifecycle(client, 'photos', { apply: true })).changed, false);
  assert.equal(client.writes.length, 1);
});

for (const status of ['Enabled', 'Suspended']) {
  test(`versioning ${status} expires previous uploads and removes expired markers separately`, async () => {
    const client = bucket({ status });
    await configureUploadLifecycle(client, 'photos', { apply: true, days: 3 });
    const { Rules } = client.writes[0].LifecycleConfiguration;
    assert.equal(Rules.length, 2);
    assert.ok(Rules.every(rule => rule.Filter.Prefix === '_uploads/' && rule.Status === 'Enabled'));
    assert.deepEqual(Rules[0].Expiration, { Days: 3 });
    assert.deepEqual(Rules[0].NoncurrentVersionExpiration, { NoncurrentDays: 3 });
    assert.deepEqual(Rules[1].Expiration, { ExpiredObjectDeleteMarker: true });
    assert.equal((await configureUploadLifecycle(client, 'photos', { days: 3 })).changed, false);
  });
}

test('updates only managed rules and preserves default transition settings', async () => {
  const unrelated = { ID: 'archive', Filter: { Prefix: 'old/' }, Status: 'Enabled', Transitions: [{ Days: 30, StorageClass: 'GLACIER' }] };
  const outdated = { ID: 'expire-temporary-photo-uploads', Status: 'Disabled', Filter: { Prefix: '_uploads/' }, Expiration: { Days: 9 } };
  const configuration = { Rules: [outdated, unrelated], TransitionDefaultMinimumObjectSize: 'varies_by_storage_class' };
  const client = bucket({ configuration, afterWrite: config => ({ ...config, Rules: config.Rules.toReversed() }) });
  await configureUploadLifecycle(client, 'photos', { apply: true });
  const [write] = client.writes;
  assert.equal(write.TransitionDefaultMinimumObjectSize, configuration.TransitionDefaultMinimumObjectSize);
  assert.deepEqual(write.LifecycleConfiguration.Rules, [unrelated, { ...outdated, Status: 'Enabled', Expiration: { Days: 2 } }]);
});

test('handles empty lifecycle responses and Code-based missing-configuration errors', async () => {
  const emptyRules = bucket({ configuration: {} });
  assert.equal((await configureUploadLifecycle(emptyRules, 'photos')).changed, true);
  const codeOnly = bucket({ readError: Object.assign(new Error(), { name: 'S3ServiceException', Code: 'NoSuchLifecycleConfiguration' }) });
  assert.equal((await configureUploadLifecycle(codeOnly, 'photos')).changed, true);
});

test('invalid retention, unknown versioning, conflicting rule scopes and failed reads never cause writes', async () => {
  const conflict = { ID: 'expire-temporary-photo-uploads', Filter: { Prefix: 'plot_photos/' } };
  const client = bucket({ configuration: { Rules: [conflict] } });
  for (const days of [0, -1, 1.5, NaN]) {
    await assert.rejects(configureUploadLifecycle(client, 'photos', { apply: true, days }), /Retention/);
  }
  await assert.rejects(configureUploadLifecycle(client, 'photos', { apply: true }), /Refusing/);
  assert.equal(client.writes.length, 0);
  const unknown = bucket({ status: 'Unexpected' });
  await assert.rejects(configureUploadLifecycle(unknown, 'photos', { apply: true }), /Unknown bucket versioning status/);
  assert.equal(unknown.writes.length, 0);
  const readError = Object.assign(new Error('Access denied'), { Code: 'NoSuchLifecycleConfiguration', $metadata: { httpStatusCode: 403 } });
  const denied = bucket({ readError });
  await assert.rejects(configureUploadLifecycle(denied, 'photos', { apply: true }), /Access denied/);
  assert.equal(denied.writes.length, 0);
});

test('a successful write response must be confirmed by reading back the rules', async () => {
  const client = bucket({ status: 'Enabled', afterWrite: ({ Rules }) => ({ Rules: [Rules[0], structuredClone(Rules[0])] }) });
  await assert.rejects(configureUploadLifecycle(client, 'photos', { apply: true }), /did not match/);
});

test('missing-upload recovery check passes on 404/NotFound and flags 403/AccessDenied', async () => {
  const headClient = (error, bucketError) => ({
    async send (command) {
      assert.equal(command.input.Bucket, 'photos');
      if (command instanceof HeadBucketCommand) {
        if (bucketError) throw bucketError;
        return {};
      }
      assert.ok(command instanceof HeadObjectCommand);
      assert.match(command.input.Key, /^_uploads\/[0-9a-f-]+\.jpg$/);
      if (error) throw error;
      return {};
    },
  });

  for (const error of [
    Object.assign(new Error(), { $metadata: { httpStatusCode: 404 } }),
    Object.assign(new Error(), { name: 'NotFound' }),
    Object.assign(new Error(), { name: 'S3ServiceException', Code: 'NoSuchKey' }),
  ]) {
    assert.deepEqual(await checkMissingUploadRecovery(headClient(error), 'photos'), { bucket: 'photos', missingStatus: 404, ok: true });
  }

  for (const error of [
    Object.assign(new Error(), { $metadata: { httpStatusCode: 403 } }),
    Object.assign(new Error(), { name: 'Forbidden' }),
    Object.assign(new Error(), { Code: 'NoSuchKey', $metadata: { httpStatusCode: 403 } }),
    Object.assign(new Error(), { Code: 'AccessDenied', $metadata: { httpStatusCode: 404 } }),
    Object.assign(new Error(), { name: 'S3ServiceException', Code: 'AccessDenied' }),
  ]) {
    await assert.rejects(checkMissingUploadRecovery(headClient(error), 'photos'), /s3:ListBucket/);
  }

  const noBucket = Object.assign(new Error('Missing bucket'), { Code: 'NoSuchBucket', $metadata: { httpStatusCode: 404 } });
  await assert.rejects(checkMissingUploadRecovery(headClient(noBucket), 'photos'), /Missing bucket/);
  await assert.rejects(checkMissingUploadRecovery(headClient({ $metadata: { httpStatusCode: 404 } }, noBucket), 'photos'), /Missing bucket/);
  await assert.rejects(checkMissingUploadRecovery(headClient(), 'photos'), /Unexpected object/);
  await assert.rejects(checkMissingUploadRecovery(headClient(new Error('Service unavailable')), 'photos'), /Service unavailable/);
});
