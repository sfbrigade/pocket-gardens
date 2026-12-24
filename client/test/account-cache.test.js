import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountSignal, clearAccountQueries } from '../src/auth-session.js';
import { cacheUpdatedPlot, exploreQueryOptions, plotPhotosOptions, plotsQueryOptions } from '../src/plots.js';
import { maintenanceCapabilitiesOptions, maintenanceHistoryOptions, maintenanceRecordOptions } from '../src/Maintenance/maintenance-queries.js';
import { createQueryClient } from '../src/query-client.js';

const bounds = { north: 2, west: 0, south: 0, east: 2 };
const viewport = plotsQueryOptions(bounds).queryKey;
const explore = exploreQueryOptions({ query: '', area: bounds, page: 2 }).queryKey;

test('identity changes preserve public garden reads while aborting private work', async t => {
  const client = createQueryClient();
  t.after(() => client.clear());
  const account = accountSignal(client);
  const publicKeys = [['plot', 'garden'], viewport, explore];
  const privateKeys = [
    ['plot-capabilities'], ['plot-editor', 'old', 'garden', true],
    ['plot-edit-access', 'garden', 'old'], ['users', 'old'], ['admin-plants', 'list', '', 1],
    ['people', 'person'], ['unknown'],
  ];
  const pending = Promise.withResolvers();
  const queries = [
    ...[...publicKeys, ...privateKeys].map(queryKey => ({ queryKey })),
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
    const kept = publicKeys.includes(queryKey);
    assert.equal(requestSignal.aborted, !kept);
    assert.equal(settled[index].status, kept ? 'fulfilled' : 'rejected');
    assert.equal(client.getQueryData(queryKey), kept ? 'fresh' : undefined);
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
  for (const id of ['alias', 'garden']) assert.deepEqual(client.getQueryData(['plot', id]), plot);
  assert.deepEqual(client.getQueryData(viewport), [plot]);
  assert.ok(client.getQueryState(explore).isInvalidated);
  assert.equal(client.getQueryState(['plot-capabilities']).isInvalidated, false);
});
