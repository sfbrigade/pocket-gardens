import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetKey, assetUrl, replaceAsset } from '#lib/assets.js';
import s3 from '#lib/s3.js';
import { isInviteValid } from '#models/invite.js';
import { derivePersonDisplayName } from '#models/person.js';
import { createRequestUser, formatUser } from '#models/user.js';
import { assertPlantsExist } from '#models/plant.js';
import { PlotPlantsInputSchema } from '#models/plot-plant.js';
import { MaintenanceRecordCreateSchema, MaintenanceRecordUpdateSchema } from '#models/maintenance-record.js';

test('assertPlantsExist deduplicates ids, skips when empty and throws ValidationError for missing plants', async () => {
  let queried;
  const tx = {
    plant: {
      async count ({ where }) {
        queried = where.id.in;
        return where.id.in.filter((id) => id === 'known').length;
      },
    },
  };
  await assertPlantsExist(tx, [{ newPlant: { plantName: 'Yarrow' } }], 'Plant not found');
  assert.equal(queried, undefined);
  await assertPlantsExist(tx, [{ plantId: 'known' }, { plantId: 'known' }], 'Plant not found');
  assert.deepEqual(queried, ['known']);
  await assert.rejects(
    assertPlantsExist(tx, [{ plantId: 'known' }, { plantId: 'missing' }], 'Plant not found'),
    { name: 'ValidationError', path: 'plants', message: 'Plant not found' }
  );
});

test('duplicate plant selections use normalized names and report the repeated entry', () => {
  const entries = [
    { newPlant: { plantName: ' Yarrow ', commonName: 'Milfoil' }, quantity: 1 },
    { newPlant: { commonName: 'Milfoil', plantName: 'Yarrow' }, quantity: 2 },
  ];
  for (const [schema, message] of [
    [PlotPlantsInputSchema, 'This plant is already in the plot'],
    [MaintenanceRecordCreateSchema.shape.plants, 'Duplicate plant'],
    [MaintenanceRecordUpdateSchema.shape.plants, 'Duplicate plant'],
  ]) {
    const result = schema.safeParse(entries);
    assert.deepEqual(result.error.issues, [{ code: 'custom', path: [1], message }]);
  }
});

test('derivePersonDisplayName joins trimmed name parts with optional fallback', () => {
  assert.equal(derivePersonDisplayName({ firstName: 'Alice', lastName: 'Smith' }), 'Alice Smith');
  assert.equal(derivePersonDisplayName({ firstName: ' Alice ', lastName: null }), 'Alice');
  assert.equal(derivePersonDisplayName({ firstName: null, lastName: 'Smith' }), 'Smith');
  assert.equal(derivePersonDisplayName({ firstName: '  ', lastName: '' }), null);
  assert.equal(derivePersonDisplayName({ firstName: null, lastName: null }, 'Volunteer'), 'Volunteer');
  assert.equal(derivePersonDisplayName(null, 'Contributor'), 'Contributor');
});

test('request users expose permissions and serialize only validated public fields', () => {
  const row = {
    id: '555740af-17e9-48a3-93b8-d5236dfd2c29',
    firstName: 'Test',
    lastName: 'User',
    email: 'test@example.com',
    image: 'photo.jpg',
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    banned: false,
    role: 'other,admin',
    banReason: 'private',
  };
  const { role, banReason, ...publicData } = row;
  const expected = { ...publicData, imageUrl: `/api/assets/users/${row.id}/image/photo.jpg`, isAdmin: true };
  const user = createRequestUser(row);
  assert.deepEqual(formatUser(row), expected);
  assert.deepEqual(user.toJSON(), expected);
  assert.equal(Object.hasOwn(user, 'role'), false);
  assert.equal(Object.hasOwn(user, 'banReason'), false);
  assert.equal(user.isActive, true);
  assert.equal(user.canContribute, true);
  assert.equal(createRequestUser({ ...row, role: 'user' }).canContribute, true);
  assert.equal(createRequestUser({ ...row, role: 'other' }).canContribute, false);
  assert.equal(createRequestUser({ ...row, banned: true }).canContribute, false);
  assert.equal(createRequestUser({ ...row, emailVerified: false }).isActive, false);
  assert.equal(createRequestUser(null), null);
  assert.equal(formatUser(null), null);
  const missingFields = createRequestUser({ ...row, role: undefined, emailVerified: undefined, image: undefined });
  assert.equal(missingFields.isActive, false);
  assert.equal(missingFields.isAdmin, false);
  assert.equal(missingFields.canContribute, false);
  assert.equal(missingFields.image, null);
  assert.equal(missingFields.imageUrl, null);
  for (const image of ['https://example.test/avatar.png', 'avatar.jpg?key=private', '%2e%2e', 'photo#1']) {
    const profile = formatUser({ ...row, image });
    assert.equal(profile.image, null);
    assert.equal(profile.imageUrl, null);
  }
  const legacyUser = createRequestUser({ ...row, firstName: 'A' });
  assert.equal(legacyUser.isActive, true);
  assert.throws(() => legacyUser.toJSON());
});

