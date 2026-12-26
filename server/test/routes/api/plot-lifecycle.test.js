import { test } from 'node:test';
import assert from 'node:assert/strict';
import s3 from '#lib/s3.js';
import { assetExists, authenticate, build, upload } from '#test/helper.js';

test('garden lifecycle', async t => {
  const app = await build(t);
  const { prisma } = app;
  const staff = () => authenticate(app, 'admin.user@test.com');
  const member = () => authenticate(app, 'regular.user@test.com');
  const get = (url, headers) => app.inject({ url, headers });
  const patch = (url, headers, payload) => app.inject({ method: 'PATCH', url, headers, payload });

  await t.test('only supported staff moves create events, with private reasons and a stable activation date', async () => {
    const headers = await staff();
    const regular = await member();
    const plot = await prisma.plot.create({ data: { stage: 'preparing', permissionStatus: 'needed' } });
    const url = '/api/plots/' + plot.id;
    const pause = { stage: 'paused', expectedStage: 'preparing', pauseReason: '  secret  ' };
    assert.equal((await patch(url, regular, pause)).statusCode, 403);
    assert.equal((await get(url + '/stage', regular)).statusCode, 403);
    assert.equal((await get(url + '/stage')).statusCode, 401);
    for (const [body, path] of [
      [{ stage: 'active' }, 'expectedStage'],
      [{ ...pause, pauseReason: ' ' }, 'pauseReason'],
      [{ ...pause, note: 'public' }, 'note'],
      [{ ...pause, stage: 'active' }, 'pauseReason'],
      [{ ...pause, pauseReason: 'x'.repeat(2001) }, 'pauseReason'],
      [{ expectedStage: 'preparing', stage: 'potential' }, 'stage'],
      [{ expectedStage: 'preparing', stage: 'preparing' }, 'stage'],
      [{ expectedStage: 'preparing', stage: 'active', 'Pocket Garden Name': 'Mixed' }, 'stage'],
      [{ permissionStatus: 'invalid' }, 'permissionStatus'],
    ]) {
      const invalid = await patch(url, headers, body);
      assert.equal(invalid.statusCode, 422);
      assert.equal(invalid.json().errors[0].path, path);
    }
    assert.equal(await prisma.plotStageChange.count(), 0);
    const paused = await patch(url, headers, pause);
    assert.equal(paused.statusCode, 200, paused.body);
    assert.ok(!paused.body.includes('secret'));
    assert.ok(!(await get(url, headers)).body.includes('secret'));
    const info = await get(url + '/stage', headers);
    assert.equal(info.headers['cache-control'], 'private, no-store');
    assert.deepEqual(info.json(), { stage: 'paused', allowedTransitions: ['active', 'preparing', 'archived'], pauseReason: 'secret' });
    const move = async (expectedStage, stage, fields) => {
      const response = await patch(url, headers, { expectedStage, stage, ...fields });
      assert.equal(response.statusCode, 200, response.body);
      return response.json();
    };
    await move('paused', 'preparing', { note: '   ' });
    assert.equal((await get(url + '/stage', headers)).json().pauseReason, null);
    const active = await move('preparing', 'active', { note: ' Ready ' });
    const event = await prisma.plotStageChange.findFirst({ where: { toStage: 'active' } });
    assert.equal(active.activeSince, event.createdAt.toISOString());
    assert.equal(event.note, 'Ready');
    assert.equal(active.latestVisitDate, null);
    assert.equal(active.permissionStatus, 'needed');
    await move('active', 'paused', { pauseReason: 'second' });
    assert.equal((await get(url + '/stage', headers)).json().pauseReason, 'second');
    assert.equal((await move('paused', 'active')).activeSince, active.activeSince);
    assert.equal(await prisma.plotStageChange.count(), 5);
  });

  await t.test('concurrent moves from the same stage commit exactly one change', async () => {
    const admin = await staff();
    const plot = await prisma.plot.create({ data: { stage: 'preparing' } });
    const url = '/api/plots/' + plot.id;
    const replies = await Promise.all([
      patch(url, admin, { expectedStage: 'preparing', stage: 'active' }),
      patch(url, admin, { expectedStage: 'preparing', stage: 'paused', pauseReason: 'Awaiting approval' }),
    ]);
    assert.deepEqual(replies.map(reply => reply.statusCode).sort(), [200, 409]);
    const winner = replies.find(reply => reply.statusCode === 200).json();
    const changes = await prisma.plotStageChange.findMany({ where: { plotId: plot.id } });
    assert.deepEqual(changes.map(change => change.toStage), [winner.stage]);
    assert.equal(winner.activeSince, winner.stage === 'active' ? changes[0].createdAt.toISOString() : null);
  });

  await t.test('initial active creation is timestamped once, imports remain unknown', async () => {
    const headers = await member();
    assert.equal((await get('/api/plots/recPlotAlpha')).json().activeSince, null);
    const payload = { stage: 'active', Latitude: 37, Longitude: -122, 'Location Description': 'gate', submissionId: crypto.randomUUID() };
    const create = () => app.inject({ method: 'POST', url: '/api/plots', headers, payload });
    const created = (await create()).json();
    assert.ok(Date.parse(created.activeSince));
    assert.equal((await create()).json().activeSince, created.activeSince);
    assert.equal(await prisma.plotStageChange.count(), 0);
  });

  await t.test('History paginates across visits and staff changes without exposing sensitive fields', async () => {
    const admin = await staff();
    const plot = await prisma.plot.create({ data: { stage: 'active' } });
    const url = '/api/plots/' + plot.id;
    await patch(url, admin, { expectedStage: 'active', stage: 'paused', pauseReason: 'secret' });
    await prisma.maintenanceRecord.createMany({
      data: [
        { airtableId: 'hidden', deletedAt: new Date() },
        { airtableId: 'undated' },
        { airtableId: 'sensitive', date: new Date('2001-01-01'), notes: 'secret', observations: ['Vandalism'] },
      ].map(row => ({ plotId: plot.id, activity: [], ...row })),
    });
    for (const viewer of [undefined, await member(), admin]) {
      const page = await get(url + '/history?pageSize=2', viewer);
      assert.equal(page.statusCode, 200, page.body);
      assert.equal(page.headers['cache-control'], 'private, no-store');
      assert.equal(page.headers['x-next-offset'], '2');
      const [change, visit] = page.json();
      assert.equal(change.kind, 'stageChange');
      assert.equal(change.authorRole, 'staff');
      assert.equal(change.staffPauseReason, viewer === admin ? 'secret' : undefined);
      assert.equal(visit.kind, 'visit');
      if (viewer !== admin) {
        assert.ok(visit.publicSummary);
        assert.doesNotMatch(page.body, /secret|staffPauseReason/);
      }
      const rest = await get(url + '/history?pageSize=2&offset=2', viewer);
      assert.deepEqual(rest.json().map(entry => entry.date), [null]);
      assert.equal(rest.headers['x-next-offset'], undefined);
      assert.equal((await get('/api/maintenance-records/' + change.id, viewer)).statusCode, 404);
    }
  });

  await t.test('archiving during a photo replacement keeps the original and rolls back the copy', async t => {
    const admin = await staff();
    const url = '/api/plots/recPlotAlpha';
    const files = [crypto.randomUUID() + '.jpg', crypto.randomUUID() + '.jpg'];
    await upload(files.map(file => ['640x480.jpg', file]));
    const saved = await patch(url, admin, { Photos: [files[0]] });
    assert.equal(saved.statusCode, 200, saved.body);
    const original = saved.json().Photos;
    const copy = s3.copyObject;
    let copied;
    t.mock.method(s3, 'copyObject', async (source, target, etag) => {
      await copy(source, target, etag);
      copied = target;
      const archived = await patch(url, admin, { expectedStage: 'active', stage: 'archived' });
      assert.equal(archived.statusCode, 200, archived.body);
    });

    const rejected = await patch(url, admin, { Photos: [files[1]] });
    assert.equal(rejected.statusCode, 409, rejected.body);
    assert.equal(rejected.json().code, 'ARCHIVED');
    assert.deepEqual((await get(url, admin)).json().Photos, original);
    assert.ok(await assetExists(original[0].replace('/api/assets/', '')));
    assert.ok(copied);
    assert.equal(await assetExists(copied), false);
    assert.ok(await assetExists('_uploads/' + files[1]));
  });

  await t.test('ordinary detail edits tolerate concurrent non-archive moves while enforcing live firstPlanted rules', async t => {
    const admin = await staff();
    const plot = await prisma.plot.create({ data: { name: 'Live edit', stage: 'active' } });
    const url = '/api/plots/' + plot.id;
    const files = [crypto.randomUUID() + '.jpg', crypto.randomUUID() + '.jpg'];
    await upload(files.map(file => ['640x480.jpg', file]));
    const copy = s3.copyObject;
    let move;
    t.mock.method(s3, 'copyObject', async (source, target, etag) => {
      await copy(source, target, etag);
      if (move) {
        const next = move;
        move = null;
        assert.equal((await patch(url, admin, next)).statusCode, 200);
      }
    });
    move = { expectedStage: 'active', stage: 'paused', pauseReason: 'Temporary hold' };
    const updated = await patch(url, admin, { 'Pocket Garden Name': 'Renamed during pause', Photos: [files[0]] });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(updated.json().stage, 'paused');
    assert.equal(updated.json()['Pocket Garden Name'], 'Renamed during pause');

    await prisma.plot.update({ where: { id: plot.id }, data: { stage: 'active' } });
    move = { expectedStage: 'active', stage: 'paused', pauseReason: 'Paused before firstPlanted' };
    const invalid = await patch(url, admin, { firstPlanted: '2026-10-01', Photos: [files[1]] });
    assert.equal(invalid.statusCode, 422, invalid.body);
    assert.equal(invalid.json().errors[0].path, 'firstPlanted');
  });

  await t.test('archive is terminal from every named stage and protects visits, photos, and discovery', async () => {
    const admin = await staff();
    const regular = await member();
    for (const expectedStage of ['potential', 'preparing', 'paused']) {
      const plot = await prisma.plot.create({ data: { name: 'Closed site', stage: expectedStage } });
      const response = await patch('/api/plots/' + plot.id, admin, { expectedStage, stage: 'archived' });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.json().stage, 'archived');
    }
    const plot = await prisma.plot.create({
      data: { name: 'Closed site', stage: 'active', photos: { create: { file: 'old.jpg' } } },
      include: { photos: true },
    });
    const url = '/api/plots/' + plot.id;
    const visit = await prisma.maintenanceRecord.create({
      data: { airtableId: 'closed-visit', activity: [], plotId: plot.id, photos: { create: { file: 'old.jpg' } } },
      include: { photos: true },
    });
    const record = '/api/maintenance-records/' + visit.id;
    assert.equal((await patch(url, admin, { expectedStage: 'active', stage: 'archived' })).statusCode, 200);
    for (const path of [url, url + '/history', url + '/photos', record,
      '/api/assets/plot_photos/' + plot.photos[0].id + '/file/old.jpg',
      '/api/assets/maintenance_record_photos/' + visit.photos[0].id + '/file/old.jpg']) {
      const hidden = await get(path);
      assert.equal(hidden.statusCode, 404, path);
      assert.equal(hidden.headers['cache-control'], 'private, no-store');
      assert.equal((await get(path, regular)).statusCode, path.includes('/assets/') ? 302 : 200);
    }
    assert.deepEqual((await get('/api/plots?search=' + plot.id)).json(), []);
    assert.deepEqual((await get('/api/maintenance-records?plotId=' + plot.id)).json(), []);
    assert.equal((await get(url + '/edit', admin)).statusCode, 409);
    assert.equal((await get(url + '/edit-access', admin)).json().canEdit, false);
    assert.equal((await patch(url, admin, { Photos: [] })).statusCode, 409);
    assert.equal((await patch(url, admin, { expectedStage: 'archived', stage: 'active' })).statusCode, 409);
    assert.equal((await patch(record, admin, { version: 1, mutationId: crypto.randomUUID(), notes: 'no' })).statusCode, 422);
    assert.equal((await app.inject({ method: 'DELETE', url: record, headers: admin, payload: { version: 1 } })).statusCode, 422);
    assert.deepEqual((await get('/api/plots?search=Closed')).json(), []);
    assert.equal((await get('/api/plots?search=Closed', regular)).json().length, 4);
    assert.deepEqual((await app.inject({ method: 'POST', url: '/api/plots/nearby', payload: { latitude: 37, longitude: -122, search: 'Closed' } })).json(), []);
    const orphan = await prisma.maintenanceRecord.create({ data: { activity: [], airtableId: 'orphan' } });
    assert.ok((await get('/api/maintenance-records')).json().some(row => row.id === orphan.id));
  });
});
