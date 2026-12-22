import { createQueryClient } from '../src/query-client.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { formatDistance, roundCoordinate } from '../src/map-location.js';
import { cacheUpdatedPlot, exploreQueryOptions, hasCoordinates, plotsQueryOptions } from '../src/plots.js';
import { QueryObserver } from '@tanstack/react-query';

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

  await t.test('accepts zero and coordinate limits but rejects missing, nonnumeric and out-of-range values', () => {
    assert.ok(hasCoordinates({ Latitude: 0, Longitude: 0 }));
    assert.ok(hasCoordinates({ Latitude: -90, Longitude: 180 }));
    for (const invalid of [undefined, null, '', '37.78', NaN, Infinity, 91, -91]) {
      assert.equal(hasCoordinates({ ...garden, Latitude: invalid }), false);
    }
    for (const invalid of [undefined, null, '', '-122.42', NaN, Infinity, 181, -181]) {
      assert.equal(hasCoordinates({ ...garden, Longitude: invalid }), false);
    }
  });

  await t.test('an empty area finishes after one page', async () => {
    respond = async () => ({ data: [] });
    assert.deepEqual(await plotsQueryOptions(bounds).queryFn({}), []);
    assert.equal(requests.length, 1);
  });

  await t.test('reuses recent bounds on remount but refreshes invalidated or expired results', async (t) => {
    const client = createQueryClient({ queries: { retry: false } });
    const options = plotsQueryOptions(bounds);
    respond = async () => ({ data: [garden] });
    await client.fetchQuery(options);

    let unsubscribe;
    t.after(() => { unsubscribe?.(); client.clear(); });
    for (let mount = 0; mount < 2; mount++) {
      unsubscribe = new QueryObserver(client, options).subscribe(() => {});
      await setImmediate();
      assert.equal(requests.length, 1);
      unsubscribe();
    }

    const observer = new QueryObserver(client, options);
    unsubscribe = observer.subscribe(() => {});
    respond = async () => ({ data: [{ ...garden, id: 'new-garden' }] });
    await client.invalidateQueries({ queryKey: ['plots'] });
    assert.equal(requests.length, 2);
    assert.equal(observer.getCurrentResult().data[0].id, 'new-garden');
    unsubscribe();

    client.setQueryData(options.queryKey, [garden], { updatedAt: Date.now() - 60_000 });
    unsubscribe = new QueryObserver(client, options).subscribe(() => {});
    await setImmediate();
    assert.equal(requests.length, 3);
  });

  await t.test('keeps markers mounted during a bounds refresh, then replaces them with current results', async () => {
    const client = createQueryClient({ queries: { retry: false, gcTime: 0 } });
    const observer = new QueryObserver(client, plotsQueryOptions(bounds));
    respond = async () => ({ data: [garden] });
    const unsubscribe = observer.subscribe(() => {});
    t.after(() => { unsubscribe(); client.clear(); });
    await setImmediate();

    const nextPage = Promise.withResolvers();
    respond = async () => nextPage.promise;
    observer.setOptions(plotsQueryOptions({ ...bounds, west: -122.44 }));
    assert.deepEqual(observer.getCurrentResult().data[0], garden);
    assert.equal(observer.getCurrentResult().isPlaceholderData, true);

    nextPage.resolve({ data: [{ ...garden, id: 'current-area' }] });
    await setImmediate();
    assert.equal(observer.getCurrentResult().data[0].id, 'current-area');
    assert.equal(observer.getCurrentResult().isPlaceholderData, false);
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

  await t.test('waits for bounds, cancels obsolete requests and keeps late results out of the new viewport', async () => {
    const client = createQueryClient({ queries: { retry: false, gcTime: 0 } });
    const observer = new QueryObserver(client, plotsQueryOptions(null));
    const unsubscribe = observer.subscribe(() => {});
    t.after(() => { unsubscribe(); client.clear(); });
    await setImmediate();
    assert.equal(requests.length, 0);

    const oldPage = Promise.withResolvers();
    const newBounds = { ...bounds, west: -122.44 };
    respond = async ({ params }) => !params.offset && params.west === String(bounds.west)
      ? oldPage.promise
      : { data: [{ ...garden, id: 'new-area' }] };
    observer.setOptions(plotsQueryOptions(bounds));
    await setImmediate();
    const oldSignal = requests[0].signal;
    observer.setOptions(plotsQueryOptions(newBounds));
    await setImmediate();
    assert.equal(oldSignal.aborted, true);
    assert.equal(observer.getCurrentResult().data[0].id, 'new-area');

    oldPage.resolve({ data: [{ ...garden, id: 'old-area' }], headers: { 'x-next-offset': '100' } });
    await setImmediate();
    assert.equal(requests.length, 2);
    assert.equal(observer.getCurrentResult().data[0].id, 'new-area');
    assert.equal(client.getQueryData(['plots', 'viewport', bounds]), undefined);
  });
});

test('Explore rounds location and formats distances only for mapped results', () => {
  assert.equal(roundCoordinate(-122.432167), -122.4322);
  assert.deepEqual([undefined, null, 0, 121, 949, 950, 1400, 9500].map(formatDistance), [
    undefined, undefined, '< 10 m away', '120 m away', '950 m away', '0.9 km away', '1.4 km away', '10 km away',
  ]);
});

test('nearby queries isolate rounded origins, post a private body and follow pagination', async (t) => {
  const params = { page: 2, area: bounds };
  const origin = { latitude: 37.77, longitude: -122.43 };
  const query = exploreQueryOptions(params, origin);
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
