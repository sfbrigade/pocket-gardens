import { draftKey, newMaintenanceDraft } from '../src/Maintenance/maintenance-draft.js';
import { newVisitorReportDraft, visitorReportDraftKey } from '../src/VisitorReports/visitor-report-draft.js';
import { mockPhoton } from './helpers/photon.js';
import { LngLatBounds, Map as MapLibreMap } from 'maplibre-gl';
import { setupMapTests } from './helpers/map-harness.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { maintenanceCapabilitiesOptions } from '../src/Maintenance/maintenance-queries.js';
import { interact, setupPlotTests, testAccount, testViewerKey, waitFor } from './helpers/plot-harness.js';

test('map viewport interactions', async (t) => {
  const { dom, Api, mockDesktop, mount, readDraft } = await setupPlotTests(t);
  let map;
  const maps = setupMapTests(t, (instance) => { map = instance; });
  t.beforeEach(() => Object.assign(maps.size, { width: 800, height: 600 }));
  // jsdom has no map layout. Supply geographic bounds at the real map seam.
  t.mock.method(MapLibreMap.prototype, 'getBounds', () => new LngLatBounds([[-122.44, 37.76], [-122.40, 37.80]]));

  await t.test('a missing tile with visible coverage is usable, but a blank map cannot start a garden', async (t) => {
    t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true, canCreatePlot: true });
    await waitFor(() => view.button('Use my location'));
    const features = t.mock.method(map, 'queryRenderedFeatures', () => [{}]);
    await interact(() => map.fire('error', { tile: {} }).fire('idle'));
    const layout = map.getContainer().closest('[data-map-layout]');
    assert.equal(layout.querySelector('[role="alert"]'), null);
    assert.equal(map.doubleClickZoom.isEnabled(), false);

    features.mock.mockImplementation(() => []);
    await interact(() => map.fire('error', { tile: {} }).fire('idle'));
    assert.ok(layout.querySelector('[role="alert"]').contains(view.button('Retry map')));
    await interact(() => map.fire('dblclick', { lngLat: { lat: 37.78, lng: -122.42 } }));
    assert.equal(view.path, '/');
  });

  await t.test('lists the current map area and can return to the whole directory', async (t) => {
    const garden = { id: 'near', Latitude: 37.775, Longitude: -122.43 };
    let visible = new LngLatBounds([[-122.44, 37.76], [-122.40, 37.80]]);
    t.mock.method(MapLibreMap.prototype, 'getBounds', () => visible);
    const index = t.mock.method(Api.plots, 'index', async ({ north, sort }) => ({ data: north && sort ? [garden] : [], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true, canCreatePlot: false });
    await waitFor(() => view.button('List this map area'));
    assert.equal(view.button('Use my location').closest('.maplibregl-map'), null);
    const resultsRegion = view.getByRole('region', { name: 'Explore gardens' });
    await interact(() => view.button('List this map area').focus());
    await view.click('List this map area');
    await waitFor(() => assert.ok(view.container.querySelector('a[data-explore-result="near"]')));
    assert.ok(dom.window.document.activeElement === resultsRegion, 'the results keep keyboard focus when the area button disappears');
    assert.deepEqual(index.mock.calls.find(({ arguments: [params] }) => params.sort).arguments[0], {
      north: 37.8, south: 37.76, east: -122.4, west: -122.44, search: undefined, sort: 'name', offset: 0, pageSize: 25,
    });
    const areaSearch = view.location.search;
    await view.change('Search gardens', 'Unsubmitted search');
    await view.click('Clear search');
    assert.equal(view.location.search, areaSearch);
    assert.equal(view.field('Search gardens').value, '');
    await interact(() => view.field('Map').click());
    await waitFor(() => view.button('List this map area'));
    visible = new LngLatBounds([[-122.49, 37.77], [-122.47, 37.79]]);
    await view.click('List this map area');
    await waitFor(() => assert.ok(index.mock.calls.some(({ arguments: [params] }) => params.sort && params.west === -122.49)));
    await interact(() => view.button('Show all gardens').focus());
    await view.click('Show all gardens');
    await waitFor(() => assert.match(view.container.textContent, /No gardens recorded/));
    assert.ok(dom.window.document.activeElement === resultsRegion, 'the results keep keyboard focus when the clear button disappears');
  });

  await t.test('fits a changed set of search pins after a refresh', async (t) => {
    const east = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    const west = { id: 'west', Latitude: 37.775, Longitude: -122.498 };
    let garden = east;
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    await waitFor(() => assert.equal(map?.getZoom(), 16));
    assert.ok(Math.abs(map.getCenter().lng - east.Longitude) < 0.001);
    await interact(() => map.jumpTo({ center: [-122.413, 37.775], zoom: 16 }));
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots', 'explore'] }));
    assert.ok(Math.abs(map.getCenter().lng + 122.413) < 0.001, 'unchanged results leave a manually positioned map alone');
    garden = west;
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots', 'explore'] }));
    await waitFor(() => assert.ok(view.container.querySelector('[data-explore-result="west"]')));
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng - west.Longitude) < 0.001));
  });

  await t.test('moves a refreshed garden without replacing its marker or losing keyboard focus', async (t) => {
    let garden = { id: 'moved', Latitude: 37.775, Longitude: -122.42, stage: 'potential' };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    await waitFor(() => assert.ok(maps.pinForPlot(garden.id)));
    const marker = maps.markerForPlot(garden.id);
    const pin = maps.pinForPlot(garden.id);
    await interact(() => pin.focus());

    garden = { ...garden, Longitude: -122.45, stage: 'active' };
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots', 'explore'] }));
    await waitFor(() => assert.equal(pin.dataset.stage, 'active'));
    assert.equal(maps.markerForPlot(garden.id), marker);
    assert.deepEqual(marker.getLngLat().toArray(), [garden.Longitude, garden.Latitude]);
    assert.equal(dom.window.document.activeElement, pin);
    await interact(() => pin.click());
    assert.match(view.container.querySelector('.maplibregl-popup').textContent, /Active/);
  });

  await t.test('an open preview refreshes the next step and update action with the garden', async (t) => {
    const garden = { id: 'site', Latitude: 37.775, Longitude: -122.42 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden] }));
    const view = await mount(t, { initialEntry: '/?q=site', showHome: true });
    await waitFor(() => assert.ok(maps.pinForPlot(garden.id)));
    await interact(() => maps.pinForPlot(garden.id).click());
    const popup = view.container.querySelector('.maplibregl-popup');
    assert.equal(popup.querySelectorAll('a').length, 1);
    for (const [stage, permissionStatus, notice, canUpdate] of [
      ['potential', 'unknown', /need confirmation/, false],
      ['potential', 'not_required', /review site suitability/, false],
      ['preparing', 'needed', /confirm permission/, true],
      ['preparing', 'confirmed', /finish site preparation/, true],
      ['archived', null, /history/, false],
    ]) {
      await interact(() => view.client.setQueriesData({ queryKey: ['plots', 'explore'] }, {
        plots: [{ ...garden, stage, permissionStatus }],
      }));
      await waitFor(() => assert.match(popup.textContent, notice));
      assert.equal(popup.textContent.includes('Add an update'), canUpdate);
    }
  });

  await t.test('map previews follow the chosen garden, confirmation, draft and access', async (t) => {
    const active = { id: 'west', stage: 'active', Latitude: 37.775, Longitude: -122.42, locationConfirmed: true };
    const paused = { ...active, id: 'east', stage: 'paused', locationConfirmed: false };
    const key = draftKey(testAccount, active.id);
    dom.window.sessionStorage.setItem(key, JSON.stringify(newMaintenanceDraft('2026-11-15')));
    t.after(() => dom.window.sessionStorage.removeItem(key));
    t.mock.method(Api.plots, 'index', async () => ({ data: [active, paused], headers: {} }));
    t.mock.method(Api.plots, 'get', async () => ({ data: paused }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    await waitFor(() => assert.ok(maps.pinForPlot(active.id)));
    const pin = maps.pinForPlot(paused.id);
    assert.equal(pin.dataset.locationConfirmed, 'false');
    assert.match(pin.getAttribute('aria-label'), /Location unconfirmed/);
    assert.match(view.container.querySelector('[data-map-legend]').textContent, /Location unconfirmed/);
    await interact(() => maps.pinForPlot(active.id).click());
    await waitFor(() => assert.equal(view.button('Resume update draft').getAttribute('href'), '/plots/west/updates/new'));
    const popup = view.container.querySelector('.maplibregl-popup');
    assert.doesNotMatch(popup.textContent, /Location unconfirmed/);
    const accessKey = maintenanceCapabilitiesOptions(testViewerKey).queryKey;
    const granted = view.client.getQueryData(accessKey);
    await interact(() => view.client.setQueryData(accessKey, { ...granted, canCreate: false }));
    await waitFor(() => assert.equal(popup.querySelectorAll('a').length, 1));
    assert.equal(popup.querySelector('a').textContent, 'View garden details');
    await interact(() => view.client.setQueryData(accessKey, granted));
    await waitFor(() => view.button('Resume update draft'));

    const pending = Promise.withResolvers();
    const save = view.client.getMutationCache().build(view.client, {
      mutationKey: ['maintenance-save', key],
      mutationFn: () => pending.promise,
      onSuccess: () => dom.window.sessionStorage.removeItem(key),
    });
    const completion = save.execute();
    await waitFor(() => assert.equal(view.button('Resume update draft').getAttribute('aria-busy'), 'true'));
    await interact(() => { pending.resolve(); return completion; });
    await waitFor(() => assert.equal(view.button('Add an update').getAttribute('href'), '/plots/west/updates/new'));
    const picker = popup.querySelector('select');
    await interact(() => {
      picker.value = paused.id;
      picker.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.match(popup.textContent, /Location unconfirmed/);
    assert.match(popup.textContent, /work is on hold/);
    await view.click('Record an observation');
    await waitFor(() => assert.equal(view.path, '/plots/east/updates/new'));
    assert.equal(view.location.state.exploreReturn.path, '/?q=Garden');
    await waitFor(() => assert.match(view.container.textContent, /This garden is paused/));
    await view.navigate(-1);
    await waitFor(() => assert.equal(dom.window.document.activeElement.dataset.exploreResult, paused.id));
  });

  await t.test('a shared pin location offers each garden at that point and links to the chosen one', async (t) => {
    const garden = { id: 'first-id', displayId: 'PG-0001', Latitude: 37.775, Longitude: -122.42, 'Pocket Garden Name': 'First garden' };
    const second = { ...garden, id: 'second-id', displayId: 'PG-0002', 'Pocket Garden Name': 'Second garden · PG-0002' };
    const nearby = { ...garden, id: 'nearby-id', displayId: 'PG-0003', Longitude: -122.4201 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden, second, nearby], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    await waitFor(() => assert.ok(maps.pinForPlot(second.id)));
    await interact(() => maps.pinForPlot(second.id).click());
    const picker = view.container.querySelector('.maplibregl-popup select');
    assert.deepEqual([...picker.options].map((option) => option.value), [garden.id, second.id]);
    assert.deepEqual([...picker.options].map((option) => option.textContent), ['First garden · PG-0001', 'Second garden · PG-0002']);
    assert.equal(picker.value, second.id);
    await interact(() => {
      picker.value = garden.id;
      picker.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    const popup = view.container.querySelector('.maplibregl-popup');
    assert.equal(popup.querySelector('h3').textContent, 'First garden');
    assert.doesNotMatch(popup.textContent, /first-id/);
    assert.equal(popup.querySelector('a').getAttribute('href'), '/plots/first-id');
    assert.strictEqual(popup.querySelector('select'), picker, 'switching colocated gardens keeps the selector mounted');
    assert.equal(dom.window.document.activeElement, picker);
    await interact(() => popup.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    assert.equal(dom.window.document.activeElement, maps.pinForPlot(second.id));
    await interact(() => maps.pinForPlot(nearby.id).click());
    const nearbyPopup = view.container.querySelector('.maplibregl-popup');
    assert.equal(nearbyPopup.querySelector('a').getAttribute('href'), '/plots/nearby-id');
    assert.equal(nearbyPopup.querySelector('select'), null);
    assert.match(nearbyPopup.textContent, /PG-0003/);
  });

  await t.test('clears stale preview state if refreshed search results drop and later re-add that garden', async (t) => {
    const garden = { id: 'transient', Latitude: 37.775, Longitude: -122.42, 'Pocket Garden Name': 'Transient garden' };
    let results = [garden];
    t.mock.method(Api.plots, 'index', async () => ({ data: results, headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Transient', showHome: true });
    await waitFor(() => assert.ok(maps.pinForPlot(garden.id)));
    await interact(() => maps.pinForPlot(garden.id).click());
    assert.ok(view.container.querySelector('.maplibregl-popup'));

    results = [];
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots', 'explore'] }));
    await waitFor(() => assert.equal(view.container.querySelector('.maplibregl-popup'), null));

    results = [garden];
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots', 'explore'] }));
    await waitFor(() => assert.ok(maps.pinForPlot(garden.id)));
    assert.equal(view.container.querySelector('.maplibregl-popup'), null, 'a dropped preview must not reopen on its own');
  });

  await t.test('keeps the selected pin when refreshed search results no longer match it', async (t) => {
    mockDesktop(t);
    const garden = { id: 'selected', Latitude: 37.775, Longitude: -122.438 };
    let results = [garden];
    t.mock.method(Api.plots, 'index', async () => ({ data: results, headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true, queryData: [[['plot', garden.id], garden]] });
    const pin = () => view.container.querySelector('[data-explore-result="selected"]');
    await waitFor(() => assert.ok(pin()));
    await interact(() => maps.pinForPlot(garden.id).click());
    await view.click('View garden details');

    results = [];
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots', 'explore'] }));
    await waitFor(() => assert.match(view.container.textContent, /No gardens match your search/));
    assert.ok(pin(), 'garden details still show the selected pin');

    await view.click('Back to results');
    assert.equal(pin(), null, 'the selected pin does not reappear in results');
  });

  await t.test('keeps a result at the edge of map coverage fully visible', async (t) => {
    Object.assign(maps.size, { width: 375, height: 400 });
    const garden = { id: 'west-edge', Latitude: 37.77, Longitude: -122.515 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Edge', showHome: true });
    await waitFor(() => assert.ok(view.container.querySelector('[data-explore-result="west-edge"]')));
    await waitFor(() => assert.equal(map.getZoom(), 16));
    const pin = map.project([garden.Longitude, garden.Latitude]);
    assert.ok(pin.x >= 12 && pin.x <= 362 && pin.y >= 41 && pin.y <= 400, `pin anchor ${pin} should leave space for the whole marker`);
  });

  await t.test('keeps citywide results visible on a tall phone and after rotation', async (t) => {
    Object.assign(maps.size, { width: 320, height: 700 });
    const gardens = [
      { id: 'west', Latitude: 37.708, Longitude: -122.515 },
      { id: 'east', Latitude: 37.833, Longitude: -122.355 },
    ];
    t.mock.method(Api.plots, 'index', async () => ({ data: gardens, headers: {} }));
    await mount(t, { initialEntry: '/?q=Citywide', showHome: true });
    await waitFor(() => assert.equal(maps.markers.size, 2));
    function checkPins () {
      for (const { Latitude, Longitude } of gardens) {
        const { x, y } = map.project([Longitude, Latitude]);
        assert.ok(x >= 12 && x <= maps.size.width - 12, `pin at x=${x} is clipped`);
        assert.ok(y >= 12 && y <= maps.size.height - 12, `pin at y=${y} is clipped`);
      }
    }
    checkPins();
    Object.assign(maps.size, { width: 900, height: 230 });
    await interact(() => map.resize());
    checkPins();
  });

  await t.test('fits search results even when overlay controls exceed a narrow viewport', async (t) => {
    Object.assign(maps.size, { width: 240, height: 400 });
    const gardens = [
      { id: 'west', Latitude: 37.708, Longitude: -122.515 },
      { id: 'east', Latitude: 37.833, Longitude: -122.355 },
    ];
    t.mock.method(Api.plots, 'index', async () => ({ data: gardens, headers: {} }));
    const originalRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
    t.mock.method(dom.window.HTMLElement.prototype, 'getBoundingClientRect', function () {
      if (this.hasAttribute('data-map-legend')) return { left: 10, right: 200, top: 10, bottom: 180, width: 190, height: 170 };
      return originalRect.call(this);
    });
    await mount(t, { initialEntry: '/?q=Narrow', showHome: true });
    await waitFor(() => assert.equal(maps.markers.size, 2));
    const pins = gardens.map(({ Longitude, Latitude }) => map.project([Longitude, Latitude]));
    const [west, east] = pins;
    assert.ok(Math.abs(west.x - (maps.size.width - east.x)) < 1, 'oversized overlays should trigger equal side padding');
    for (const { x, y } of pins) {
      assert.ok(x >= 0 && x <= maps.size.width, `pin at x=${x} is clipped`);
      assert.ok(y >= 0 && y <= maps.size.height, `pin at y=${y} is clipped`);
    }
  });

  await t.test('restores a visible marker when switching gardens from the details map', async (t) => {
    mockDesktop(t);
    const east = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    const west = { id: 'west', Latitude: 37.775, Longitude: -122.498 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [east, west], headers: {} }));
    const view = await mount(t, {
      initialEntry: '/?q=Garden', showHome: true, queryData: [[['plot', 'east'], east], [['plot', 'west'], west]],
    });
    const { pinForPlot: findPin } = maps;
    await waitFor(() => assert.ok(findPin('east') && findPin('west')));
    await waitFor(() => assert.equal(map.getMinZoom(), 9));
    const jumpTo = t.mock.method(map, 'jumpTo');
    const openGarden = async (garden) => {
      await interact(() => map.jumpTo({ center: [garden.Longitude, garden.Latitude], zoom: 16 }));
      await interact(() => findPin(garden.id).click());
      const callsBeforeOpening = jumpTo.mock.calls.length;
      await view.click('View garden details');
      await waitFor(() => assert.ok(jumpTo.mock.calls.slice(callsBeforeOpening).some(({ arguments: [{ center, zoom }] }) => (
        zoom === 16 && center[1] === garden.Latitude && center[0] === garden.Longitude
      ))));
    };
    await openGarden(east);
    await openGarden(west);
    await view.click('Back to results');
    assert.equal(view.location.search, '?q=Garden');
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng - west.Longitude) < 0.001));
    assert.equal(dom.window.document.activeElement.dataset.exploreResult, 'west');
  });

  await t.test('restores a search camera at the same size and refits clipped pins when reopened narrower', async (t) => {
    dom.window.sessionStorage.clear();
    Object.assign(maps.size, { width: 1200, height: 650 });
    const gardens = [
      { id: 'west', Latitude: 37.775, Longitude: -122.49 },
      { id: 'east', Latitude: 37.777, Longitude: -122.457 },
    ];
    t.mock.method(Api.plots, 'index', async () => ({ data: gardens, headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    const waitForPins = () => waitFor(() => assert.equal(view.container.querySelectorAll('button[data-explore-result]').length, 2));
    await waitForPins();
    await waitFor(() => assert.equal(map.getMinZoom(), 9));
    await interact(() => map.jumpTo({ center: [-122.49, 37.775], zoom: 16 }));
    await interact(() => view.field('List').click());
    await interact(() => view.field('Map').click());
    await waitForPins();
    await waitFor(() => assert.equal(map.getZoom(), 16));

    await interact(() => view.field('List').click());
    Object.assign(maps.size, { width: 375, height: 400 });
    await interact(() => view.field('Map').click());
    await waitForPins();
    await waitFor(() => {
      for (const { Latitude, Longitude } of gardens) {
        const pin = map.project([Longitude, Latitude]);
        assert.ok(pin.x >= 12 && pin.x <= maps.size.width - 13 && pin.y >= 41 && pin.y <= maps.size.height);
      }
    });
  });

  await t.test('unloads offscreen markers and restores cached pins without requests or recreating retained markers', async (t) => {
    const center = { id: 'center', Latitude: 37.78, Longitude: -122.42 };
    const edge = { id: 'edge', Latitude: 37.781, Longitude: -122.428 };
    const margin = { id: 'margin', Latitude: 37.78, Longitude: -122.4255 };
    const buffered = { id: 'buffered', Latitude: 37.78, Longitude: -122.448 };
    const list = t.mock.method(Api.plots, 'index', async () => ({ data: [center, edge, margin, buffered], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true });
    const markers = () => [...maps.markers];
    const markerAt = (plot) => maps.markerForPlot(plot.id);
    await waitFor(() => assert.equal(list.mock.calls.length, 1));
    await waitFor(() => assert.equal(markers().length, 3, 'data in the fetch buffer should not all become markers'));
    const originalCenter = markerAt(center);
    const originalEdge = markerAt(edge);
    const positionUpdates = t.mock.method(originalCenter, 'setLngLat');

    let visible = new LngLatBounds([[-122.425, 37.775], [-122.415, 37.785]]);
    t.mock.method(map, 'getBounds', () => visible);
    await interact(() => map.fire('zoomend').fire('moveend'));
    await waitFor(() => assert.equal(markers().length, 2, 'zooming in should unload distant markers'));
    assert.ok(markerAt(margin), 'keep a small margin of offscreen pins to avoid churn near the screen edge');
    assert.strictEqual(markerAt(center), originalCenter);
    assert.equal(markerAt(edge), undefined);
    assert.equal(list.mock.calls.length, 1);

    for (const delta of [0.00001, -0.00001]) {
      visible = new LngLatBounds([[-122.425, 37.775 + delta], [-122.415, 37.785 + delta]]);
      await interact(() => map.fire('moveend'));
      await interact(() => delay(300));
      assert.strictEqual(markerAt(center), originalCenter);
      assert.equal(positionUpdates.mock.calls.length, 0, 'retained markers should not receive redundant position updates');
    }

    visible = new LngLatBounds([[-122.43, 37.775], [-122.42, 37.785]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.ok(markerAt(edge)));
    assert.notStrictEqual(markerAt(edge), originalEdge, 'an unloaded marker is recreated from cached data');
    assert.strictEqual(markerAt(center), originalCenter);
    assert.equal(list.mock.calls.length, 1);

    // Keep an open popup mounted even when the viewport moves away from it.
    const edgeMarker = markerAt(edge);
    await interact(() => maps.pinForPlot(edge.id).click());
    visible = new LngLatBounds([[-122.425, 37.775], [-122.415, 37.785]]);
    await interact(() => map.fire('moveend'));
    await interact(() => delay(300));
    assert.strictEqual(markerAt(edge), edgeMarker);
    assert.ok(view.container.querySelector('.maplibregl-popup'));
    await interact(() => view.container.querySelector('.maplibregl-popup-close-button').click());
    await waitFor(() => assert.ok(!markerAt(edge)));

    visible = new LngLatBounds([[-122.449, 37.76], [-122.409, 37.80]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.ok(markerAt(buffered), 'panning into the fetch buffer should use cached data'));
    assert.equal(list.mock.calls.length, 1);
    assert.equal(positionUpdates.mock.calls.length, 0);
    assert.equal(view.client.getQueryCache().findAll({ queryKey: ['plots', 'viewport'] }).find(({ queryKey }) => queryKey[2] !== null).state.data.length, 4);

    await interact(() => maps.pinForPlot(edge.id).click());
    await waitFor(() => assert.ok(view.container.querySelector('.maplibregl-popup')));
    await interact(() => view.client.setQueriesData({ queryKey: ['plots', 'viewport'] }, rows => rows?.filter(row => row.id !== edge.id)));
    await waitFor(() => assert.ok(!markerAt(edge)));
    assert.equal(view.container.querySelector('.maplibregl-popup'), null);

    const bufferedMarker = markerAt(buffered);
    await interact(() => maps.pinForPlot(buffered.id).click());
    list.mock.mockImplementation(async () => ({ data: [], headers: {} }));
    visible = new LngLatBounds([[-122.40, 37.81], [-122.39, 37.82]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.equal(list.mock.calls.length, 2));
    await waitFor(() => assert.equal(markers().length, 1));
    assert.strictEqual(markerAt(buffered), bufferedMarker, 'the open popup survives replacement fetch coverage');
    assert.ok(view.container.querySelector('.maplibregl-popup'));
    await interact(() => view.container.querySelector('.maplibregl-popup-close-button').click());
    await waitFor(() => assert.equal(markers().length, 0));
  });

  const { data: capabilities } = await Api.maintenance.capabilities();
  const visitAccess = [maintenanceCapabilitiesOptions(testViewerKey).queryKey, capabilities];
  await t.test('Cancel restores the viewport after opening Photo update from Info at /plots/recGarden', async (t) => {
    mockDesktop(t);
    dom.window.sessionStorage.clear();
    const plot = { id: 'recGarden', stage: 'active', Latitude: 37.78, Longitude: -122.428, plants: [] };
    t.mock.method(Api.plots, 'index', async () => ({ data: [plot], headers: {} }));
    t.mock.method(Api.plots, 'history', async () => ({ data: [], headers: {} }));
    const view = await mount(t, {
      initialEntry: '/plots/recGarden',
      showHome: true,
      queryData: [[['plot', plot.id], plot], visitAccess],
    });
    await waitFor(() => assert.equal(map?.getZoom(), 16));

    await interact(() => map.jumpTo({ center: [-122.42, 37.79], zoom: 15 }));
    const center = map.getCenter();
    assert.equal(dom.window.sessionStorage.length, 0, 'ordinary map movements do not persist a maintenance viewport');

    const originalMap = map;
    await view.click('Photo update');
    await view.click('Cancel');

    await waitFor(() => assert.notStrictEqual(map, originalMap));
    assert.equal(view.path, `/plots/${plot.id}`);
    assert.equal(view.location.search, '?tab=updates');
    await waitFor(() => assert.equal(map.getZoom(), 15));
    const restoredCenter = map.getCenter();
    assert.ok(restoredCenter.distanceTo(center) < 2, `Expected ${center}, got ${restoredCenter}`);
    assert.equal(dom.window.document.activeElement, view.button('Photo update'));

    await interact(() => map.setZoom(14));
    await view.navigate(-1);
    await view.navigate(-1);
    assert.equal(view.location.search, '');
    await waitFor(() => assert.equal(map.getZoom(), 15));
    assert.ok(map.getCenter().distanceTo(center) < 2);
  });

  await t.test('Cancel after Edit garden details restores the map, tab, and focus', async (t) => {
    mockDesktop(t);
    dom.window.sessionStorage.clear();
    const plot = { id: 'recGarden', Latitude: 37.78, Longitude: -122.428 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [plot], headers: {} }));
    t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
    const view = await mount(t, {
      initialEntry: '/plots/recGarden?tab=plants',
      showHome: true,
      user: { id: 'editor', emailVerified: true, isAdmin: true },
      queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => assert.equal(map?.getZoom(), 16));
    await interact(() => map.jumpTo({ center: [-122.42, 37.79], zoom: 15 }));
    const center = map.getCenter();
    const originalMap = map;
    await view.click('Edit garden details');
    await waitFor(() => view.button('Cancel'));
    await view.click('Cancel');

    assert.equal(view.location.search, '?tab=plants');
    await waitFor(() => assert.notStrictEqual(map, originalMap));
    await waitFor(() => assert.equal(map.getZoom(), 15));
    assert.ok(map.getCenter().distanceTo(center) < 2);
    assert.equal(dom.window.document.activeElement, view.button('Edit garden details'));
  });

  await t.test('Browser Back restores the viewport after reloading an uncached garden alias', async (t) => {
    mockDesktop(t);
    dom.window.sessionStorage.clear();
    const alias = 'recGarden';
    const plot = { id: '11111111-1111-4111-8111-111111111111', stage: 'active', Latitude: 37.78, Longitude: -122.428, plants: [] };
    const reload = Promise.withResolvers();
    const get = t.mock.method(Api.plots, 'get', () => reload.promise);
    t.mock.method(Api.plots, 'index', async () => ({ data: [plot], headers: {} }));
    t.mock.method(Api.plots, 'history', async () => ({ data: [], headers: {} }));
    const view = await mount(t, {
      initialEntry: `/plots/${alias}?tab=updates`,
      showHome: true,
      queryData: [[['plot', alias], plot], [['plot', plot.id], plot], visitAccess],
    });
    await waitFor(() => assert.equal(map?.getZoom(), 16));
    await interact(() => map.jumpTo({ center: [-122.42, 37.79], zoom: 15 }));
    const center = map.getCenter();
    const originalMap = map;
    await view.click('Add an update');
    view.client.removeQueries({ queryKey: ['plot', alias, testAccount], exact: true });
    await view.navigate(-1);
    await waitFor(() => assert.notStrictEqual(map, originalMap));
    await waitFor(() => assert.equal(get.mock.calls.length, 1));
    await interact(() => reload.resolve({ data: plot }));
    await waitFor(() => assert.equal(map.getZoom(), 15));
    assert.ok(map.getCenter().distanceTo(center) < 2);
    assert.equal(dom.window.document.activeElement, view.button('Add an update'));
  });

  await t.test('batches viewport changes and reuses buffered coverage', async (t) => {
    t.mock.method(MapLibreMap.prototype, 'getBounds', () => new LngLatBounds([[-122.435, 37.785], [-122.425, 37.795]]));
    const garden = { id: 'garden', Latitude: 37.79, Longitude: -122.43 };
    const list = t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => assert.ok(map));
    await waitFor(() => assert.equal(list.mock.calls.length, 1));
    const marker = () => [...maps.markers][0];
    await waitFor(() => assert.ok(marker()));
    const originalMarker = marker();
    list.mock.resetCalls();

    // Use the real MapLibre event subscription with deterministic geographic viewports.
    let visible = new LngLatBounds([[-122.44, 37.76], [-122.42, 37.78]]);
    t.mock.method(map, 'getBounds', () => visible);
    await interact(() => {
      for (const delta of [0, 0.01, 0.02]) {
        visible = new LngLatBounds([[-122.44, 37.76 + delta], [-122.42, 37.78 + delta]]);
        map.fire('moveend');
      }
    });
    await waitFor(() => assert.equal(list.mock.calls.length, 1, 'rapid viewport changes should issue one settled request'));
    assert.strictEqual(marker(), originalMarker);

    const coverage = list.mock.calls[0].arguments[0];
    assert.ok(coverage.north > visible.getNorth());
    assert.ok(coverage.south < visible.getSouth());
    assert.ok(coverage.east > visible.getEast());
    assert.ok(coverage.west < visible.getWest());
    for (const area of [
      [[-122.439, 37.781], [-122.419, 37.801]], // small pan
      [[-122.433, 37.788], [-122.427, 37.792]], // zoom in
      [[-122.433001, 37.788001], [-122.427001, 37.792001]],
    ]) {
      visible = new LngLatBounds(area);
      await interact(() => map.fire('moveend').fire('resize'));
      await interact(() => delay(300));
      assert.equal(list.mock.calls.length, 1, 'covered movement should reuse results');
    }
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots'] }));
    assert.equal(list.mock.calls.length, 2, 'save invalidation must refresh unchanged coverage');
    assert.strictEqual(marker(), originalMarker);

    const coverageKey = ['plots', 'viewport', { north: coverage.north, south: coverage.south, east: coverage.east, west: coverage.west }, testAccount];
    await interact(() => view.client.setQueryData(coverageKey, [garden], { updatedAt: Date.now() - 31_000 }));
    await waitFor(() => assert.equal(view.client.getQueryCache().find({ queryKey: coverageKey }).isStale(), true));
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.equal(list.mock.calls.length, 3, 'expired coverage refreshes on movement'));

    const pending = Promise.withResolvers();
    list.mock.mockImplementation(() => pending.promise);
    visible = new LngLatBounds([[-122.40, 37.81], [-122.39, 37.82]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.equal(list.mock.calls.length, 4));
    assert.equal(marker(), undefined, 'offscreen markers unload while replacement coverage loads');
    const obsoleteSignal = list.mock.calls.at(-1).arguments[1];
    list.mock.mockImplementation(async () => ({ data: [garden], headers: {} }));
    visible = new LngLatBounds([[-122.49, 37.74], [-122.48, 37.75]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.equal(list.mock.calls.length, 5));
    assert.equal(obsoleteSignal.aborted, true);
    await interact(() => pending.resolve({ data: [{ ...garden, id: 'obsolete' }], headers: {} }));
    await interact(() => delay(30));
    assert.equal(marker(), undefined, 'neither cached offscreen plots nor obsolete results should render');
    await waitFor(() => assert.equal(view.client.getQueryCache().findAll({ queryKey: ['plots', 'viewport'] }).filter(({ queryKey }) => queryKey[2] !== null).length, 1));

    list.mock.mockImplementation(async () => { throw new Error('Offline'); });
    visible = new LngLatBounds([[-122.47, 37.72], [-122.46, 37.73]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.match(view.container.textContent, /Unable to load gardens/));
    list.mock.mockImplementation(async () => ({ data: [{ ...garden, Latitude: 37.725, Longitude: -122.465 }], headers: {} }));
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.ok(marker()));
    assert.doesNotMatch(view.container.textContent, /Unable to load gardens/);

    // A scheduled viewport change must not outlive the map.
    const count = list.mock.calls.length;
    await interact(() => map.fire('resize'));
    await view.unmount();
    await interact(() => delay(300));
    assert.equal(list.mock.calls.length, count);
  });

  await t.test('loads every page of buffered coverage with valid bounds before showing results', async (t) => {
    const lastPage = Promise.withResolvers();
    const gardens = [{ id: 'first', Latitude: 37.77, Longitude: -122.43 }, { id: 'last', Latitude: 37.78, Longitude: -122.42 }];
    const list = t.mock.method(Api.plots, 'index', async ({ offset }) => offset
      ? lastPage.promise
      : { data: [gardens[0]], headers: { 'x-next-offset': '100' } });
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => assert.equal(list.mock.calls.length, 2));
    assert.equal(view.container.querySelectorAll('button[data-explore-result]').length, 0);
    const [first, last] = list.mock.calls.map(({ arguments: [params] }) => params);
    for (const key of ['north', 'south', 'east', 'west']) {
      assert.ok(Number.isFinite(first[key]));
      assert.equal(first[key], last[key]);
    }
    assert.ok(first.north <= 90 && first.south >= -90 && first.north >= first.south);
    assert.ok(first.east <= 180 && first.west >= -180 && first.east >= first.west);
    assert.equal(last.offset, '100');
    assert.equal(first.pageSize, 100);
    assert.strictEqual(list.mock.calls[0].arguments[1], list.mock.calls[1].arguments[1]);
    await interact(() => lastPage.resolve({ data: [gardens[1], { id: 'invalid', Latitude: null, Longitude: -122.42 }], headers: {} }));
    await waitFor(() => assert.equal(view.container.querySelectorAll('button[data-explore-result]').length, 2));
  });

  await t.test('creation shortcut respects permissions, bounds, markers and controls, then prefills the form', async (t) => {
    dom.window.sessionStorage.clear();
    mockPhoton(t);
    t.mock.method(Api.plots, 'index', async () => ({ data: [{ id: 'garden', Latitude: 37.775, Longitude: -122.42 }], headers: {} }));
    const create = t.mock.method(Api.plots, 'create', async () => { throw new Error('Unexpected save'); });
    const view = await mount(t, { initialEntry: '/', showHome: true, canCreatePlot: false });
    await waitFor(() => assert.ok(view.container.querySelector('.maplibregl-map')));
    assert.equal(map.doubleClickZoom.isEnabled(), true);
    await interact(() => map.getCanvas().dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true })));
    assert.equal(view.path, '/');
    assert.doesNotMatch(view.container.textContent, /Start a Pocket Garden/);

    await interact(() => view.client.setQueryData(['plot-capabilities'], { canCreatePlot: true }));
    await waitFor(() => assert.equal(map.doubleClickZoom.isEnabled(), false));
    assert.ok(view.button('Start a Pocket Garden'));
    for (const [lng, lat] of [[-122.43, 37.70799], [-122.43, 37.83301], [-122.51501, 37.77], [-122.35499, 37.77]]) {
      await interact(() => map.fire('dblclick', { lngLat: { lat, lng } }));
      assert.equal(view.path, '/');
    }
    const pin = await waitFor(() => maps.pinForPlot('garden') || assert.fail('Missing garden pin'));
    for (const target of [pin, view.container.querySelector('.maplibregl-ctrl-zoom-in'), view.button('Use my location')]) {
      await interact(() => target.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true })));
      assert.equal(view.path, '/', 'marker and control double-clicks must not create a garden');
    }
    const point = map.project([-122.43, 37.77]);
    await interact(() => map.getCanvas().dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y })));
    await waitFor(() => assert.equal(view.path, '/plots/new'));
    await waitFor(() => assert.ok(readDraft()?.position));
    assert.ok(Math.abs(readDraft().position.latitude - 37.77) < 0.0001);
    assert.ok(Math.abs(readDraft().position.longitude + 122.43) < 0.0001);
    assert.match(view.container.textContent, /Location set/);
    assert.equal(create.mock.calls.length, 0);
  });

  await t.test('anonymous map previews offer Report an observation across potential, preparing, active, and paused gardens', async (t) => {
    const garden = { id: 'anon-plot', displayId: 'PG-0099', stage: 'potential', Latitude: 37.775, Longitude: -122.42, locationConfirmed: true };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    t.mock.method(Api.maintenance, 'capabilities', async () => ({
      data: { canCreate: false, canManage: false, canManageSensitive: false, allowAnonymous: false, activities: [], observations: ['Plants look dry'], sensitiveObservations: [], today: '2026-12-26' },
    }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true, account: null, canCreatePlot: false });
    const pin = await waitFor(() => maps.pinForPlot(garden.id) || assert.fail('Missing garden pin'));
    await interact(() => pin.click());
    const popup = view.container.querySelector('.maplibregl-popup');
    for (const [stage, expected] of [['potential', true], ['preparing', true], ['active', true], ['paused', true], ['archived', false], [null, false]]) {
      await interact(() => view.client.setQueriesData({ queryKey: ['plots', 'explore'] }, {
        plots: [{ ...garden, stage }],
      }));
      await waitFor(() => assert.equal(popup.textContent.includes('Report an observation'), expected));
      if (expected) {
        assert.equal(view.button('Report an observation').getAttribute('href'), `/plots/${garden.id}/report`);
      }
    }

    const reportKey = visitorReportDraftKey('anonymous', garden.id, null);
    dom.window.sessionStorage.setItem(reportKey, JSON.stringify(newVisitorReportDraft('2026-12-26')));
    t.after(() => dom.window.sessionStorage.removeItem(reportKey));
    await interact(() => view.client.setQueriesData({ queryKey: ['plots', 'explore'] }, {
      plots: [{ ...garden, stage: 'active' }],
    }));
    await waitFor(() => assert.equal(view.button('Resume observation draft').getAttribute('href'), `/plots/${garden.id}/report`));
  });
});
