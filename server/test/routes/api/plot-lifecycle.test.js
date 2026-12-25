import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authenticate, build } from '#test/helper.js';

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
    for (const body of [
      { stage: 'active' }, { ...pause, pauseReason: ' ' }, { ...pause, note: 'public' },
      { ...pause, stage: 'active' }, { ...pause, pauseReason: 'x'.repeat(2001) },
      { expectedStage: 'preparing', stage: 'potential' }, { expectedStage: 'preparing', stage: 'preparing' },
    ]) assert.equal((await patch(url, headers, body)).statusCode, 422);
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
});
