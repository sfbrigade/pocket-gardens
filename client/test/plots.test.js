import { createQueryClient } from '../src/query-client.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cacheUpdatedPlot, exploreQueryOptions, plotPlantQueryOptions, plotQueryOptions, plotsQueryOptions } from '../src/plots.js';

const requests = [];
let respond;
const bounds = { north: 37.82, south: 37.75, east: -122.38, west: -122.45 };
const garden = { id: 'garden', Latitude: 37.78, Longitude: -122.42 };

test('viewport plot queries', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    const params = Object.fromEntries(new URL(url, 'http://localhost').searchParams);
    requests.push({ params, signal });
    const { data, headers, status } = await respond({ params });
    return Response.json(data, { headers, status });
  });
  t.beforeEach(() => { requests.length = 0; });

  await t.test('loads all pages for the same bounds and skips invalid coordinates', async () => {
    const firstPage = Array.from({ length: 100 }, (_, id) => ({ ...garden, id: String(id) }));
    respond = async ({ params }) => params.offset
      ? { data: [garden, { id: 'missing' }, { ...garden, Latitude: null }], headers: {} }
      : { data: firstPage, headers: { 'x-next-offset': '100' } };
    const controller = new AbortController();
    const plots = await plotsQueryOptions(bounds).queryFn({ signal: controller.signal });
    assert.equal(plots.length, 101);
    const expected = Object.fromEntries(new URLSearchParams({ ...bounds, pageSize: 100 }));
    const params = requests.map(request => request.params);
    assert.deepEqual(params, [expected, { ...expected, offset: '100' }]);
    assert.ok(requests.every(({ signal }) => signal === controller.signal));
  });

  await t.test('preserves HTTP and network errors instead of returning partial plots', async () => {
    for (const status of [undefined, 503]) {
      respond = async ({ params }) => {
        if (!params.offset) return { data: [garden], headers: { 'x-next-offset': '100' } };
        if (status) return { status, data: { message: 'Unable to load gardens' } };
        throw new TypeError('Offline');
      };
      await assert.rejects(plotsQueryOptions(bounds).queryFn({}), { name: 'ApiError', status });
    }
  });
});

test('nearby queries isolate rounded origins, post a private body and follow pagination', async (t) => {
  const params = { page: 2, area: bounds };
  const origin = { latitude: 37.77, longitude: -122.43 };
  const query = exploreQueryOptions(params, origin);
  assert.ok(!query.meta?.public);
  assert.equal(query.gcTime, 0);
  assert.notDeepEqual(query.queryKey, exploreQueryOptions(params).queryKey);
  assert.notDeepEqual(query.queryKey, exploreQueryOptions(params, { ...origin, latitude: 37.78 }).queryKey);
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/plots/nearby');
    assert.equal(options.method, 'POST');
    assert.equal(options.signal, controller.signal);
    assert.deepEqual(JSON.parse(options.body), { ...origin, ...bounds, pageSize: 25, offset: 25 });
    return Response.json([garden], { headers: { 'X-Next-Offset': '50' } });
  });
  assert.deepEqual(await query.queryFn({ signal: controller.signal }), { plots: [garden], hasNext: true });
});

test('permission edits refresh preview notices and invalidate Explore', async () => {
  const client = createQueryClient();
  const viewport = plotsQueryOptions(bounds).queryKey;
  const list = exploreQueryOptions({ page: 1 }).queryKey;
  client.setQueryData(viewport, [garden]);
  client.setQueryData(list, { plots: [garden] });
  await cacheUpdatedPlot(client, { ...garden, permissionStatus: 'confirmed' }, ['permissionStatus']);
  assert.equal(client.getQueryData(viewport)[0].permissionStatus, 'confirmed');
  assert.equal(client.getQueryState(list).isInvalidated, true);
  client.clear();
});

test('route key normalization uppercases canonical Display IDs, lowercases UUIDs, and preserves legacy IDs', () => {
  assert.deepEqual(plotQueryOptions('pg-0001').queryKey, ['plot', 'PG-0001', 'anonymous']);
  assert.deepEqual(plotQueryOptions('Pg-10000').queryKey, ['plot', 'PG-10000', 'anonymous']);
  const uuid = '11111111-1111-4111-8111-11111111111A';
  assert.deepEqual(plotQueryOptions(uuid).queryKey, ['plot', uuid.toLowerCase(), 'anonymous']);
  for (const id of ['pg-0000', 'pg-001', 'pg-00001', 'pg-2147483648', 'recPlotAlpha', `pg_${uuid}`]) {
    assert.deepEqual(plotQueryOptions(id).queryKey, ['plot', id, 'anonymous']);
  }
  assert.deepEqual(plotPlantQueryOptions('pg-0001', 'A2222222-2222-4222-8222-222222222222').queryKey, [
    'plot-plant', 'a2222222-2222-4222-8222-222222222222', 'PG-0001', 'anonymous',
  ]);
});

test('a UUID edit supersedes pending Display ID reads without cancelling another garden', async t => {
  const client = createQueryClient();
  t.after(() => client.clear());
  const plot = { id: '11111111-1111-4111-8111-111111111111', displayId: 'PG-0001', gardenCareNote: 'Updated' };
  const alias = plotQueryOptions('pg-0001').queryKey;
  const plant = plotPlantQueryOptions('pg-0001', 'plant').queryKey;
  const other = plotPlantQueryOptions('pg-0002', 'plant').queryKey;
  const pending = Promise.withResolvers();
  const reads = [alias, other].map(queryKey => client.prefetchQuery({ queryKey, queryFn: () => pending.promise }));
  client.setQueryData(plant, null);

  await cacheUpdatedPlot(client, plot, ['gardenCareNote']);
  pending.resolve('old response');
  await Promise.all(reads);
  assert.deepEqual(client.getQueryData(alias), plot);
  assert.ok(client.getQueryState(alias).isInvalidated);
  assert.ok(client.getQueryState(plant).isInvalidated);
  assert.equal(client.getQueryData(other), 'old response');

  await cacheUpdatedPlot(client, { ...plot, stage: 'active' }, ['stage'], 'pG-0001');
  assert.equal(client.getQueryData(plotQueryOptions(plot.id).queryKey).stage, 'active');
  assert.equal(client.getQueryData(alias).stage, 'active');
});
