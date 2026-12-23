import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assetExists, authenticate, build, upload } from '#test/helper.js';
import { findMaintenanceRecordById } from '#models/maintenance-record.js';
import { createPlotCarers } from '#models/plot-carer.js';
import s3 from '#lib/s3.js';
import { cleanupMaintenancePhotos } from '#lib/maintenance-photos.js';

const plotId = '11111111-1111-4111-8111-111111111111';
const draft = (extra = {}) => ({ submissionId: crypto.randomUUID(), plotId: 'recPlotAlpha', date: '2026-09-02', notes: 'A quiet visit', ...extra });

test('maintenance update workflows', async (t) => {
  const app = await build(t);
  let headers;
  t.beforeEach(async () => { headers = await authenticate(app, 'admin.user@test.com'); });
  const create = (payload) => app.inject({ method: 'POST', url: '/api/maintenance-records', headers, payload });
  const edit = (id, payload) => app.inject({ method: 'PATCH', url: `/api/maintenance-records/${id}`, headers, payload });
  const remove = (id, version) => app.inject({ method: 'DELETE', url: `/api/maintenance-records/${id}`, headers, payload: { version } });

  await t.test('each kind of contribution is valid independently and credits the administrator', async () => {
    for (const content of [{ notes: 'Visit note' }, { activity: ['Watered'] }, { observations: ['Nothing stood out'] }]) {
      const response = await create(draft({ notes: undefined, ...content }));
      assert.equal(response.statusCode, 201, response.payload);
      const saved = response.json();
      assert.equal(saved.credit, 'Pocket Gardens team');
      assert.equal(saved.createdById, undefined);
    }
  });

  await t.test('credits the original role on this garden, even after reassignment and correction', async () => {
    const users = await app.prisma.user.findMany({ where: { email: { in: ['admin.user@test.com', 'regular.user@test.com'] } } });
    await createPlotCarers(app.prisma, plotId, users.map(user => user.id));
    assert.equal((await create(draft())).json().authorRole, 'staff');

    const contributor = await authenticate(app, 'regular.user@test.com');
    const post = payload => app.inject({ method: 'POST', url: '/api/maintenance-records', headers: contributor, payload });
    assert.equal((await post(draft({ plotId: 'recPlotBeta' }))).json().authorRole, 'community');
    const payload = draft();
    const saved = (await post(payload)).json();
    assert.equal(saved.authorRole, 'carer');
    assert.equal(saved.credit, 'Community contributor');
    assert.equal(saved.volunteerId, null);
    assert.equal(saved.createdById, undefined);
    await app.prisma.plotAssignedVolunteer.deleteMany({ where: { plotId } });
    await app.prisma.user.update({ where: { email: 'regular.user@test.com' }, data: { role: 'admin' } });
    assert.equal((await edit(saved.id, { version: 1, mutationId: crypto.randomUUID(), notes: 'Corrected' })).json().authorRole, 'carer');
    assert.equal((await post(payload)).json().authorRole, 'carer');
  });

  await t.test('only active staff see sensitive details, even on concurrent retries and direct photo reads', async () => {
    const url = '/api/maintenance-records';
    const author = await authenticate(app, 'regular.user@test.com');
    const capabilities = await app.inject({ url: url + '/capabilities' });
    const taken = 'Plants taken or damaged by someone';
    assert.deepEqual(capabilities.json().sensitiveObservations, [taken, 'Vandalism']);
    assert.ok(capabilities.json().observations.includes(taken));
    assert.equal(capabilities.headers['cache-control'], 'private, no-store');
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const payload = draft({
      observations: [taken, 'Plants look dry'],
      activity: ['Planted'],
      notes: 'Private report',
      planting: 'Private details',
      estNextVisit: '2026-10-14',
      photos: [{ upload: filename }],
      plants: [{ newPlant: { plantName: 'Private visit plant' }, quantity: 2 }],
    });
    const submit = () => app.inject({ method: 'POST', url, payload, headers: author });
    const submissions = await Promise.all([submit(), submit()]);
    assert.deepEqual(submissions.map(r => r.statusCode).sort(), [200, 201]);
    const { id } = submissions[0].json();
    const detail = url + '/' + id;
    function checkPublic (response) {
      assert.equal(response.headers['cache-control'], 'private, no-store');
      assert.ok(!response.body.includes(filename));
      assert.doesNotMatch(response.body, /Private|taken or damaged|Plants look dry/);
      const data = response.json();
      const record = Array.isArray(data) ? data.find(r => r.id === id) : data;
      assert.equal(record.publicSummary, 'Plants lost here. Replanting needed.');
      assert.equal(record.date, payload.date);
      assert.equal(record.staffOnly, undefined);
      assert.match(record.createdAt, /^\d{4}-\d{2}-\d{2}$/);
      assert.match(record.updatedAt, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(record.credit, 'Community contributor');
      assert.equal(record.authorRole, 'community');
      for (const key of ['activity', 'observations', 'photos', 'plants']) assert.deepEqual(record[key], []);
      for (const key of ['notes', 'planting', 'estNextVisit']) assert.equal(record[key], null);
    }
    submissions.forEach(checkPublic);
    const staff = (await app.inject({ url: detail, headers })).json();
    assert.equal(staff.publicSummary, null);
    assert.deepEqual(staff.observations, payload.observations);
    assert.equal(staff.notes, payload.notes);
    assert.equal(staff.plants.length, 1);
    const directory = (await app.inject({ url: '/api/plants/' + staff.plants[0].plantId })).json();
    assert.equal(directory.plantName, 'Private visit plant');
    assert.equal(staff.staffOnly, true);
    assert.match(staff.createdAt, /T/);
    const publicRead = await findMaintenanceRecordById(app.prisma, id);
    assert.deepEqual(publicRead.photos, []);
    assert.deepEqual(publicRead.plants, []);
    const photo = staff.photos[0].url;
    assert.equal((await app.inject({ url: photo, headers })).statusCode, 302);
    const list = (await app.inject({ url, headers })).json();
    assert.equal(list.find(r => r.id === id).notes, payload.notes);
    await app.prisma.user.update({ where: { email: 'admin.user@test.com' }, data: { banned: true } });
    for (const viewer of [undefined, author, headers]) {
      checkPublic(await app.inject({ url, headers: viewer }));
      checkPublic(await app.inject({ url: detail, headers: viewer }));
      assert.equal((await app.inject({ url: photo, headers: viewer })).statusCode, 404);
    }
  });

  await t.test('replays use current visibility and partial edits keep the restriction until staff remove it', async () => {
    const author = await authenticate(app, 'regular.user@test.com');
    const payload = draft();
    const submit = () => app.inject({ method: 'POST', url: '/api/maintenance-records', payload, headers: author });
    const { id } = (await submit()).json();
    const restricted = await edit(id, { version: 1, mutationId: crypto.randomUUID(), observations: ['Vandalism'] });
    assert.equal(restricted.headers['cache-control'], 'private, no-store');
    assert.deepEqual(restricted.json().observations, ['Vandalism']);
    const corrected = await edit(id, { version: 2, mutationId: crypto.randomUUID(), notes: 'Staff correction' });
    assert.equal(corrected.json().notes, 'Staff correction');
    const replay = await submit();
    assert.equal(replay.json().publicSummary, 'Garden damage reported. Attention needed.');
    assert.match(replay.json().editedAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.doesNotMatch(replay.body, /Staff correction|Vandalism/);
    await edit(id, { version: 3, mutationId: crypto.randomUUID(), observations: [], notes: 'Public correction' });
    assert.equal((await submit()).json().notes, 'Public correction');
  });

  await t.test('public queries and photo links follow changes to a visit’s visibility', async () => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const { id, photos } = (await create(draft({ activity: ['Planted'], photos: [{ upload: filename }] }))).json();
    const url = photos[0].url;
    const checkVisibility = async (visible) => {
      const detail = await app.inject({ url: `/api/maintenance-records/${id}` });
      assert.equal(detail.statusCode, 200);
      assert.deepEqual(detail.json().photos, visible ? photos : []);
      assert.deepEqual(detail.json().activity, visible ? ['Planted'] : []);
      assert.equal((await app.inject({ url })).statusCode, visible ? 302 : 404);
    };
    await checkVisibility(true);
    const changes = [
      [['Plants look dry', 'Vandalism'], false],
      [['Plants taken or damaged by someone'], false],
      [['Gaps, or plants missing', 'Something broken'], true],
    ];
    let version = 1;
    for (const [observations, visible] of changes) {
      const response = await edit(id, { version, mutationId: crypto.randomUUID(), observations });
      assert.equal(response.statusCode, 200, response.payload);
      version = response.json().version;
      await checkVisibility(visible);
    }
  });

  await t.test('repeated and concurrent creates recover one record, while changed reuse conflicts', async () => {
    const payload = draft();
    const responses = await Promise.all([create(payload), create(payload)]);
    assert.deepEqual(responses.map(({ statusCode }) => statusCode).sort(), [200, 201]);
    assert.equal(responses[0].json().id, responses[1].json().id);
    assert.equal(await app.prisma.maintenanceRecord.count({ where: { submissionId: payload.submissionId } }), 1);
    assert.equal((await create({ ...payload, notes: 'Different' })).statusCode, 409);
    assert.equal((await create(draft())).statusCode, 201);
  });

  await t.test('retrying a soft-deleted visit leaves it deleted', async () => {
    const payload = draft();
    const created = await create(payload);
    assert.equal(created.statusCode, 201, created.payload);
    await app.prisma.maintenanceRecord.update({ where: { id: created.json().id }, data: { deletedAt: new Date() } });

    const replay = await create(payload);
    assert.equal(replay.statusCode, 410, replay.payload);
    assert.equal(await app.prisma.maintenanceRecord.count({ where: { submissionId: payload.submissionId } }), 1);
  });

  await t.test('validates quiet observation exclusivity, blank notes, future dates and untrusted identity', async () => {
    for (const changes of [
      { authorRole: 'staff' }, { creditKind: 'admin' },
      { observations: ['Nothing stood out', 'Plants look dry'] },
      { notes: '   ' }, { date: '2999-01-01' }, { volunteerId: 'b1111111-1111-4111-8111-111111111111' },
    ]) assert.equal((await create(draft(changes))).statusCode, 422);
  });

  await t.test('stage restrictions apply to new visits, but not already-committed replays', async () => {
    const payload = draft();
    assert.equal((await create(payload)).statusCode, 201);
    await app.prisma.plot.update({ where: { id: plotId }, data: { stage: 'archived' } });
    assert.equal((await create(payload)).statusCode, 200);
    assert.equal((await create(draft())).statusCode, 422);
    await app.prisma.plot.update({ where: { id: plotId }, data: { stage: 'paused' } });
    assert.equal((await create(draft({ activity: ['Watered'] }))).statusCode, 422);
    assert.equal((await create(draft())).statusCode, 201);
  });

  await t.test('photo-only saves replay after staging cleanup and hidden assets cannot get links', async () => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const payload = draft({ notes: undefined, photos: [{ upload: filename }] });
    const response = await create(payload);
    assert.equal(response.statusCode, 201, response.payload);
    const saved = response.json();
    assert.equal(saved.photos.length, 1);
    assert.equal(await assetExists(`_uploads/${filename}`), false);
    assert.equal((await create(payload)).statusCode, 200);
    const linked = await app.inject({ url: saved.photos[0].url });
    assert.equal(linked.statusCode, 302);
    assert.equal(linked.headers['cache-control'], 'private, no-store');
    assert.equal((await app.inject({ url: saved.photos[0].url.replace(filename, 'different.jpg') })).statusCode, 404);
    const importedFile = 'Spring visit.jpg';
    await app.prisma.maintenanceRecordPhoto.update({ where: { id: saved.photos[0].id }, data: { file: importedFile } });
    assert.equal((await app.inject({ url: saved.photos[0].url.replace(filename, encodeURIComponent(importedFile)) })).statusCode, 302);
    await app.prisma.maintenanceRecord.update({ where: { id: saved.id }, data: { deletedAt: new Date() } });
    assert.equal((await app.inject({ url: saved.photos[0].url })).statusCode, 404);
    assert.equal(await assetExists(saved.photos[0].url.replace('/api/assets/', '')), true);
  });

  await t.test('a garden stage change during photo copy rolls back new work', async (t) => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const payload = draft({ activity: ['Watered'], photos: [{ upload: filename }] });
    const copy = s3.copyObject.bind(s3);
    t.mock.method(s3, 'copyObject', async (...args) => {
      await app.prisma.plot.update({ where: { id: plotId }, data: { stage: 'paused' } });
      return copy(...args);
    });
    assert.equal((await create(payload)).statusCode, 422);
    assert.equal(await app.prisma.maintenanceRecord.count({ where: { submissionId: payload.submissionId } }), 0);
    assert.equal(await assetExists(`_uploads/${filename}`), true);
  });

  await t.test('failed staging cleanup never exposes a retained copy through public asset reads', async (t) => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const deletion = t.mock.method(s3, 'deleteObject', async () => { throw new Error('Simulated cleanup outage'); });
    const response = await create(draft({ photos: [{ upload: filename }] }));
    deletion.mock.restore();
    assert.equal(response.statusCode, 201, response.payload);
    const saved = response.json();
    assert.equal(await assetExists(`_uploads/${filename}`), true);
    assert.equal((await app.inject({ url: saved.photos[0].url })).statusCode, 302);
    await app.prisma.maintenanceRecord.update({ where: { id: saved.id }, data: { deletedAt: new Date() } });
    assert.equal((await app.inject({ url: saved.photos[0].url })).statusCode, 404);
    for (const path of [`_uploads/${filename}`, `%5Fuploads/${filename}`, `_uploads%2F${filename}`]) {
      const hidden = await app.inject({ url: `/api/assets/${path}` });
      assert.equal(hidden.statusCode, 404);
      assert.equal(hidden.headers.location, undefined);
    }
    assert.equal(await assetExists(`_uploads/${filename}`), true);
    assert.equal(await assetExists(saved.photos[0].url.replace('/api/assets/', '')), true);
  });

  await t.test('failed photo copies roll back the visit and retain staging for retry', async (t) => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const payload = draft({ photos: [{ upload: filename }] });
    const copy = t.mock.method(s3, 'copyObject', async () => { throw new Error('Simulated storage outage'); });
    assert.equal((await create(payload)).statusCode, 500);
    assert.equal(await app.prisma.maintenanceRecord.count({ where: { submissionId: payload.submissionId } }), 0);
    assert.equal(await assetExists(`_uploads/${filename}`), true);
    copy.mock.restore();
    assert.equal((await create(payload)).statusCode, 201);
  });

  await t.test('an expired commit removes copied photos and retains staging', async (t) => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const copy = t.mock.method(s3, 'copyObject');
    const original = app.prisma;
    const timeout = 2000;
    const runTransaction = (work, options) => original.$transaction(async (tx) => {
      const result = await work(tx);
      await delay(timeout);
      return result;
    }, { ...options, timeout });
    app.prisma = new Proxy(original, {
      get: (target, property) => property === '$transaction' ? runTransaction : Reflect.get(target, property),
    });
    const payload = draft({ photos: [{ upload: filename }] });
    try {
      const response = await create(payload);
      assert.equal(response.statusCode, 500, response.payload);
    } finally {
      app.prisma = original;
    }
    const [, destination] = copy.mock.calls[0].arguments;
    assert.equal(await assetExists(destination), false);
    assert.equal(await assetExists(`_uploads/${filename}`), true);
    assert.equal((await create(payload)).statusCode, 201);
  });

  await t.test('new plant names commit with the visit, replay once, and leave inventory unchanged', async () => {
    const payload = draft({ notes: undefined, plants: [{ newPlant: { plantName: 'Visit-only native' }, quantity: 3 }] });
    const before = await app.prisma.plotPlant.count();
    const response = await create(payload);
    assert.equal(response.statusCode, 201, response.payload);
    assert.equal(response.json().plants[0].name, 'Visit-only native');
    assert.equal(response.json().plants[0].quantity, 3);
    assert.equal((await create(payload)).statusCode, 200);
    assert.equal(await app.prisma.plant.count({ where: { plantName: 'Visit-only native' } }), 1);
    assert.equal(await app.prisma.plotPlant.count(), before);
    const invalid = draft({ plants: [{ newPlant: { plantName: 'Should roll back' } }, { plantId: '00000000-0000-4000-8000-000000000000' }] });
    assert.equal((await create(invalid)).statusCode, 422);
    assert.equal(await app.prisma.plant.count({ where: { plantName: 'Should roll back' } }), 0);
  });

  await t.test('partial legacy corrections preserve missing data and untouched legacy plant rows', async () => {
    const legacy = 'c4444444-4444-4444-8444-444444444444';
    const response = await edit(legacy, { version: 1, mutationId: crypto.randomUUID(), notes: 'Clarified legacy note' });
    assert.equal(response.statusCode, 200, response.payload);
    assert.equal(response.json().date, null);
    assert.equal(response.json().plotId, null);
    assert.equal(response.json().version, 2);
    assert.ok(response.json().editedAt);
    assert.deepEqual(response.json().activity, []);
  });

  await t.test('plant edits preserve repeated imported rows and quantities that were not changed', async () => {
    const recordId = 'c1111111-1111-4111-8111-111111111111';
    const plantId = 'a1111111-1111-4111-8111-111111111111';
    const zero = await app.prisma.maintenanceRecordPlant.create({
      data: { maintenanceRecordId: recordId, plantId, slot: 3, quantity: 0 },
    });
    const before = (await app.inject({ url: `/api/maintenance-records/${recordId}` })).json();
    const retained = before.plants.map(({ id }) => ({ id }));
    const payload = { version: before.version, mutationId: crypto.randomUUID() };
    assert.equal((await edit(recordId, { ...payload, plants: [{ id: crypto.randomUUID() }] })).statusCode, 422);
    assert.equal((await edit(recordId, { ...payload, plants: [...retained, { plantId }] })).statusCode, 422);

    const response = await edit(recordId, { ...payload, plants: [...retained, { newPlant: { plantName: 'New legacy companion' } }] });
    assert.equal(response.statusCode, 200, response.payload);
    const saved = response.json();
    assert.deepEqual(saved.plants.slice(0, retained.length), before.plants);
    assert.equal(saved.plants.at(-1).name, 'New legacy companion');
    const changed = await edit(recordId, {
      version: saved.version,
      mutationId: crypto.randomUUID(),
      plants: saved.plants.map(({ id }) => id === zero.id ? { id, quantity: null } : { id }),
    });
    assert.equal(changed.statusCode, 200, changed.payload);
    assert.equal(changed.json().plants.find(({ id }) => id === zero.id).quantity, null);
  });

  await t.test('edits replay their own result and detect stale or concurrently superseded changes', async () => {
    const payload = draft();
    const saved = (await create(payload)).json();
    const body = { version: saved.version, mutationId: crypto.randomUUID(), notes: 'Corrected note' };
    const responses = await Promise.all([edit(saved.id, body), edit(saved.id, body)]);
    assert.ok(responses.every(({ statusCode }) => statusCode === 200));
    assert.equal(responses[0].json().version, 2);
    assert.equal(responses[0].json().cleanupPending, false);
    assert.equal((await edit(saved.id, { ...body, mutationId: crypto.randomUUID(), notes: 'Stale' })).statusCode, 409);
    const later = await edit(saved.id, { version: 2, mutationId: crypto.randomUUID(), observations: ['Nothing stood out'] });
    assert.equal(later.statusCode, 200);
    assert.equal((await edit(saved.id, body)).statusCode, 409);
    assert.equal((await edit(saved.id, { version: 3, mutationId: crypto.randomUUID(), plotId })).statusCode, 422);
    const replay = await create(payload);
    assert.equal(replay.statusCode, 200);
    assert.equal(replay.json().notes, 'Corrected note');
    assert.deepEqual(replay.json().observations, ['Nothing stood out']);
  });

  await t.test('photo removal commits before erasure and survives storage failure for command retry', async (t) => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const saved = (await create(draft({ photos: [{ upload: filename }] }))).json();
    const photo = saved.photos[0];
    const key = photo.url.replace('/api/assets/', '');
    const remove = t.mock.method(s3, 'deleteObject', async () => { throw new Error('Simulated delete outage'); });
    const body = { version: 1, mutationId: crypto.randomUUID(), photos: [] };
    const response = await edit(saved.id, body);
    assert.equal(response.statusCode, 200, response.payload);
    assert.deepEqual(response.json().photos, []);
    assert.equal(response.json().cleanupPending, true);
    assert.equal(await assetExists(key), true);
    assert.ok((await app.prisma.maintenanceRecordPhoto.findUnique({ where: { id: photo.id } })).pendingRemovalAt);
    assert.equal((await app.inject({ url: photo.url })).statusCode, 404);
    remove.mock.restore();
    await app.prisma.maintenanceRecord.update({ where: { id: saved.id }, data: { deletedAt: new Date() } });
    const command = fileURLToPath(new URL('../../../bin/cleanup-maintenance-photos.js', import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [command]);
    assert.match(stdout, /Removed 1 photos; 0 pending/);
    assert.equal(await assetExists(key), false);
    assert.equal(await app.prisma.maintenanceRecordPhoto.count({ where: { id: photo.id } }), 0);
  });

  await t.test('a rejected replacement cannot erase old evidence or increment its version', async () => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const saved = (await create(draft({ notes: undefined, photos: [{ upload: filename }] }))).json();
    const invalid = await edit(saved.id, { version: 1, mutationId: crypto.randomUUID(), photos: [{ upload: `${crypto.randomUUID()}.jpg` }] });
    assert.equal(invalid.statusCode, 422);
    assert.equal(await assetExists(saved.photos[0].url.replace('/api/assets/', '')), true);
    assert.equal((await app.prisma.maintenanceRecord.findUnique({ where: { id: saved.id } })).version, 1);
    assert.equal((await edit(saved.id, { version: 1, mutationId: crypto.randomUUID(), photos: [] })).statusCode, 422);
    assert.equal((await app.inject({ url: saved.photos[0].url })).statusCode, 302);
  });

  await t.test('cleanup continues past failed entries in an earlier batch', async (t) => {
    const firstId = '00000000-0000-4000-8000-000000000001';
    const secondId = '00000000-0000-4000-8000-000000000002';
    const saved = (await create(draft())).json();
    await app.prisma.maintenanceRecordPhoto.createMany({
      data: [firstId, secondId].map((id) => ({ id, maintenanceRecordId: saved.id, file: 'visit.jpg', pendingRemovalAt: new Date() })),
    });
    t.mock.method(s3, 'deleteObject', async (key) => {
      if (key.includes(firstId)) throw new Error('Simulated storage outage for first photo');
    });
    const removed = await cleanupMaintenancePhotos(app.prisma, { warn () {} }, { limit: 1 });
    assert.equal(removed, 1);
    assert.ok(await app.prisma.maintenanceRecordPhoto.findUnique({ where: { id: firstId } }));
    assert.equal(await app.prisma.maintenanceRecordPhoto.findUnique({ where: { id: secondId } }), null);
  });

  await t.test('a save superseded during cleanup returns conflict', async (t) => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const saved = (await create(draft({ photos: [{ upload: filename }] }))).json();
    const cleaning = Promise.withResolvers();
    const release = Promise.withResolvers();
    const deleteObject = s3.deleteObject.bind(s3);
    let firstCleanup = true;
    t.mock.method(s3, 'deleteObject', async (key) => {
      if (firstCleanup) {
        firstCleanup = false;
        cleaning.resolve();
        await release.promise;
      }
      return deleteObject(key);
    });
    const earlier = edit(saved.id, { version: saved.version, mutationId: crypto.randomUUID(), photos: [] });
    try {
      await Promise.race([cleaning.promise, earlier.then(() => assert.fail('Edit completed before cleanup'))]);
      const newer = await edit(saved.id, { version: saved.version + 1, mutationId: crypto.randomUUID(), notes: 'Newer correction' });
      assert.equal(newer.statusCode, 200, newer.payload);
    } finally {
      release.resolve();
    }
    assert.equal((await earlier).statusCode, 409);
  });

  await t.test('a verified contributor can add a photo update and only an administrator can delete it', async () => {
    const contributor = await authenticate(app, 'regular.user@test.com');
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const response = await app.inject({
      method: 'POST',
      url: '/api/maintenance-records',
      headers: contributor,
      payload: draft({ notes: undefined, photos: [{ upload: filename }] }),
    });
    assert.equal(response.statusCode, 201, response.body);
    const { id, version, photos } = response.json();
    assert.equal(photos.length, 1);
    const denied = await app.inject({ method: 'DELETE', url: `/api/maintenance-records/${id}`, headers: contributor, payload: { version } });
    assert.equal(denied.statusCode, 403);
    assert.equal((await app.inject({ url: `/api/maintenance-records/${id}` })).statusCode, 200);
    assert.equal((await remove(id, version)).statusCode, 204);
  });

  await t.test('anonymous development edits and deletes never inherit admin attribution', async (t) => {
    const saved = (await create(draft())).json();
    const url = `/api/maintenance-records/${saved.id}`;
    const actor = async () => (await app.prisma.maintenanceRecord.findUniqueOrThrow({ where: { id: saved.id } })).lastChangedById;
    const admin = await app.prisma.user.findUniqueOrThrow({ where: { email: 'admin.user@test.com' } });
    const update = version => ({ version, mutationId: crypto.randomUUID(), notes: `Edit ${version}` });
    assert.equal((await edit(saved.id, update(1))).statusCode, 200);
    assert.equal(await actor(), admin.id);

    const overrides = { NODE_ENV: 'development', ALLOW_ANONYMOUS_MAINTENANCE_WRITES: 'true' };
    const previous = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
    t.after(() => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    Object.assign(process.env, overrides);
    const capabilities = await app.inject({ url: '/api/maintenance-records/capabilities' });
    assert.equal(capabilities.json().canManageSensitive, false);
    const sensitive = await app.inject({ method: 'POST', url: '/api/maintenance-records', payload: draft({ observations: ['Vandalism'] }) });
    assert.equal(sensitive.json().authorRole, 'community');
    assert.equal(sensitive.json().notes, null);
    const restricted = '/api/maintenance-records/' + sensitive.json().id;
    const member = await authenticate(app, 'regular.user@test.com');
    for (const [viewer, status] of [[undefined, 401], [member, 403]]) {
      const classify = { ...update(2), observations: ['Vandalism'] };
      assert.equal((await app.inject({ method: 'PATCH', url, headers: viewer, payload: classify })).statusCode, status);
      const options = { url: restricted, headers: viewer };
      assert.equal((await app.inject({ ...options, method: 'PATCH', payload: { ...update(1), observations: [], photos: [] } })).statusCode, status);
      assert.equal((await app.inject({ ...options, method: 'DELETE', payload: { version: 1 } })).statusCode, status);
    }
    assert.equal((await app.inject({ url: restricted, headers })).json().version, 1);
    assert.equal((await remove(sensitive.json().id, 1)).statusCode, 204);
    assert.equal((await app.inject({ method: 'DELETE', url: restricted, payload: { version: 1 } })).statusCode, 204);
    assert.equal((await app.inject({ method: 'PATCH', url, payload: update(2) })).statusCode, 200);
    assert.equal(await actor(), null);
    assert.equal((await edit(saved.id, update(3))).statusCode, 200);
    assert.equal(await actor(), admin.id);
    const removed = await app.inject({ method: 'DELETE', url, payload: { version: 4 } });
    assert.equal(removed.statusCode, 204);
    assert.equal(removed.body, '');
    assert.equal(await actor(), null);
  });

  await t.test('record deletion retains photos, hides staging copies, and never revives on create replay', async (t) => {
    const filename = `${crypto.randomUUID()}.jpg`;
    await upload([['640x480.jpg', filename]]);
    const payload = draft({ photos: [{ upload: filename }] });
    const deletion = t.mock.method(s3, 'deleteObject', async () => { throw new Error('Simulated cleanup outage'); });
    const saved = (await create(payload)).json();
    deletion.mock.restore();
    assert.equal(await assetExists(`_uploads/${filename}`), true);
    assert.equal((await remove(saved.id, 1)).statusCode, 204);
    assert.equal((await remove(saved.id, 1)).statusCode, 204);
    const row = await app.prisma.maintenanceRecord.findUnique({ where: { id: saved.id }, include: { photos: true } });
    assert.ok(row.deletedAt);
    assert.equal(row.version, 2);
    assert.equal(row.photos.length, 1);
    assert.equal(row.photos[0].pendingRemovalAt, null);
    assert.equal(await assetExists(saved.photos[0].url.replace('/api/assets/', '')), true);
    assert.equal((await app.inject({ url: `/api/maintenance-records/${saved.id}` })).statusCode, 404);
    assert.equal((await app.inject({ url: saved.photos[0].url })).statusCode, 404);
    const staging = await app.inject({ url: `/api/assets/_uploads/${filename}` });
    assert.equal(staging.statusCode, 404);
    assert.equal(staging.headers.location, undefined);
    assert.equal((await create(payload)).statusCode, 410);
    assert.equal((await edit(saved.id, { version: 1, mutationId: crypto.randomUUID(), notes: 'Revive' })).statusCode, 404);
    assert.equal(await app.prisma.maintenanceRecord.count({ where: { submissionId: payload.submissionId } }), 1);
  });

  await t.test('delete recovers a committed write when its acknowledgment is lost', async (t) => {
    const saved = (await create(draft())).json();
    const original = app.prisma;
    const records = original.maintenanceRecord;
    const lostAcknowledgment = t.mock.fn(async (options) => {
      await records.updateMany(options);
      throw new Error('Simulated lost delete acknowledgment');
    });
    app.prisma = new Proxy(original, {
      get (target, property) {
        if (property === 'maintenanceRecord') {
          return { updateMany: lostAcknowledgment, findUnique: records.findUnique.bind(records) };
        }
        return Reflect.get(target, property);
      },
    });

    try {
      assert.equal((await remove(saved.id, saved.version)).statusCode, 204);
    } finally {
      app.prisma = original;
    }
    assert.equal(lostAcknowledgment.mock.callCount(), 1);
    assert.equal((await remove(saved.id, saved.version)).statusCode, 204);
    assert.equal((await remove(crypto.randomUUID(), saved.version)).statusCode, 404);
  });

  await t.test('stale deletes conflict; edit/delete races never erase a newer correction silently', async () => {
    const saved = (await create(draft())).json();
    assert.equal((await edit(saved.id, { version: 1, mutationId: crypto.randomUUID(), notes: 'New correction' })).statusCode, 200);
    assert.equal((await remove(saved.id, 1)).statusCode, 409);
    const responses = await Promise.all([
      remove(saved.id, 2),
      edit(saved.id, { version: 2, mutationId: crypto.randomUUID(), notes: 'Concurrent edit' }),
    ]);
    const row = await app.prisma.maintenanceRecord.findUnique({ where: { id: saved.id } });
    if (row.deletedAt) {
      assert.equal(responses[0].statusCode, 204);
      assert.ok([404, 409].includes(responses[1].statusCode));
    } else {
      assert.equal(responses[0].statusCode, 409);
      assert.equal(responses[1].statusCode, 200);
      assert.equal(row.notes, 'Concurrent edit');
    }
  });
});
