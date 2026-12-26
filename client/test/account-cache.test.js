import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountSignal, clearAccountQueries } from '../src/auth-session.js';
import { cacheUpdatedPlot, exploreQueryOptions, plotPhotosOptions, plotPlantQueryOptions, plotQueryOptions, plotsQueryOptions } from '../src/plots.js';
import { maintenanceCapabilitiesOptions, maintenanceHistoryOptions, maintenanceRecordOptions, refreshMaintenance } from '../src/Maintenance/maintenance-queries.js';
import { adminVisitorReportsOptions } from '../src/Admin/VisitorReports/visitor-report-queries.js';
import { createQueryClient } from '../src/query-client.js';

const bounds = { north: 2, west: 0, south: 0, east: 2 };
const viewport = plotsQueryOptions(bounds).queryKey;
const explore = exploreQueryOptions({ query: '', area: bounds, page: 2 }).queryKey;

test('identity changes abort and clear garden reads and private work', async t => {
  const client = createQueryClient();
  t.after(() => client.clear());
  const account = accountSignal(client);
  const privateKeys = [
    plotPlantQueryOptions('garden', 'plant').queryKey, ['plot', 'garden', 'old'], viewport, explore,
    ['plot-capabilities'], ['plot-editor', 'old', 'garden', true],
    ['plot-edit-access', 'garden', 'old'], ['users', 'old'], ['admin-plants', 'list', '', 1],
    adminVisitorReportsOptions({ status: 'pending', page: 1 }).queryKey,
    ['people', 'person'], ['unknown'],
  ];
  const pending = Promise.withResolvers();
  const queries = [
    ...privateKeys.map(queryKey => ({ queryKey })),
    plotPhotosOptions('garden', 'old:true'),
    maintenanceHistoryOptions('garden', 'old:true'),
    maintenanceCapabilitiesOptions('old:true'),
    maintenanceRecordOptions('record', 'old:true'),
  ];
  const requests = queries.map(options => {
    const { queryKey } = options;
    client.setQueryData(queryKey, 'cached');
    let requestSignal;
    const result = client.fetchQuery({
      ...options,
      queryFn: ({ signal }) => {
        requestSignal = signal;
        return pending.promise;
      },
    });
    return { queryKey, requestSignal, result };
  });
  clearAccountQueries(client);
  assert.ok(account.aborted);
  assert.equal(accountSignal(client).aborted, false);
  pending.resolve('fresh');
  const settled = await Promise.allSettled(requests.map(request => request.result));
  for (const [index, { queryKey, requestSignal }] of requests.entries()) {
    assert.ok(requestSignal.aborted);
    assert.equal(settled[index].status, 'rejected');
    assert.equal(client.getQueryData(queryKey), undefined);
  }
});

test('garden updates only seed public fields and invalidate public lists', async t => {
  const client = createQueryClient();
  t.after(() => client.clear());
  const plot = { id: 'garden', stage: 'preparing' };
  client.setQueryData(viewport, [{ ...plot, stage: 'potential' }]);
  client.setQueryData(explore, { plots: [], hasNext: false });
  client.setQueryData(['plot-capabilities'], { canCreatePlot: true });
  await cacheUpdatedPlot(client, { ...plot, staffPermissionNotes: 'secret', editableFields: ['stage'] }, ['stage', 'staffPermissionNotes'], 'alias');
  for (const id of ['alias', 'garden']) assert.deepEqual(client.getQueryData(['plot', id, 'anonymous']), plot);
  assert.deepEqual(client.getQueryData(viewport), [plot]);
  assert.ok(client.getQueryState(explore).isInvalidated);
  assert.equal(client.getQueryState(['plot-capabilities']).isInvalidated, false);
});

test('archiving updates cached Explore and plant actions before any refetch', async t => {
  const client = createQueryClient();
  t.after(() => client.clear());
  const garden = { id: 'garden', stage: 'active' };
  const results = exploreQueryOptions({ query: '', page: 1 }, null, 'staff').queryKey;
  const detail = plotPlantQueryOptions('alias', 'plant', 'staff').queryKey;
  const other = plotPlantQueryOptions('other', 'plant', 'staff').queryKey;
  client.setQueryData(results, { plots: [garden], hasNext: true });
  client.setQueryData(explore, { plots: [garden], hasNext: false });
  client.setQueryData(detail, { garden });
  client.setQueryData(other, { garden: { id: 'other' }, otherGardens: [garden] });
  const archived = { ...garden, stage: 'archived' };
  await cacheUpdatedPlot(client, archived, ['stage'], 'alias', 'staff');
  assert.deepEqual(client.getQueryData(results), { plots: [archived], hasNext: true });
  assert.deepEqual(client.getQueryData(detail).garden, archived);
  assert.deepEqual(client.getQueryData(other).otherGardens, []);
  assert.deepEqual(client.getQueryData(explore).plots, [garden]);
});

