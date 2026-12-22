import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authenticate, build } from '#test/helper.js';

test('garden gallery lists only visible visit photos across History pages', async (t) => {
  const app = await build(t);
  const { prisma } = app;
  const plot = await prisma.plot.create({ data: { airtableId: 'recGallery' } });
  const get = (id, headers) => app.inject({ url: `/api/plots/${id}/photos`, headers });
  const missing = await get('recMissing');
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.headers['cache-control'], 'private, no-store');
  assert.deepEqual((await get(plot.id)).json(), { visits: [] });

  const visit = (airtableId, fields = {}, photos = [{ file: 'photo.jpg' }]) => prisma.maintenanceRecord.create({
    data: {
      airtableId,
      plotId: plot.id,
      activity: [],
      creditKind: 'community',
      photos: { create: photos },
      ...fields,
    },
    include: { photos: { orderBy: { position: 'asc' } } },
  });
  const newest = await visit('future', { date: new Date('2999-01-01'), notes: 'Not in gallery' }, [
    { file: 'second.jpg', position: 2 },
    { file: 'first.jpg', position: 1 },
    { file: 'removed.jpg', pendingRemovalAt: new Date() },
  ]);
  await prisma.maintenanceRecord.createMany({
    data: Array.from({ length: 21 }, (_, index) => ({
      airtableId: `no-photo-${index}`, plotId: plot.id, activity: [], date: new Date('2026-01-01'),
    })),
  });
  const oldest = await visit('undated');
  await visit('deleted', { deletedAt: new Date() });
  await visit('invalid', {}, [{ file: '../bad.jpg' }, { file: null }]);
  await visit('other-garden', { plotId: '11111111-1111-4111-8111-111111111111' });
  const incident = await visit('incident', { observations: ['Vandalism', 'Plants look dry'] });
  const damage = await visit('damage', { observations: ['Plants taken or damaged by someone'] });

  const response = await get(plot.airtableId);
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'private, no-store');
  const { visits } = response.json();
  assert.deepEqual(visits.map(record => record.id), [newest.id, oldest.id]);
  assert.deepEqual(visits[0], {
    id: newest.id,
    date: '2999-01-01',
    credit: 'Community contributor',
    photos: newest.photos.slice(1).map(({ id, file }) => ({ id, url: `/api/assets/maintenance_record_photos/${id}/file/${file}` })),
  });
  assert.equal(visits[1].date, null);
  const member = await get(plot.id, await authenticate(app, 'regular.user@test.com'));
  assert.deepEqual(member.json(), response.json());
  const staff = await get(plot.id, await authenticate(app, 'admin.user@test.com'));
  assert.equal(staff.headers['cache-control'], 'private, no-store');
  assert.deepEqual(staff.json().visits.map(record => record.id), [newest.id, ...[oldest.id, incident.id, damage.id].sort()]);
});
