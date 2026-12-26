import { createQueryClient } from '../src/query-client.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cacheUpdatedPlot, exploreQueryOptions, isGardenDisplayId, normalizePlotRouteKey, plotDetailQueries, plotPlantQueryOptions, plotQueryOptions, plotsQueryOptions } from '../src/plots.js';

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
  assert.equal(query.meta.public, false);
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
  assert.equal(isGardenDisplayId('PG-0001'), true);
  assert.equal(isGardenDisplayId('pg-10000'), true);
  assert.equal(isGardenDisplayId('PG-0000'), false);
  assert.equal(isGardenDisplayId('PG-001'), false);
  assert.equal(isGardenDisplayId('PG-00001'), false);
  assert.equal(isGardenDisplayId('PG-2147483648'), false);

  assert.equal(normalizePlotRouteKey('pg-0001'), 'PG-0001');
  assert.equal(normalizePlotRouteKey('Pg-10000'), 'PG-10000');
  assert.equal(normalizePlotRouteKey('11111111-1111-4111-8111-111111111111'), '11111111-1111-4111-8111-111111111111');
  assert.equal(normalizePlotRouteKey('11111111-1111-4111-8111-11111111111A'), '11111111-1111-4111-8111-11111111111a');
  assert.equal(normalizePlotRouteKey('recPlotAlpha'), 'recPlotAlpha');
  assert.equal(normalizePlotRouteKey('pg_11111111-1111-4111-8111-111111111111'), 'pg_11111111-1111-4111-8111-111111111111');
  assert.deepEqual(plotQueryOptions('pg-0001').queryKey, ['plot', 'PG-0001']);
  assert.deepEqual(plotPlantQueryOptions('pg-0001', 'A2222222-2222-4222-8222-222222222222').queryKey, [
    'plot-plant', 'a2222222-2222-4222-8222-222222222222', 'PG-0001',
  ]);
});

test('cacheUpdatedPlot syncs and invalidates cached UUID and mixed-case Display ID entries', async () => {
  const client = createQueryClient();
  const uuid = '11111111-1111-4111-8111-111111111111';
  const plantId = 'a2222222-2222-4222-8222-222222222222';
  const initial = { id: uuid, displayId: 'PG-0001', 'Pocket Garden Name': 'Original', gardenCareNote: 'Old' };
  const uuidKey = plotQueryOptions(uuid).queryKey;
  const aliasKey = plotQueryOptions('pg-0001').queryKey;
  const plantAliasKey = plotPlantQueryOptions('pg-0001', plantId).queryKey;
  client.setQueryData(uuidKey, initial);
  client.setQueryData(aliasKey, initial);
  client.setQueryData(plantAliasKey, { garden: { id: uuid, displayId: 'PG-0001' } });

  // Edit via canonical UUID route must also update and invalidate cached Display ID entry.
  await cacheUpdatedPlot(client, { ...initial, gardenCareNote: 'Updated' }, ['gardenCareNote'], uuid);
  assert.equal(client.getQueryData(uuidKey).gardenCareNote, 'Updated');
  assert.equal(client.getQueryData(aliasKey).gardenCareNote, 'Updated');
  assert.equal(client.getQueryState(aliasKey).isInvalidated, true);
  assert.equal(client.getQueryState(plantAliasKey).isInvalidated, true);

  // Edit via lowercase Display ID route matches normalized pending/cached query keys.
  assert.equal(plotDetailQueries(uuid, 'pg-0001', 'PG-0001').predicate({ queryKey: ['plot', 'PG-0001'], state: {} }), true);
  client.clear();
});
