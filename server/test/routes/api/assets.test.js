import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { StatusCodes } from 'http-status-codes';
import sharp from 'sharp';

import { authenticate, build, upload } from '#test/helper.js';
import s3 from '#lib/s3.js';

const photo = await readFile(new URL('../../fixtures/assets/640x480.jpg', import.meta.url));
const valid = { contentType: 'image/jpeg', byteSize: photo.length };

test('/api/assets', async (t) => {
  const app = await build(t);
  let userHeaders;
  t.beforeEach(async () => { userHeaders = await authenticate(app, 'regular.user@test.com'); });
  const create = (payload = valid, headers = userHeaders) => app.inject({ method: 'POST', url: '/api/assets', payload, headers });

  await t.test('anonymous development opt-in never permits production issuance', async () => {
    const mode = process.env.NODE_ENV;
    const allowed = process.env.ALLOW_ANONYMOUS_PLOT_SUBMISSION;
    try {
      process.env.ALLOW_ANONYMOUS_PLOT_SUBMISSION = 'true';
      process.env.NODE_ENV = 'production';
      assert.equal((await create(valid, {})).statusCode, 401);
      process.env.NODE_ENV = 'development';
      assert.equal((await create(valid, {})).statusCode, 200);
    } finally {
      process.env.NODE_ENV = mode;
      if (allowed === undefined) delete process.env.ALLOW_ANONYMOUS_PLOT_SUBMISSION;
      else process.env.ALLOW_ANONYMOUS_PLOT_SUBMISSION = allowed;
    }
  });

  await t.test('signed URLs bind actual type and length; matching uploads work', async () => {
    const response = await create();
    assert.equal(response.statusCode, 200);
    const { url, headers, filename } = response.json();
    const signed = new URL(url).searchParams.get('X-Amz-SignedHeaders').split(';');
    assert.ok(signed.includes('content-length'));
    assert.ok(signed.includes('content-type'));
    assert.equal(headers['Content-Type'], valid.contentType);
    assert.ok((await fetch(url, { method: 'PUT', headers, body: photo })).ok);
    assert.equal((await s3.headObject(`_uploads/${filename}`)).ContentLength, photo.length);
    const wrongType = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: photo });
    assert.equal(wrongType.status, 403);
    const wrongLength = await fetch(url, { method: 'PUT', headers, body: Buffer.concat([photo, Buffer.from('extra')]) });
    assert.equal(wrongLength.status, 403);
  });

  await t.test('forged photo bytes are rejected across shared attachment consumers', async () => {
    const good = (await create()).json();
    assert.ok((await fetch(good.url, { method: 'PUT', headers: good.headers, body: photo })).ok);
    const user = await app.prisma.user.findUnique({ where: { email: 'regular.user@test.com' } });
    const patchImage = (image) => app.inject({ method: 'PATCH', url: `/api/users/${user.id}`, headers: userHeaders, payload: { image } });
    assert.equal((await patchImage(good.filename)).statusCode, 200);
    const permanent = `users/${user.id}/image/${good.filename}`;
    assert.ok(await s3.objectExists(permanent));
    const bad = (await create()).json();
    const forged = Buffer.alloc(photo.length, 32);
    forged.write('<html>not a photo</html>');
    assert.ok((await fetch(bad.url, { method: 'PUT', headers: bad.headers, body: forged })).ok);
    const rejected = await patchImage(bad.filename);
    assert.equal(rejected.statusCode, 422);
    assert.equal(rejected.json().errors[0].path, 'image');
    assert.equal((await app.prisma.user.findUnique({ where: { id: user.id } })).image, good.filename);
    assert.ok(await s3.objectExists(permanent), 'invalid replacement must preserve the previous image');
    const admin = await authenticate(app, 'admin.user@test.com');
    const garden = await app.inject({ method: 'POST', url: '/api/plots', headers: admin, payload: { Latitude: 37.77, Longitude: -122.43, 'Location Description': 'Review fixture', Photos: [bad.filename] } });
    assert.equal(garden.statusCode, 422);
    assert.equal(garden.json().errors[0].path, 'Photos');
    const plant = await app.inject({ method: 'POST', url: '/api/admin/plants', headers: admin, payload: { plantName: 'Bad photo', photos: [{ upload: bad.filename }] } });
    assert.equal(plant.statusCode, 422);
    assert.equal(plant.json().errors[0].path, 'photos');
  });

  await t.test('a repeated PUT cannot swap the source after validation and before copying', async (t) => {
    const issued = (await create()).json();
    assert.ok((await fetch(issued.url, { method: 'PUT', headers: issued.headers, body: photo })).ok);
    const changed = Buffer.from(photo);
    changed[changed.length - 1] ^= 1;
    const copy = s3.copyObject;
    t.mock.method(s3, 'copyObject', async (...args) => {
      assert.ok((await fetch(issued.url, { method: 'PUT', headers: issued.headers, body: changed })).ok);
      return copy(...args);
    });
    const admin = await authenticate(app, 'admin.user@test.com');
    const response = await app.inject({ method: 'POST', url: '/api/plots', headers: admin, payload: { Latitude: 37.77, Longitude: -122.43, 'Location Description': 'Changing source', Photos: [issued.filename] } });
    assert.equal(response.statusCode, 422);
    assert.equal(response.json().errors[0].path, 'Photos');
    assert.match(response.json().errors[0].message, /changed/);
    assert.equal(await app.prisma.plot.count({ where: { locationDescription: 'Changing source' } }), 0);
  });

  await t.test('issuance is rate limited per signed-in user before signing another URL', async (t) => {
    const signing = t.mock.method(s3, 'getSignedUploadUrl');
    const other = await authenticate(app, 'admin.user@test.com');
    let response;
    for (let i = 0; i < 31; i++) {
      response = await create();
      if (response.statusCode === 429) break;
      assert.equal(response.statusCode, 200);
    }
    assert.equal(response.statusCode, 429);
    const calls = signing.mock.calls.length;
    assert.equal((await create()).statusCode, 429);
    assert.equal(signing.mock.calls.length, calls);
    assert.equal((await create(valid, other)).statusCode, 200, 'another account has its own allowance');
  });

  async function downloadPhoto (url, headers) {
    const redirect = await app.inject({ url, headers });
    assert.equal(redirect.statusCode, StatusCodes.MOVED_TEMPORARILY);
    assert.equal(redirect.headers['cache-control'], 'private, no-store');
    const download = await fetch(redirect.headers.location);
    assert.equal(download.status, StatusCodes.OK);
    assert.equal(download.headers.get('cache-control'), 'private, no-store');
    return download;
  }

  async function expectHiddenPhoto (url) {
    const response = await app.inject(url);
    assert.equal(response.statusCode, StatusCodes.NOT_FOUND);
    assert.equal(response.headers['cache-control'], 'private, no-store');
  }

  await t.test('only signs an image currently attached to its user', async () => {
    const id = 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5';
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const patch = image => app.inject({ method: 'PATCH', url: `/api/users/${id}`, headers: userHeaders, payload: { image } });
    const attached = await patch(filename);
    assert.equal(attached.statusCode, 200);
    const url = attached.json().imageUrl;
    const download = await downloadPhoto(url);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), photo);
    const previewRequest = await downloadPhoto(`${url}?w=160`);
    assert.deepEqual(Buffer.from(await previewRequest.arrayBuffer()), photo);
    for (const path of [url + '/extra', url.replace('/image/', '/other/'), url.replace(id, 'invalid'), url.replace(id, id.toUpperCase()), url + 'x']) {
      assert.equal((await app.inject(path)).statusCode, 404);
    }
    assert.equal((await patch(null)).statusCode, 200);
    assert.equal(await s3.objectExists(`users/${id}/image/${filename}`), false);
    await expectHiddenPhoto(url);
    await expectHiddenPhoto(`${url}?w=160`);
  });

  await t.test('rechecks access to originals and previews after removal or archive', async () => {
    const admin = await authenticate(app, 'admin.user@test.com');
    const plotFile = `${crypto.randomUUID()}.jpg`;
    const sensitiveFile = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', plotFile], ['640x480.jpg', sensitiveFile]]);

    const created = await app.inject({
      method: 'POST',
      url: '/api/plots',
      headers: admin,
      payload: { stage: 'active', Latitude: 37.77, Longitude: -122.43, 'Location Description': 'Cache test', Photos: [plotFile] },
    });
    assert.equal(created.statusCode, StatusCodes.CREATED);
    const plot = created.json();
    const photoUrl = plot.Photos[0];
    const assetPath = photoUrl.replace('/api/assets/', '');

    const origDownload = await downloadPhoto(photoUrl);
    assert.deepEqual(Buffer.from(await origDownload.arrayBuffer()), photo);

    const thumbDownload = await downloadPhoto(`${photoUrl}?w=160`);
    assert.equal(thumbDownload.headers.get('content-type'), 'image/webp');
    const thumbBytes = Buffer.from(await thumbDownload.arrayBuffer());
    const meta = await sharp(thumbBytes).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, 160);
    assert.ok(thumbBytes.length < photo.length);

    const variantKey = `_variants/160/${assetPath}.webp`;
    assert.equal(await s3.objectExists(variantKey), true);

    await expectHiddenPhoto(`/api/assets/${variantKey}`);

    const sensitiveVisit = await app.inject({
      method: 'POST',
      url: '/api/maintenance-records',
      headers: admin,
      payload: { plotId: plot.id, date: '2026-09-03', observations: ['Vandalism'], submissionId: crypto.randomUUID(), photos: [{ upload: sensitiveFile }] },
    });
    assert.equal(sensitiveVisit.statusCode, StatusCodes.CREATED, sensitiveVisit.body);
    const sensitivePreview = `${sensitiveVisit.json().photos[0].url}?w=160`;
    await expectHiddenPhoto(sensitivePreview);
    await downloadPhoto(sensitivePreview, admin);

    const archivedFile = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', archivedFile]]);
    const replaced = await app.inject({ method: 'PATCH', url: `/api/plots/${plot.id}`, headers: admin, payload: { Photos: [archivedFile] } });
    assert.equal(replaced.statusCode, StatusCodes.OK);
    assert.equal(await s3.objectExists(variantKey), false);
    await expectHiddenPhoto(photoUrl);
    await expectHiddenPhoto(`${photoUrl}?w=160`);

    const archivedPhotoUrl = replaced.json().Photos[0];
    const archivedPreview = `${archivedPhotoUrl}?w=160`;
    await downloadPhoto(archivedPreview);
    const archived = await app.inject({
      method: 'PATCH',
      url: `/api/plots/${plot.id}`,
      headers: admin,
      payload: { expectedStage: 'active', stage: 'archived' },
    });
    assert.equal(archived.statusCode, StatusCodes.OK);
    await expectHiddenPhoto(archivedPhotoUrl);
    await expectHiddenPhoto(archivedPreview);
    await downloadPhoto(archivedPreview, userHeaders);
  });
});