test('guest reads omit credentials and a denied refresh clears stale garden details even offline', async t => {
  const client = createQueryClient({ queries: { retry: false } });
  t.after(() => client.clear());
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([], { status: 200 }));
  const garden = plotQueryOptions('garden');
  await client.fetchQuery(garden);
  await client.fetchQuery(plotsQueryOptions(bounds));
  await client.fetchQuery(exploreQueryOptions({ query: '', page: 1 }, { latitude: 37, longitude: -122 }));
  await client.fetchQuery(plotPlantQueryOptions('garden', 'plant'));
  await client.fetchQuery(plotPhotosOptions('garden', 'anonymous'));
  await client.fetchInfiniteQuery(maintenanceHistoryOptions('garden', 'anonymous'));
  assert.equal(fetch.mock.calls.length, 6);
  for (const call of fetch.mock.calls) assert.equal(call.arguments[1].credentials, 'omit');
  await client.fetchInfiniteQuery(maintenanceHistoryOptions('garden', 'staff:true'));
  assert.equal(fetch.mock.calls.at(-1).arguments[1].credentials, 'same-origin');

  const row = { id: 'garden', stage: 'active' };
  client.setQueryData(garden.queryKey, row);
  client.setQueryData(viewport, [row]);
  client.setQueryData(explore, { plots: [row, { id: 'other' }], hasNext: false });
  const planting = plotPlantQueryOptions('alias', 'plant').queryKey;
  client.setQueryData(planting, { garden: row });
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 404 }));
  assert.equal(await client.fetchQuery(garden), null);
  assert.deepEqual(client.getQueryData(viewport), []);
  assert.deepEqual(client.getQueryData(explore).plots, [{ id: 'other' }]);
  assert.equal(client.getQueryData(planting), null);
  fetch.mock.mockImplementationOnce(async () => { throw new Error('Offline'); });
  await assert.rejects(client.fetchQuery(garden));
  assert.equal(client.getQueryData(garden.queryKey), null);
});

test('care edits refresh one garden including legacy links, identity changes refresh other garden lists', async t => {
  const client = createQueryClient();
  t.after(() => client.clear());
  const garden = { id: 'garden', stage: 'archived', gardenCareNote: 'New instructions' };
  const legacy = plotPlantQueryOptions('alias', 'plant').queryKey;
  const missing = plotPlantQueryOptions('missing', 'plant').queryKey;
  const other = plotPlantQueryOptions('other', 'plant').queryKey;
  client.setQueryData(legacy, { garden });
  client.setQueryData(missing, null);
  client.setQueryData(other, { garden: { id: 'other' } });
  await cacheUpdatedPlot(client, garden, ['gardenCareNote']);
  assert.ok(client.getQueryState(legacy).isInvalidated);
  assert.equal(client.getQueryState(missing).isInvalidated, false);
  assert.equal(client.getQueryState(other).isInvalidated, false);
  await refreshMaintenance(client, 'other');
  assert.ok(client.getQueryState(other).isInvalidated);
  assert.equal(client.getQueryState(missing).isInvalidated, false);
  await cacheUpdatedPlot(client, garden, ['stage']);
  assert.ok(client.getQueryState(missing).isInvalidated);
});

test('a maintenance save cancels a possible Display ID read but leaves other gardens loading', async t => {
  const client = createQueryClient();
  t.after(() => client.clear());
  const displayAlias = plotPlantQueryOptions('pg-0001', 'plant').queryKey;
  const other = plotPlantQueryOptions('22222222-2222-4222-8222-222222222222', 'plant').queryKey;
  const pending = Promise.withResolvers();
  const reads = [displayAlias, other].map(queryKey => client.prefetchQuery({ queryKey, queryFn: () => pending.promise }));
  await refreshMaintenance(client, '11111111-1111-4111-8111-111111111111');
  pending.resolve('result');
  await Promise.all(reads);
  assert.equal(client.getQueryData(displayAlias), undefined);
  assert.equal(client.getQueryData(other), 'result');
});
