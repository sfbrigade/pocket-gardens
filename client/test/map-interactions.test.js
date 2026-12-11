import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { interact, setupPlotTests, testAccount, waitFor } from './helpers/plot-harness.js';

test('map viewport interactions', async (t) => {
  const { dom, Api, mount, readDraft } = await setupPlotTests(t);
  const desktopDetailMap = (t) => {
    const matchMedia = dom.window.matchMedia;
    t.mock.method(dom.window, 'matchMedia', (media) => ({ ...matchMedia(media), matches: media === '(min-width: 60em)' }));
  };
  const { Browser, Map, Marker, TileLayer, latLngBounds, point } = await import('leaflet');
  const initialize = Map.prototype.initialize;
  let map;
  t.mock.method(Map.prototype, 'initialize', function (...args) {
    initialize.apply(this, args);
    map = this;
  });
  // jsdom has no map layout. Supply geographic bounds at the real map seam.
  t.mock.method(Map.prototype, 'getBounds', () => latLngBounds([[37.76, -122.44], [37.80, -122.40]]));

  const wheelZoom = (container) => container.dispatchEvent(new dom.window.WheelEvent('wheel', {
    bubbles: true, cancelable: true, clientX: 400, clientY: 300, deltaY: -60,
  }));

  await t.test('a direct mobile garden link does not start a hidden map', async (t) => {
    const plot = { id: 'recGarden', Latitude: 37.78, Longitude: -122.428 };
    const index = t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, { initialEntry: '/plots/recGarden', showHome: true, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.ok(view.container.querySelector('h1')));
    await interact(() => delay(350));
    assert.ok(!view.container.querySelector('.leaflet-container'));
    assert.equal(index.mock.calls.length, 0);
  });

  await t.test('uses one OpenStreetMap tile layer with its native zoom limit', async (t) => {
    t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    await mount(t, { initialEntry: '/', showHome: true });
    const tiles = await waitFor(() => {
      const layers = [];
      map?.eachLayer((layer) => { if (layer instanceof TileLayer) layers.push(layer); });
      assert.equal(layers.length, 1);
      return layers[0];
    });
    assert.equal(tiles.getTileUrl({ x: 0, y: 0, z: 13 }), 'https://tile.openstreetmap.org/13/0/0.png');
    assert.match(tiles.getAttribution(), /OpenStreetMap/);
    assert.equal(map.getMaxZoom(), 18);
  });

  await t.test('Explore can leave the map during an animated wheel zoom', async (t) => {
    const any3d = Browser.any3d;
    Browser.any3d = true;
    t.after(() => { Browser.any3d = any3d; });
    t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true });
    const container = await waitFor(() => view.container.querySelector('.leaflet-container') || assert.fail('Map did not load'));
    const exploreMap = map;
    t.mock.method(exploreMap, 'getSize', () => point(800, 600));
    const zoomEnded = t.mock.fn();
    exploreMap.on('zoomend', zoomEnded);
    await interact(() => wheelZoom(container));
    await waitFor(() => assert.ok(container.querySelector('.leaflet-zoom-anim')));
    await waitFor(() => assert.equal(zoomEnded.mock.calls.length, 1));
    await interact(() => wheelZoom(container));
    await waitFor(() => assert.ok(container.querySelector('.leaflet-zoom-anim')));
    await view.click('Start a Pocket Garden');
    assert.equal(view.path, '/plots/new');
    await interact(() => delay(300));
    assert.equal(zoomEnded.mock.calls.length, 1);
  });

  await t.test('Explore can leave before the wheel zoom starts', async (t) => {
    t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true });
    const container = await waitFor(() => view.container.querySelector('.leaflet-container') || assert.fail('Map did not load'));
    await interact(() => {
      wheelZoom(container);
      view.button('Start a Pocket Garden').click();
    });
    assert.equal(view.path, '/plots/new');
    await interact(() => delay(100));
  });

  await t.test('fits results that arrive during an animated zoom', async (t) => {
    const any3d = Browser.any3d;
    Browser.any3d = true;
    t.after(() => { Browser.any3d = any3d; });
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    const garden = { id: 'west', Latitude: 37.775, Longitude: -122.498 };
    const results = Promise.withResolvers();
    t.mock.method(Api.plots, 'index', ({ search }) => search ? results.promise : Promise.resolve({ data: [], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true });
    const container = await waitFor(() => view.container.querySelector('.leaflet-container') || assert.fail('Map did not load'));
    await interact(() => map.setView([37.775, -122.389], 15, { animate: false }));
    await view.change('Search gardens', 'West');
    await view.submit();
    await interact(() => map.zoomIn());
    await waitFor(() => assert.ok(container.querySelector('.leaflet-zoom-anim')));
    await interact(() => results.resolve({ data: [garden], headers: {} }));
    await waitFor(() => assert.ok(view.container.querySelector('[data-explore-result="west"]')));
    await waitFor(() => assert.equal(map.getZoom(), 17));
    assert.ok(Math.abs(map.getCenter().lng - garden.Longitude) < 0.001);
  });

  await t.test('centers on a garden opened while the map is zooming', async (t) => {
    desktopDetailMap(t);
    const any3d = Browser.any3d;
    Browser.any3d = true;
    t.after(() => { Browser.any3d = any3d; });
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    const garden = { id: 'selected', Latitude: 37.775, Longitude: -122.438 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true, queryData: [[['plot', garden.id], garden]] });
    await waitFor(() => assert.equal(map?.getZoom(), 17));
    const marker = Object.values(map._layers).find((layer) => layer instanceof Marker);
    await interact(() => marker.openPopup());
    await interact(() => map.setView([37.775, -122.45], 14, { animate: false }));
    await interact(() => map.zoomIn());
    await waitFor(() => assert.ok(view.container.querySelector('.leaflet-zoom-anim')));
    await view.click('View garden details');
    assert.equal(view.path, '/plots/selected');
    await waitFor(() => assert.equal(map.getZoom(), 17));
    assert.ok(Math.abs(map.getCenter().lng - garden.Longitude) < 0.001);
  });

  await t.test('lists the current map area and can return to the whole directory', async (t) => {
    const garden = { id: 'near', Latitude: 37.775, Longitude: -122.43 };
    let visible = latLngBounds([[37.76, -122.44], [37.80, -122.40]]);
    t.mock.method(Map.prototype, 'getBounds', () => visible);
    const index = t.mock.method(Api.plots, 'index', async ({ north, sort }) => ({ data: north && sort ? [garden] : [], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true, canCreatePlot: false });
    await waitFor(() => view.button('List this map area'));
    assert.equal(view.button('Use my location').closest('.leaflet-container'), null);
    const resultsRegion = view.container.querySelector('.explore-content');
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
    visible = latLngBounds([[37.77, -122.49], [37.79, -122.47]]);
    await view.click('List this map area');
    await waitFor(() => assert.ok(index.mock.calls.some(({ arguments: [params] }) => params.sort && params.west === -122.49)));
    await interact(() => view.button('Show all gardens').focus());
    await view.click('Show all gardens');
    await waitFor(() => assert.match(view.container.textContent, /No gardens recorded/));
    assert.ok(dom.window.document.activeElement === resultsRegion, 'the results keep keyboard focus when the clear button disappears');
  });

  await t.test('fits a changed set of search pins after a refresh', async (t) => {
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    const east = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    const west = { id: 'west', Latitude: 37.775, Longitude: -122.498 };
    let garden = east;
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    await waitFor(() => assert.equal(map?.getZoom(), 17));
    assert.ok(Math.abs(map.getCenter().lng - east.Longitude) < 0.001);
    await interact(() => map.setView([37.775, -122.413], 17, { animate: false }));
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots', 'explore'] }));
    assert.ok(Math.abs(map.getCenter().lng + 122.413) < 0.001, 'unchanged results leave a manually positioned map alone');
    garden = west;
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots', 'explore'] }));
    await waitFor(() => assert.ok(view.container.querySelector('[data-explore-result="west"]')));
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng - west.Longitude) < 0.001));
  });

  await t.test('keeps the selected pin when refreshed search results no longer match it', async (t) => {
    desktopDetailMap(t);
    const garden = { id: 'selected', Latitude: 37.775, Longitude: -122.438 };
    let results = [garden];
    t.mock.method(Api.plots, 'index', async () => ({ data: results, headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true, queryData: [[['plot', garden.id], garden]] });
    const pin = () => view.container.querySelector('[data-explore-result="selected"]');
    await waitFor(() => assert.ok(pin()));
    const marker = Object.values(map._layers).find((layer) => layer instanceof Marker);
    await interact(() => marker.openPopup());
    await view.click('View garden details');

    results = [];
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots', 'explore'] }));
    await waitFor(() => assert.match(view.container.textContent, /No gardens match your search/));
    assert.ok(pin(), 'garden details still show the selected pin');

    await view.click('Back to results');
    assert.equal(pin(), null, 'the selected pin does not reappear in results');
  });

  for (const entry of ['/', '/?q=Garden']) {
    await t.test(`shows fresh selected garden details in the map popup at ${entry}`, async (t) => {
      desktopDetailMap(t);
      const summary = { id: 'fresh', Latitude: 37.775, Longitude: -122.42, stage: 'potential', 'Pocket Garden Name': 'Old name' };
      t.mock.method(Api.plots, 'index', async () => ({ data: [summary], headers: {} }));
      t.mock.method(Api.plots, 'get', async () => ({ data: { ...summary, stage: 'preparing', 'Pocket Garden Name': 'Current name' } }));
      const view = await mount(t, { initialEntry: entry, showHome: true });
      const selectedMarker = () => Object.values(map?._layers ?? {}).find((layer) => layer instanceof Marker && layer.getElement()?.dataset.exploreResult === 'fresh');
      await waitFor(() => assert.ok(selectedMarker()));
      await interact(() => selectedMarker().openPopup());
      assert.match(view.container.querySelector('.leaflet-popup').textContent, /Potential site/);
      await view.click('View garden details');
      await waitFor(() => assert.match(view.container.querySelector('aside').textContent, /Preparing/));

      await interact(() => selectedMarker().openPopup());
      assert.match(view.container.querySelector('.leaflet-popup').textContent, /Preparing/);
      assert.equal(selectedMarker().getElement().getAttribute('aria-label'), 'Current name · Preparing');
      assert.equal(selectedMarker().getElement().title, 'Current name');
    });
  }

  await t.test('keeps a result at the edge of map coverage fully visible', async (t) => {
    t.mock.method(Map.prototype, 'getSize', () => point(375, 400));
    const garden = { id: 'west-edge', Latitude: 37.77, Longitude: -122.515 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Edge', showHome: true });
    await waitFor(() => assert.ok(view.container.querySelector('[data-explore-result="west-edge"]')));
    await waitFor(() => assert.equal(map.getZoom(), 17));
    const pin = map.latLngToContainerPoint([garden.Latitude, garden.Longitude]);
    assert.ok(pin.x >= 12 && pin.x <= 362 && pin.y >= 41 && pin.y <= 400, `pin anchor ${pin} should leave space for the whole marker`);
  });

  await t.test('restores the search map viewport and pin focus after closing details', async (t) => {
    dom.window.sessionStorage.clear();
    const plot = { id: 'recGarden', Latitude: 37.78, Longitude: -122.43 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [plot], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true, queryData: [[['plot', plot.id], plot]] });
    const findMarker = () => Object.values(map?._layers ?? {}).find((layer) => layer instanceof Marker);
    await waitFor(() => assert.ok(findMarker()));
    await waitFor(() => assert.equal(map.getZoom(), 17));
    await interact(() => findMarker().openPopup());
    await interact(() => map.setView([37.78, -122.43], 11, { animate: false }));
    await view.click('View garden details');
    await waitFor(() => assert.equal(view.path, '/plots/recGarden'));
    await view.click('Back to results');
    await waitFor(() => assert.equal(map.getZoom(), 11));
    assert.equal(view.location.search, '?q=Garden');
    assert.equal(dom.window.document.activeElement, findMarker().getElement());
  });

  await t.test('restores a visible marker when switching gardens from the details map', async (t) => {
    desktopDetailMap(t);
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    const east = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    const west = { id: 'west', Latitude: 37.775, Longitude: -122.498 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [east, west], headers: {} }));
    const view = await mount(t, {
      initialEntry: '/?q=Garden', showHome: true, queryData: [[['plot', 'east'], east], [['plot', 'west'], west]],
    });
    const findMarker = (id) => Object.values(map?._layers ?? {}).find((layer) => layer instanceof Marker && layer.getElement()?.dataset.exploreResult === id);
    await waitFor(() => assert.ok(findMarker('east') && findMarker('west')));
    await waitFor(() => assert.equal(map.getMinZoom(), 10));
    const setView = t.mock.method(map, 'setView');
    const openGarden = async (garden) => {
      await interact(() => map.setView([garden.Latitude, garden.Longitude], 17, { animate: false }));
      await interact(() => findMarker(garden.id).openPopup());
      const callsBeforeOpening = setView.mock.calls.length;
      await view.click('View garden details');
      await waitFor(() => assert.ok(setView.mock.calls.slice(callsBeforeOpening).some(({ arguments: [center, zoom] }) => (
        zoom === 17 && center[0] === garden.Latitude && center[1] === garden.Longitude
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
    let size = point(1200, 650);
    t.mock.method(Map.prototype, 'getSize', () => size.clone());
    const gardens = [
      { id: 'west', Latitude: 37.775, Longitude: -122.49 },
      { id: 'east', Latitude: 37.777, Longitude: -122.457 },
    ];
    t.mock.method(Api.plots, 'index', async () => ({ data: gardens, headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    const waitForPins = () => waitFor(() => assert.equal(view.container.querySelectorAll('.garden-pin[data-explore-result]').length, 2));
    await waitForPins();
    await waitFor(() => assert.equal(map.getMinZoom(), 10));
    await interact(() => map.setView([37.775, -122.49], 17, { animate: false }));
    await interact(() => view.field('List').click());
    await interact(() => view.field('Map').click());
    await waitForPins();
    await waitFor(() => assert.equal(map.getZoom(), 17));

    await interact(() => view.field('List').click());
    size = point(375, 400);
    await interact(() => view.field('Map').click());
    await waitForPins();
    await waitFor(() => {
      for (const { Latitude, Longitude } of gardens) {
        const pin = map.latLngToContainerPoint([Latitude, Longitude]);
        assert.ok(pin.x >= 12 && pin.x <= size.x - 13 && pin.y >= 41 && pin.y <= size.y);
      }
    });
  });

  for (const motion of ['drag', 'zoom']) {
    await t.test(`pauses pending viewport work during ${motion}, including resize`, async (t) => {
      let visible = latLngBounds([[37.77, -122.43], [37.78, -122.42]]);
      t.mock.method(Map.prototype, 'getBounds', () => visible);
      const garden = { id: 'garden', Latitude: 37.775, Longitude: -122.425 };
      const list = t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
      const view = await mount(t, { initialEntry: '/', showHome: true });
      await waitFor(() => assert.equal(list.mock.calls.length, 1));
      const markers = () => Object.values(map._layers).filter((layer) => layer instanceof Marker);
      await waitFor(() => assert.equal(markers().length, 1));
      const originalMarker = markers()[0];

      visible = latLngBounds([[37.79, -122.41], [37.80, -122.40]]);
      await interact(() => map.fire('moveend'));
      await interact(() => delay(50));
      // A new interaction begins before the previous debounce expires.
      visible = latLngBounds([[37.80, -122.40], [37.81, -122.39]]);
      await interact(() => map.fire('movestart').fire(`${motion}start`));
      await interact(() => delay(300));
      assert.equal(list.mock.calls.length, 1, 'do not fetch intermediate bounds during an active interaction');
      assert.deepEqual(markers(), [originalMarker], 'do not cull markers mid-interaction');

      Object.defineProperties(map.getContainer(), { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
      await interact(() => map.invalidateSize({ animate: false }));
      await interact(() => delay(300));
      assert.equal(list.mock.calls.length, 1, 'resize must not restart work while the interaction is active');
      assert.deepEqual(markers(), [originalMarker]);

      visible = latLngBounds([[37.81, -122.39], [37.82, -122.38]]);
      await interact(() => map.fire(`${motion}end`).fire('moveend'));
      await waitFor(() => assert.equal(list.mock.calls.length, 2));
      const bounds = list.mock.calls.at(-1).arguments[0];
      assert.ok(bounds.north >= visible.getNorth() && bounds.south <= visible.getSouth());
      assert.ok(bounds.east >= visible.getEast() && bounds.west <= visible.getWest());
      await interact(() => map.fire('resize'));
      await interact(() => delay(300));
      assert.equal(list.mock.calls.length, 2, 'settled covered bounds still reuse the fetched data');
      await view.unmount();
    });
  }

  await t.test('waits for a flick to settle when the viewport resizes during inertia', async (t) => {
    let visible = latLngBounds([[37.77, -122.43], [37.78, -122.42]]);
    t.mock.method(Map.prototype, 'getBounds', () => visible);
    const index = t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => assert.equal(index.mock.calls.length, 1));
    const container = map.getContainer();
    Object.defineProperties(container, { clientWidth: { value: 800, configurable: true }, clientHeight: { value: 600 } });
    await interact(() => map.invalidateSize());
    await interact(() => {
      // Leaflet ends the drag before starting its inertial pan, with no second movestart.
      map.fire('movestart').fire('dragstart').fire('dragend');
      map.panBy([40, 0], { animate: true, noMoveStart: true, duration: 0.85 });
    });
    visible = latLngBounds([[37.79, -122.41], [37.8, -122.4]]);
    Object.defineProperty(container, 'clientWidth', { value: 760 });
    await interact(() => map.invalidateSize());
    await interact(() => delay(330));
    assert.ok(map.getPane('mapPane').classList.contains('leaflet-pan-anim'));
    assert.equal(index.mock.calls.length, 1, 'a resize should not fetch intermediate pan bounds');
    await waitFor(() => assert.equal(index.mock.calls.length, 2));
  });

  await t.test('unloads offscreen markers and restores cached pins without requests or recreating retained markers', async (t) => {
    const center = { id: 'center', Latitude: 37.78, Longitude: -122.42 };
    const edge = { id: 'edge', Latitude: 37.781, Longitude: -122.428 };
    const margin = { id: 'margin', Latitude: 37.78, Longitude: -122.4255 };
    const buffered = { id: 'buffered', Latitude: 37.78, Longitude: -122.448 };
    const list = t.mock.method(Api.plots, 'index', async () => ({ data: [center, edge, margin, buffered], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true });
    const markers = () => Object.values(map._layers).filter((layer) => layer instanceof Marker);
    const markerAt = (plot) => markers().find((marker) => marker.getLatLng().lat === plot.Latitude && marker.getLatLng().lng === plot.Longitude);
    await waitFor(() => assert.equal(list.mock.calls.length, 1));
    await waitFor(() => assert.equal(markers().length, 3, 'data in the fetch buffer should not all become markers'));
    const originalCenter = markerAt(center);
    const originalEdge = markerAt(edge);
    const positionUpdates = t.mock.method(originalCenter, 'setLatLng');

    let visible = latLngBounds([[37.775, -122.425], [37.785, -122.415]]);
    t.mock.method(map, 'getBounds', () => visible);
    await interact(() => map.fire('zoomend').fire('moveend'));
    await waitFor(() => assert.equal(markers().length, 2, 'zooming in should unload distant markers'));
    assert.ok(markerAt(margin), 'keep a small margin of offscreen pins to avoid churn near the screen edge');
    assert.strictEqual(markerAt(center), originalCenter);
    assert.equal(markerAt(edge), undefined);
    assert.equal(list.mock.calls.length, 1);

    for (const delta of [0.00001, -0.00001]) {
      visible = latLngBounds([[37.775 + delta, -122.425], [37.785 + delta, -122.415]]);
      await interact(() => map.fire('moveend'));
      await interact(() => delay(300));
      assert.strictEqual(markerAt(center), originalCenter);
      assert.equal(positionUpdates.mock.calls.length, 0, 'retained markers should not receive redundant position updates');
    }

    visible = latLngBounds([[37.775, -122.43], [37.785, -122.42]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.ok(markerAt(edge)));
    assert.notStrictEqual(markerAt(edge), originalEdge, 'an unloaded marker is recreated from cached data');
    assert.strictEqual(markerAt(center), originalCenter);
    assert.equal(list.mock.calls.length, 1);

    // Keep an open popup mounted even when the viewport moves away from it.
    const edgeMarker = markerAt(edge);
    await interact(() => edgeMarker.openPopup());
    visible = latLngBounds([[37.775, -122.425], [37.785, -122.415]]);
    await interact(() => map.fire('moveend'));
    await interact(() => delay(300));
    assert.strictEqual(markerAt(edge), edgeMarker);
    assert.equal(edgeMarker.isPopupOpen(), true);
    await interact(() => edgeMarker.closePopup());
    await waitFor(() => assert.equal(markerAt(edge), undefined));

    visible = latLngBounds([[37.76, -122.449], [37.80, -122.409]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.ok(markerAt(buffered), 'panning into the fetch buffer should use cached data'));
    assert.equal(list.mock.calls.length, 1);
    assert.equal(positionUpdates.mock.calls.length, 0);
    assert.equal(view.client.getQueryCache().findAll({ queryKey: ['plots'] }).find(({ queryKey }) => typeof queryKey[1] === 'object').state.data.length, 4);

    const bufferedMarker = markerAt(buffered);
    await interact(() => bufferedMarker.openPopup());
    list.mock.mockImplementation(async () => ({ data: [], headers: {} }));
    visible = latLngBounds([[37.81, -122.40], [37.82, -122.39]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.equal(list.mock.calls.length, 2));
    await waitFor(() => assert.equal(markers().length, 1));
    assert.strictEqual(markerAt(buffered), bufferedMarker, 'the open popup survives replacement fetch coverage');
    assert.equal(bufferedMarker.isPopupOpen(), true);
    await interact(() => bufferedMarker.closePopup());
    await waitFor(() => assert.equal(markers().length, 0));
  });

  await t.test('retains the selected garden outside rendering and fetched coverage without duplicates', async (t) => {
    desktopDetailMap(t);
    const selected = { id: 'selected', Latitude: 37.78, Longitude: -122.428 };
    const list = t.mock.method(Api.plots, 'index', async () => ({ data: [selected], headers: {} }));
    const view = await mount(t, { initialEntry: '/plots/selected', showHome: true, queryData: [[['plot', selected.id], selected]] });
    await waitFor(() => assert.equal(list.mock.calls.length, 1));
    const markers = () => Object.values(map._layers).filter((layer) => layer instanceof Marker);
    await waitFor(() => assert.equal(markers().length, 1));
    const original = markers()[0];
    let visible = latLngBounds([[37.775, -122.425], [37.785, -122.415]]);
    t.mock.method(map, 'getBounds', () => visible);
    await interact(() => map.fire('moveend'));
    await interact(() => delay(300));
    assert.deepEqual(markers(), [original]);
    assert.equal(list.mock.calls.length, 1);

    list.mock.mockImplementation(async () => ({ data: [], headers: {} }));
    visible = latLngBounds([[37.81, -122.40], [37.82, -122.39]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.equal(list.mock.calls.length, 2));
    await waitFor(() => assert.equal(view.client.isFetching(), 0));
    assert.deepEqual(markers(), [original]);
  });

  const { data: capabilities } = await Api.maintenance.capabilities();
  const visitAccess = [['maintenance-capabilities', testAccount], capabilities];
  for (const [tab, routeId, action, returnAction = 'Cancel'] of [
    ['History', 'recGarden', 'Add an update'],
    ['History', '11111111-1111-4111-8111-111111111111', 'Add an update'],
    ['Info', 'recGarden', 'Photo update'],
    ['Plants', 'recGarden', 'Add an update'],
    ['Info', 'recGarden', 'Photo update', 'Browser Back'],
  ]) {
    await t.test(`${returnAction} restores the viewport after opening ${action} from ${tab} at /plots/${routeId}`, async (t) => {
      desktopDetailMap(t);
      dom.window.sessionStorage.clear();
      t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
      const plot = { id: 'recGarden', stage: 'active', Latitude: 37.78, Longitude: -122.428, plants: [] };
      t.mock.method(Api.plots, 'index', async () => ({ data: [plot], headers: {} }));
      t.mock.method(Api.maintenance, 'index', async () => ({ data: [], headers: {} }));
      const view = await mount(t, {
        initialEntry: `/plots/${routeId}`,
        showHome: true,
        queryData: [[['plot', routeId], plot], [['plot', plot.id], plot], visitAccess],
      });
      await waitFor(() => assert.equal(map?.getZoom(), 17));

      await interact(() => map.setView([37.79, -122.42], 16, { animate: false }));
      const center = map.getCenter();
      assert.equal(dom.window.sessionStorage.length, 0, 'ordinary map movements do not persist a maintenance viewport');

      if (tab !== 'Info') await view.click(tab);
      const originalMap = map;
      await view.click(action);
      if (returnAction === 'Cancel') await view.click('Cancel');
      else await view.navigate(-1);

      await waitFor(() => assert.notStrictEqual(map, originalMap));
      assert.equal(view.path, `/plots/${plot.id}`);
      assert.equal(view.location.search, returnAction === 'Cancel' ? '?tab=updates' : '');
      await waitFor(() => assert.equal(map.getZoom(), 16));
      const restoredCenter = map.getCenter();
      assert.ok(restoredCenter.equals(center, 0.00002), `Expected ${center}, got ${restoredCenter}`);
      assert.equal(dom.window.document.activeElement, view.button(action));

      if (tab === 'Info' && returnAction === 'Cancel') {
        await interact(() => map.setZoom(15, { animate: false }));
        await view.navigate(-1);
        await view.navigate(-1);
        assert.equal(view.location.search, '');
        await waitFor(() => assert.equal(map.getZoom(), 16));
        assert.ok(map.getCenter().equals(center, 0.00002));
      }
    });
  }

  for (const [action, returnAction] of [
    ['Edit garden details', 'Cancel'],
    ['Print sign', 'Back to garden'],
    ['Print sign', 'Browser Back'],
  ]) {
    await t.test(`${returnAction} after ${action} restores the map, tab, and focus`, async (t) => {
      desktopDetailMap(t);
      dom.window.sessionStorage.clear();
      t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
      const plot = { id: 'recGarden', Latitude: 37.78, Longitude: -122.428 };
      t.mock.method(Api.plots, 'index', async () => ({ data: [plot], headers: {} }));
      t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
      const view = await mount(t, {
        initialEntry: '/plots/recGarden?tab=plants',
        showHome: true,
        user: { id: 'editor', emailVerified: true, isAdmin: true },
        queryData: [[['plot', plot.id], plot]],
      });
      await waitFor(() => assert.equal(map?.getZoom(), 17));
      await interact(() => map.setView([37.79, -122.42], 16, { animate: false }));
      const center = map.getCenter();
      const originalMap = map;
      await view.click(action);
      if (returnAction === 'Browser Back') await view.navigate(-1);
      else {
        await waitFor(() => view.button(returnAction));
        await view.click(returnAction);
      }

      assert.equal(view.location.search, '?tab=plants');
      await waitFor(() => assert.notStrictEqual(map, originalMap));
      await waitFor(() => assert.equal(map.getZoom(), 16));
      assert.ok(map.getCenter().equals(center, 0.00002));
      assert.equal(dom.window.document.activeElement, view.button(action));
    });
  }

  await t.test('restores a wider detail zoom after starting an update from a searched garden', async (t) => {
    desktopDetailMap(t);
    dom.window.sessionStorage.clear();
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    const plot = { id: 'recGarden', stage: 'active', Latitude: 37.78, Longitude: -122.428 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [plot], headers: {} }));
    t.mock.method(Api.maintenance, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true, queryData: [[['plot', plot.id], plot], visitAccess] });
    const pin = await waitFor(() => {
      const marker = view.container.querySelector('.garden-pin[data-explore-result]');
      assert.ok(marker);
      return marker;
    });
    await interact(() => pin.click());
    await view.click('View garden details');
    // Wait for the detail camera update itself; the single-pin search fit already uses zoom 17 with search padding.
    await waitFor(() => {
      assert.equal(map.getZoom(), 17);
      assert.ok(map.getCenter().equals([plot.Latitude, plot.Longitude], 0.00002));
    });
    await interact(() => map.setZoom(11, { animate: false }));
    await waitFor(() => assert.equal(map.getZoom(), 11));

    await view.click('Photo update');
    await view.click('Cancel');
    assert.equal(view.location.search, '?tab=updates');
    await waitFor(() => assert.equal(map.getZoom(), 11));
  });

  await t.test('Browser Back restores the viewport after reloading an uncached garden alias', async (t) => {
    desktopDetailMap(t);
    dom.window.sessionStorage.clear();
    const alias = 'recGarden';
    const plot = { id: '11111111-1111-4111-8111-111111111111', stage: 'active', Latitude: 37.78, Longitude: -122.428, plants: [] };
    const reload = Promise.withResolvers();
    const get = t.mock.method(Api.plots, 'get', () => reload.promise);
    t.mock.method(Api.plots, 'index', async () => ({ data: [plot], headers: {} }));
    t.mock.method(Api.maintenance, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, {
      initialEntry: `/plots/${alias}?tab=updates`,
      showHome: true,
      queryData: [[['plot', alias], plot], [['plot', plot.id], plot], visitAccess],
    });
    await waitFor(() => assert.equal(map?.getZoom(), 17));
    await interact(() => map.setView([37.79, -122.42], 16, { animate: false }));
    const center = map.getCenter();
    const originalMap = map;
    await view.click('Add an update');
    view.client.removeQueries({ queryKey: ['plot', alias], exact: true });
    await view.navigate(-1);
    await waitFor(() => assert.notStrictEqual(map, originalMap));
    await waitFor(() => assert.equal(get.mock.calls.length, 1));
    await interact(() => reload.resolve({ data: plot }));
    await waitFor(() => assert.equal(map.getZoom(), 16));
    assert.ok(map.getCenter().equals(center, 0.00002));
    assert.equal(dom.window.document.activeElement, view.button('Add an update'));
  });

  await t.test('batches viewport changes and reuses buffered coverage', async (t) => {
    t.mock.method(Map.prototype, 'getBounds', () => latLngBounds([[37.785, -122.435], [37.795, -122.425]]));
    const garden = { id: 'garden', Latitude: 37.79, Longitude: -122.43 };
    const list = t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => assert.ok(map));
    await waitFor(() => assert.equal(list.mock.calls.length, 1));
    const marker = () => Object.values(map._layers).find((layer) => layer instanceof Marker);
    await waitFor(() => assert.ok(marker()));
    const originalMarker = marker();
    list.mock.resetCalls();

    // Use the real Leaflet event subscription with deterministic geographic viewports.
    let visible = latLngBounds([[37.76, -122.44], [37.78, -122.42]]);
    t.mock.method(map, 'getBounds', () => visible);
    await interact(() => {
      for (const delta of [0, 0.01, 0.02]) {
        visible = latLngBounds([[37.76 + delta, -122.44], [37.78 + delta, -122.42]]);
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
      [[37.781, -122.439], [37.801, -122.419]], // small pan
      [[37.788, -122.433], [37.792, -122.427]], // zoom in
      [[37.788001, -122.433001], [37.792001, -122.427001]],
    ]) {
      visible = latLngBounds(area);
      await interact(() => map.fire('moveend').fire('resize'));
      await interact(() => delay(300));
      assert.equal(list.mock.calls.length, 1, 'covered movement should reuse results');
    }
    await interact(() => view.client.invalidateQueries({ queryKey: ['plots'] }));
    assert.equal(list.mock.calls.length, 2, 'save invalidation must refresh unchanged coverage');
    assert.strictEqual(marker(), originalMarker);

    const coverageKey = ['plots', { north: coverage.north, south: coverage.south, east: coverage.east, west: coverage.west }];
    await interact(() => view.client.setQueryData(coverageKey, [garden], { updatedAt: Date.now() - 31_000 }));
    await waitFor(() => assert.equal(view.client.getQueryCache().find({ queryKey: coverageKey }).isStale(), true));
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.equal(list.mock.calls.length, 3, 'expired coverage refreshes on movement'));

    const pending = Promise.withResolvers();
    list.mock.mockImplementation(() => pending.promise);
    visible = latLngBounds([[37.81, -122.40], [37.82, -122.39]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.equal(list.mock.calls.length, 4));
    assert.equal(marker(), undefined, 'offscreen markers unload while replacement coverage loads');
    const obsoleteSignal = list.mock.calls.at(-1).arguments[1];
    list.mock.mockImplementation(async () => ({ data: [garden], headers: {} }));
    visible = latLngBounds([[37.74, -122.49], [37.75, -122.48]]);
    await interact(() => map.fire('moveend'));
    await waitFor(() => assert.equal(list.mock.calls.length, 5));
    assert.equal(obsoleteSignal.aborted, true);
    await interact(() => pending.resolve({ data: [{ ...garden, id: 'obsolete' }], headers: {} }));
    await interact(() => delay(30));
    assert.equal(marker(), undefined, 'neither cached offscreen plots nor obsolete results should render');
    await waitFor(() => assert.equal(view.client.getQueryCache().findAll({ queryKey: ['plots'] }).filter(({ queryKey }) => typeof queryKey[1] === 'object' && queryKey[1] !== null).length, 1));

    list.mock.mockImplementation(async () => { throw new Error('Offline'); });
    visible = latLngBounds([[37.72, -122.47], [37.73, -122.46]]);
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
    assert.equal(view.container.querySelectorAll('.leaflet-marker-icon').length, 0);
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
    await waitFor(() => assert.equal(view.container.querySelectorAll('.leaflet-marker-icon').length, 2));
  });

  await t.test('creation shortcut respects permissions, bounds, markers and controls, then prefills the form', async (t) => {
    dom.window.sessionStorage.clear();
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ features: [] }) }));
    t.mock.method(Api.plots, 'index', async () => ({ data: [{ id: 'garden', Latitude: 37.775, Longitude: -122.42 }], headers: {} }));
    const create = t.mock.method(Api.plots, 'create', async () => { throw new Error('Unexpected save'); });
    const view = await mount(t, { initialEntry: '/', showHome: true, canCreatePlot: false });
    await waitFor(() => assert.ok(view.container.querySelector('.leaflet-container')));
    assert.equal(map.doubleClickZoom.enabled(), true);
    await interact(() => map.getContainer().dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true })));
    assert.equal(view.path, '/');
    assert.doesNotMatch(view.container.textContent, /Start a Pocket Garden/);

    await interact(() => view.client.setQueryData(['plots', 'capabilities'], { canCreatePlot: true }));
    await waitFor(() => assert.equal(map.doubleClickZoom.enabled(), false));
    assert.ok(view.button('Start a Pocket Garden'));
    for (const [lat, lng] of [[37.70799, -122.43], [37.83301, -122.43], [37.77, -122.51501], [37.77, -122.35499]]) {
      await interact(() => map.fire('dblclick', { latlng: { lat, lng } }));
      assert.equal(view.path, '/');
    }
    await waitFor(() => assert.ok(view.container.querySelector('.leaflet-marker-icon')));
    for (const target of [view.container.querySelector('.leaflet-marker-icon'), view.container.querySelector('.leaflet-control-zoom-in'), view.button('Use my location')]) {
      await interact(() => target.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true })));
      assert.equal(view.path, '/', 'marker and control double-clicks must not create a garden');
    }
    const point = map.latLngToContainerPoint([37.77, -122.43]);
    await interact(() => map.getContainer().dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y })));
    await waitFor(() => assert.equal(view.path, '/plots/new'));
    await waitFor(() => assert.ok(readDraft()?.position));
    assert.ok(Math.abs(readDraft().position.latitude - 37.77) < 0.0001);
    assert.ok(Math.abs(readDraft().position.longitude + 122.43) < 0.0001);
    assert.match(view.container.textContent, /Location set/);
    assert.equal(create.mock.calls.length, 0);
  });

  await t.test('normal creation button still opens the form without a pin', async (t) => {
    dom.window.sessionStorage.clear();
    t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await view.click('Start a Pocket Garden');
    await waitFor(() => assert.equal(view.path, '/plots/new'));
    assert.match(view.container.textContent, /A map pin is required/);
  });
});