test('only pending invitations are valid', () => {
  const invite = { acceptedAt: null, revokedAt: null };
  assert.equal(isInviteValid(invite), true);
  assert.equal(isInviteValid({ ...invite, acceptedAt: new Date() }), false);
  assert.equal(isInviteValid({ ...invite, revokedAt: new Date() }), false);
  assert.equal(isInviteValid(null), false);
});

test('asset keys and URLs use POSIX paths and handle absent files', () => {
  assert.equal(assetKey('users', 42, 'image', 'photo.jpg'), 'users/42/image/photo.jpg');
  assert.equal(assetUrl('users', 42, 'image', 'photo.jpg'), '/api/assets/users/42/image/photo.jpg');
  for (const file of ['', '.', '..', '../file', 'folder/file', 'folder\\file', 'bad\0file']) {
    assert.equal(assetKey('users', 42, 'image', file), null);
  }
  assert.equal(assetUrl('users', 42, 'image', null), null);
  assert.equal(assetKey('maintenance_record_photos', 42, 'file', 'visit#1.jpg'), 'maintenance_record_photos/42/file/visit#1.jpg');
});

test('replaceAsset pins the copy to validated bytes and preserves the old asset on a copy conflict', async (t) => {
  const oldBucket = process.env.AWS_S3_BUCKET;
  process.env.AWS_S3_BUCKET = 'photos';
  t.after(() => {
    if (oldBucket === undefined) delete process.env.AWS_S3_BUCKET;
    else process.env.AWS_S3_BUCKET = oldBucket;
  });

  const calls = [];
  t.mock.method(s3, 'headObject', async () => ({ ContentLength: 3, ETag: 'etag', ContentType: 'image/jpeg' }));
  t.mock.method(s3, 'readObjectHeader', async () => Buffer.from([0xff, 0xd8, 0xff]));
  t.mock.method(s3, 'copyObject', async (...args) => { calls.push(['copy', ...args]); });
  t.mock.method(s3, 'deleteObject', async (key) => { calls.push(['delete', key]); });
  const options = {
    table: 'users',
    id: 42,
    attribute: 'image',
    previousFile: 'old.jpg',
    newFile: 'new.jpg',
    field: 'image',
    onCopyTarget: (key) => { calls.push(['target', key]); },
  };
  await replaceAsset(options);
  assert.deepEqual(calls, [
    ['target', 'users/42/image/new.jpg'],
    ['copy', 'photos/_uploads/new.jpg', 'users/42/image/new.jpg', 'etag'],
    ['delete', '_uploads/new.jpg'],
    ['delete', 'users/42/image/old.jpg'],
  ]);

  calls.length = 0;
  await replaceAsset({ ...options, previousFile: 'same.jpg', newFile: 'same.jpg' });
  assert.deepEqual(calls, []);

  await replaceAsset({ ...options, previousFile: 'old.jpg', newFile: null });
  assert.deepEqual(calls, [['delete', 'users/42/image/old.jpg']]);

  calls.length = 0;
  s3.copyObject.mock.mockImplementation(async () => {
    throw Object.assign(new Error('precondition failed'), { $metadata: { httpStatusCode: 412 } });
  });
  await assert.rejects(replaceAsset(options), {
    name: 'ValidationError',
    path: 'image',
    message: 'The photo changed while saving. Reattach it and try again.',
  });
  assert.deepEqual(calls, [['target', 'users/42/image/new.jpg']]);
});
