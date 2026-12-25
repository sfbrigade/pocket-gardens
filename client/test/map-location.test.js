import { mockPhoton } from './helpers/photon.js';
import { LngLatBounds, Map as MapLibreMap } from 'maplibre-gl';
import { setupMapTests } from './helpers/map-harness.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interact, setupPlotTests, waitFor } from './helpers/plot-harness.js';

test('current location on the map', async (t) => {
  const { dom, Api, mockDesktop, mount, readDraft } = await setupPlotTests(t);
  let map;
  const maps = setupMapTests(t, (instance) => { map = instance; });
  const getBounds = MapLibreMap.prototype.getBounds;
  t.mock.method(MapLibreMap.prototype, 'getBounds', () => new LngLatBounds([[-122.44, 37.76], [-122.40, 37.80]]));
  t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
  t.mock.method(Api.plots, 'nearby', async () => ({ data: [] }));
  mockPhoton(t);

  let watchId = 0;
  const watchPosition = t.mock.fn(() => ++watchId);
  const clearWatch = t.mock.fn();
  Object.defineProperty(dom.window.navigator, 'geolocation', { configurable: true, value: { watchPosition, clearWatch } });
  const reportLocation = (latitude, longitude, accuracy) => interact(() => watchPosition.mock.calls.at(-1).arguments[0]({
    coords: { latitude, longitude, accuracy }, timestamp: Date.now(),
  }));
  const locationLayers = () => [...maps.markers].filter((marker) => marker.getElement().hasAttribute('data-map-location'));
  const dot = () => locationLayers()[0];
  const diameter = () => parseFloat(dot().getElement().style.getPropertyValue('--accuracy'));
  const assertLocation = (latitude, longitude, accuracy) => {
    assert.deepEqual(dot().getLngLat().toArray(), [longitude, latitude]);
    const metresPerPixel = Math.cos(latitude * Math.PI / 180) * 40075017 / (512 * 2 ** map.getZoom());
    assert.ok(Math.abs(diameter() * metresPerPixel - 2 * accuracy) < 0.01, 'accuracy is a radius in metres');
  };

  await t.test('a list fix ranks page one once, retains sorting through navigation and clears it on request', async (t) => {
    const garden = { id: 'garden', Latitude: 37.775, Longitude: -122.42, stage: 'active' };
    const nearby = t.mock.method(Api.plots, 'nearby', async () => ({ data: [{ ...garden, distanceMetres: 121 }] }));
    t.mock.method(Api.plots, 'get', async () => ({ data: garden }));
    const view = await mount(t, { initialEntry: '/?q=mural&view=list&page=2', showHome: true });
    await view.click('Use my location');
    await interact(() => watchPosition.mock.calls.at(-1).arguments[1]({ code: 3 }));
    assert.equal(watchPosition.mock.calls.at(-1).arguments[2].enableHighAccuracy, false);
    await reportLocation(37.775111, -122.422277, 20);
    await waitFor(() => assert.match(view.container.textContent, /120 m away/));
    assert.equal(view.location.search, '?q=mural&view=list');
    assert.deepEqual(nearby.mock.calls[0].arguments[0], { latitude: 37.7751, longitude: -122.4223, search: 'mural', pageSize: 25, offset: 0 });
    await reportLocation(37.777, -122.432, 10);
    assert.equal(nearby.mock.calls.length, 1);
    await interact(() => view.container.querySelector('a[data-explore-result]').click());
    await waitFor(() => view.button('Add an update'));
    await view.click('Add an update');
    await waitFor(() => assert.equal(view.path, '/plots/garden/updates/new'));
    await view.navigate(-2);
    await waitFor(() => assert.match(view.container.textContent, /120 m away/));
    await view.click('Clear location');
    await waitFor(() => assert.match(view.container.textContent, /No gardens match/));
    assert.doesNotMatch(view.container.textContent, /Nearest first|120 m away/);
    assert.doesNotMatch(JSON.stringify(dom.window.sessionStorage), /37\.7751|122\.422/);
  });

  await t.test('changing sort order starts at the first garden even on page one', async (t) => {
    const garden = { id: 'garden', Latitude: 37.775, Longitude: -122.42 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden] }));
    t.mock.method(Api.plots, 'nearby', async () => ({ data: [{ ...garden, distanceMetres: 121 }] }));
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true });
    await waitFor(() => assert.ok(view.container.querySelector('a[data-explore-result]')));
    const scroll = view.container.querySelector('[data-explore-scroll]');
    scroll.scrollTop = 350;
    await interact(() => scroll.dispatchEvent(new dom.window.Event('scroll')));
    await view.click('Use my location');
    await reportLocation(37.775, -122.422, 20);
    await waitFor(() => assert.match(view.container.textContent, /120 m away/));
    assert.equal(scroll.scrollTop, 0);
    scroll.scrollTop = 250;
    await interact(() => scroll.dispatchEvent(new dom.window.Event('scroll')));
    await view.click('Clear location');
    await waitFor(() => assert.doesNotMatch(view.container.textContent, /Nearest first/));
    assert.equal(scroll.scrollTop, 0);
  });

  for (const viewName of ['list', 'map']) {
    await t.test(`manual fallback from ${viewName} stays on the map and supersedes GPS and garden creation`, async (t) => {
      const plot = { id: 'spot', Latitude: 37.775, Longitude: -122.42 };
      t.mock.method(Api.plots, 'index', async () => ({ data: [plot] }));
      const nearby = t.mock.method(Api.plots, 'nearby', async () => ({ data: [{ ...plot, distanceMetres: 0 }] }));
      const view = await mount(t, { initialEntry: '/?q=spot&view=' + viewName, showHome: true });
      await waitFor(() => view.button('Use my location'));
      await view.click('Use my location');
      if (viewName === 'list') await interact(() => watchPosition.mock.calls.at(-1).arguments[1]({ code: 1 }));
      else await reportLocation(37.85, -122.42, 10);
      const fallback = 'Set where you are by tapping the map';
      await view.click(fallback);
      await waitFor(() => assert.equal(maps.pinForPlot('spot')?.disabled, true));
      const tap = { lngLat: { lat: 37.775, lng: -122.42 }, originalEvent: { target: map.getCanvas() } };
      if (viewName === 'map') {
        assert.ok(clearWatch.mock.calls.some(({ arguments: [id] }) => id === watchId));
        await interact(() => map.fire('click', { ...tap, lngLat: { lat: 37.85, lng: -122.42 } }));
        assert.match(view.container.textContent, /outside the supported area/);
        assert.equal(nearby.mock.calls.length, 0);
      } else {
        await view.click('Cancel');
        assert.equal(maps.pinForPlot('spot').disabled, false);
        await view.click(fallback);
      }
      await interact(() => map.fire('click', tap));
      // The browser delivers dblclick after the click that already completed placement.
      await interact(() => map.fire('dblclick', tap));
      await waitFor(() => assert.equal(nearby.mock.calls.length, 1));
      assert.equal(view.path, '/');
      assert.equal(view.field('Map').checked, true);
      assert.equal(dot().getElement().dataset.hasAccuracy, 'false');
      await reportLocation(37.776, -122.425, 10);
      assert.deepEqual(dot().getLngLat().toArray(), [-122.42, 37.775]);
      await interact(() => view.field('List').click());
      await waitFor(() => assert.match(view.container.textContent, /< 10 m away/));
    });
  }

  await t.test('tracks the dot and accuracy without interrupting browsing, and cleans up watches', async (t) => {
    const count = watchPosition.mock.calls.length;
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => assert.ok(view.button('Use my location')));
    assert.equal(watchPosition.mock.calls.length, count, 'tracking starts only after the button is pressed');
    assert.equal(locationLayers().length, 0);
    const jumpTo = t.mock.method(map, 'jumpTo');
    await view.click('Use my location');
    const options = watchPosition.mock.calls.at(-1).arguments[2];
    assert.equal(options.enableHighAccuracy, true);
    await reportLocation(37.775, -122.425, 25);
    assertLocation(37.775, -122.425, 25);
    assert.doesNotMatch(JSON.stringify(dom.window.sessionStorage), /-122\.425/);
    await waitFor(() => assert.equal(jumpTo.mock.calls.length, 1));
    const originalDot = dot();
    const originalDiameter = diameter();
    await interact(() => map.setZoom(15));
    assert.ok(Math.abs(diameter() - originalDiameter / 2) < 0.01);

    await reportLocation(37.776, -122.424, 10);
    assertLocation(37.776, -122.424, 10);
    assert.strictEqual(dot(), originalDot);
    assert.equal(jumpTo.mock.calls.length, 1, 'GPS updates must not recenter the map');

    const previousWatch = watchId;
    await view.click('Use my location');
    assert.ok(clearWatch.mock.calls.some(({ arguments: [id] }) => id === previousWatch));
    await reportLocation(37.777, -122.423, 12);
    await waitFor(() => assert.equal(jumpTo.mock.calls.length, 2, 'pressing the button again recenters'));
    const activeWatch = watchId;
    await view.unmount();
    assert.ok(clearWatch.mock.calls.some(({ arguments: [id] }) => id === activeWatch), 'unmount stops tracking');
  });

  await t.test('switching accounts drops the previous location and ignores late fixes', async (t) => {
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    await reportLocation(37.775, -122.425, 25);
    assertLocation(37.775, -122.425, 25);
    const activeWatch = watchId;
    await view.switchAccount('another-user');
    await reportLocation(37.776, -122.424, 10);
    assert.ok(clearWatch.mock.calls.some(({ arguments: [id] }) => id === activeWatch));
    assert.equal(locationLayers().length, 0);
    assert.doesNotMatch(view.container.textContent, /Clear location|Location found/);
    assert.notEqual(map.getZoom(), 16);
  });

  await t.test('clearing GPS cannot write its map center to session storage on a later zoom', async (t) => {
    dom.window.sessionStorage.clear();
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    await reportLocation(37.777777, -122.423456, 15);
    await view.click('Clear location');
    assert.equal(locationLayers().length, 0);
    await interact(() => map.setZoom(15));
    assert.ok(Math.abs(map.getCenter().lng + 122.4235) < 1e-8);
    assert.doesNotMatch(JSON.stringify(dom.window.sessionStorage), /-122\.423[45]/);
  });

  await t.test('waits for the location recenter before listing the map area', async (t) => {
    const view = await mount(t, { initialEntry: '/', showHome: true, canCreatePlot: false });
    const areaButton = await waitFor(() => view.button('List this map area'));
    t.mock.method(map, 'getBounds', getBounds);
    await interact(() => map.jumpTo({ center: [-122.389, 37.775], zoom: 14 }));
    await view.click('Use my location');
    assert.equal(areaButton.disabled, true);
    await interact(() => map.zoomIn());
    await waitFor(() => assert.ok(map.isZooming()));
    await reportLocation(37.775017, -122.498032, 25);
    assertLocation(37.775017, -122.498032, 25);
    await waitFor(() => assert.equal(areaButton.disabled, false));
    assert.equal(map.getZoom(), 16);
    assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001);
    await view.click('List this map area');
    const [, , east, west] = new URLSearchParams(view.location.search).get('area').split(',').map(Number);
    assert.ok(west <= -122.498032 && east >= -122.498032);
    assert.ok(Math.abs((east + west) / 2 + 122.498) < 1e-8, 'area bounds must not reveal the exact GPS center');
  });

  await t.test('preserves an explicit location recenter when pending search results arrive', async (t) => {
    const results = Promise.withResolvers();
    const garden = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    t.mock.method(Api.plots, 'nearby', () => results.promise);
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    await reportLocation(37.775, -122.498, 25);
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001));
    await interact(() => results.resolve({ data: [garden], headers: {} }));
    await waitFor(() => assert.ok(view.container.querySelector('[data-explore-result="east"]')));
    await waitFor(() => assert.equal(map.getMinZoom(), 9));
    assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001);
  });

  await t.test('preserves an explicit location recenter when resetting filtered map results to page one', async (t) => {
    const east = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    const west = { id: 'west', Latitude: 37.775, Longitude: -122.49 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [east], headers: {} }));
    t.mock.method(Api.plots, 'nearby', async () => ({ data: [{ ...west, distanceMetres: 700 }], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden&page=2', showHome: true });
    await waitFor(() => assert.ok(maps.pinForPlot('east')));
    await view.click('Use my location');
    await reportLocation(37.775, -122.498, 25);
    await waitFor(() => assert.equal(view.location.search, '?q=Garden'));
    await waitFor(() => assert.ok(maps.pinForPlot('west')));
    assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001);
  });

  await t.test('keeps a newer pan after locating and fits the next search', async (t) => {
    const first = Promise.withResolvers();
    const east = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    const next = { id: 'next', Latitude: 37.79, Longitude: -122.41 };
    t.mock.method(Api.plots, 'nearby', ({ search }) => search === 'Garden'
      ? first.promise
      : Promise.resolve({ data: [next], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    await reportLocation(37.775, -122.498, 25);
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001));
    await interact(() => map.jumpTo({ center: [-122.47, 37.775] }));

    await interact(() => first.resolve({ data: [east], headers: {} }));
    await waitFor(() => assert.ok(maps.pinForPlot(east.id)));
    assert.ok(Math.abs(map.getCenter().lng + 122.47) < 0.001, 'the response should leave the map where the user panned');

    await view.change('Search gardens', 'Next');
    await view.submit();
    await waitFor(() => assert.ok(view.container.querySelector('[data-explore-result="next"]')));
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng - next.Longitude) < 0.001));
  });

  await t.test('resumes location and viewport updates after a picker zoom ends at an exact zoom', async (t) => {
    dom.window.sessionStorage.clear();
    let visible = new LngLatBounds([[-122.44, 37.76], [-122.4, 37.8]]);
    t.mock.method(MapLibreMap.prototype, 'getBounds', () => visible);
    const index = t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t);
    await view.click('Choose or adjust the map location');
    await waitFor(() => assert.equal(index.mock.calls.length, 1));
    visible = new LngLatBounds([[-122.49, 37.77], [-122.46, 37.81]]);
    await interact(() => map.zoomIn({ duration: 100 }));
    await waitFor(() => assert.equal(map.getZoom(), 13));
    await waitFor(() => assert.equal(index.mock.calls.length, 2));

    await view.click('Use my location');
    await reportLocation(37.775, -122.425, 25);
    await waitFor(() => assert.deepEqual(readDraft()?.position, { latitude: 37.775, longitude: -122.425, accuracy: 25 }));
  });

  await t.test('ignores a late recenter after opening a garden and still allows a fresh request', async (t) => {
    mockDesktop(t);
    const garden = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true, queryData: [[['plot', garden.id], garden]] });
    await waitFor(() => assert.equal(map?.getZoom(), 16));
    await view.click('Use my location');
    await interact(() => maps.pinForPlot(garden.id).click());
    await view.click('View garden details');

    await reportLocation(37.775, -122.498, 25);
    await waitFor(() => assert.equal(view.button('Use my location').disabled, false));
    assertLocation(37.775, -122.498, 25);
    assert.ok(Math.abs(map.getCenter().lng - garden.Longitude) < 0.001, 'an old request must not move the selected garden offscreen');

    await view.click('Use my location');
    await reportLocation(37.775, -122.498, 25);
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001));
  });

  await t.test('a blank basemap blocks manual placement while keeping GPS available until retry', async (t) => {
    dom.window.sessionStorage.clear();
    const view = await mount(t);
    await view.click('Choose or adjust the map location');
    await waitFor(() => view.button('Use my location'));
    const features = t.mock.method(map, 'queryRenderedFeatures', () => []);
    const tap = () => interact(() => map.fire('click', {
      lngLat: { lat: 37.78, lng: -122.42 }, originalEvent: { target: map.getCanvas() },
    }));
    await interact(() => map.fire('error', { tile: {} }).fire('load').fire('idle'));
    assert.ok(view.button('Place pin at map center').disabled);
    assert.equal(view.button('Use my location').disabled, false);
    await tap();
    assert.ok(!readDraft()?.position);

    await view.click('Use my location');
    await reportLocation(37.775, -122.425, 25);
    await waitFor(() => assert.deepEqual(readDraft()?.position, { latitude: 37.775, longitude: -122.425, accuracy: 25 }));
    const marker = [...maps.markers].find((item) => item.getElement().hasAttribute('data-map-placement'));
    assert.equal(marker.isDraggable(), false);

    const instance = map;
    await view.click('Retry map');
    assert.ok(map === instance);
    assert.deepEqual(maps.style.mock.calls.at(-1).arguments, ['https://tiles.openfreemap.org/styles/positron', { diff: false }]);
    assert.equal(view.button('Use my location').disabled, false);
    await tap();
    assert.deepEqual(readDraft().position, { latitude: 37.775, longitude: -122.425, accuracy: 25 });
    features.mock.mockImplementation(() => [{}]);
    await interact(() => map.fire('idle'));
    assert.equal(view.button('Place pin at map center').disabled, false);
    assert.equal(marker.isDraggable(), true);
    await tap();
    await waitFor(() => assert.deepEqual(readDraft()?.position, { latitude: 37.78, longitude: -122.42 }));

    features.mock.mockImplementation(() => []);
    await interact(() => map.fire('error', { tile: {} }).fire('idle'));
    assert.equal(marker.isDraggable(), false);
    assert.deepEqual(readDraft().position, { latitude: 37.78, longitude: -122.42 });
    features.mock.mockImplementation(() => [{}]);
    await interact(() => map.fire('idle'));
    assert.equal(marker.isDraggable(), true);
  });

  await t.test('keeps a pin placed while the first location fix is pending', async (t) => {
    dom.window.sessionStorage.clear();
    const view = await mount(t);
    await view.click('Choose or adjust the map location');
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    const manual = { latitude: 37.78, longitude: -122.42 };
    await interact(() => map.fire('click', { lngLat: { lat: manual.latitude, lng: manual.longitude }, originalEvent: { target: map.getCanvas() } }));
    await waitFor(() => assert.deepEqual(readDraft()?.position, manual));

    await reportLocation(37.776, -122.424, 10);
    await waitFor(() => assert.equal(view.button('Use my location').disabled, false));
    assertLocation(37.776, -122.424, 10);
    assert.deepEqual(readDraft().position, manual);
  });

  await t.test('recenters the picker once per request, including a repeat fix after panning', async (t) => {
    dom.window.sessionStorage.clear();
    const view = await mount(t);
    await view.click('Choose or adjust the map location');
    await waitFor(() => view.button('Use my location'));
    const jump = t.mock.method(map, 'jumpTo');
    for (const accuracy of [25, 10]) {
      await view.click('Use my location');
      await reportLocation(37.775, -122.425, accuracy);
      await waitFor(() => assert.equal(readDraft()?.position?.accuracy, accuracy));
      assert.equal(jump.mock.calls.length, 1);
      assert.ok(map.getCenter().distanceTo({ lat: 37.775, lng: -122.425 }) < 1);
      await interact(() => map.jumpTo({ center: [-122.44, 37.78] }));
      jump.mock.resetCalls();
    }
  });

  await t.test('ongoing GPS updates preserve a manually adjusted garden pin', async (t) => {
    dom.window.sessionStorage.clear();
    const view = await mount(t);
    await view.click('Choose or adjust the map location');
    await waitFor(() => assert.ok(view.button('Use my location')));
    await view.click('Use my location');
    await reportLocation(37.775, -122.425, 25);
    await waitFor(() => assert.deepEqual(readDraft()?.position, { latitude: 37.775, longitude: -122.425, accuracy: 25 }));
    const viewport = map.getContainer().closest('[data-map-viewport]');
    const controls = view.button('Use my location').closest('[data-map-controls]');
    assert.ok(controls && viewport);
    assert.ok(controls.parentElement === viewport.parentElement, 'picker controls have their own space outside the map viewport');
    const gardenPin = () => [...maps.markers].find((marker) => marker.isDraggable());
    assert.ok(viewport.contains(gardenPin().getElement()));
    await interact(() => {
      gardenPin().setLngLat([-122.42, 37.78]);
      gardenPin().fire('dragend');
    });
    await waitFor(() => assert.deepEqual(readDraft()?.position, { latitude: 37.78, longitude: -122.42 }));
    const jumpTo = t.mock.method(map, 'jumpTo');
    await reportLocation(37.776, -122.424, 10);
    assertLocation(37.776, -122.424, 10);
    assert.deepEqual(readDraft().position, { latitude: 37.78, longitude: -122.42 });
    assert.equal(gardenPin().getLngLat().lat, 37.78);
    assert.equal(jumpTo.mock.calls.length, 0);
  });

  await t.test('a browser without geolocation offers manual placement from the list', async (t) => {
    const original = dom.window.navigator.geolocation;
    Object.defineProperty(dom.window.navigator, 'geolocation', { configurable: true, value: undefined });
    t.after(() => Object.defineProperty(dom.window.navigator, 'geolocation', { configurable: true, value: original }));
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true });
    await view.click('Use my location');
    assert.match(view.container.textContent, /Location access is unavailable/);
    assert.ok(view.button('Set where you are by tapping the map'));
  });

  await t.test('handles permission errors and out-of-coverage locations, and allows retry', async (t) => {
    mockDesktop(t);
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => assert.ok(view.button('Use my location')));
    await view.click('Use my location');
    const deniedWatch = watchId;
    await interact(() => watchPosition.mock.calls.at(-1).arguments[1]({ code: 1 }));
    assert.match(view.container.textContent, /Could not use your location/);
    assert.equal(locationLayers().length, 0);
    assert.ok(clearWatch.mock.calls.some(({ arguments: [id] }) => id === deniedWatch));

    await view.click('Use my location');
    await reportLocation(37.775, -122.425, 25);
    assertLocation(37.775, -122.425, 25);
    const jumpTo = t.mock.method(map, 'jumpTo');
    await reportLocation(34.05, -118.24, 20);
    assert.match(view.container.textContent, /Your location is outside this map/);
    assert.equal(locationLayers().length, 0, 'do not retain an outdated dot inside the map');
    assert.equal(jumpTo.mock.calls.length, 0);

    const nearby = t.mock.method(Api.plots, 'nearby', async () => ({ data: [{ id: 'near', distanceMetres: 120 }] }));
    await reportLocation(37.776, -122.424, 10);
    assertLocation(37.776, -122.424, 10);
    await waitFor(() => assert.match(view.container.textContent, /120 m away/));
    assert.equal(jumpTo.mock.calls.length, 0);
    assert.equal(nearby.mock.calls[0].arguments[0].longitude, -122.424);
    await interact(() => watchPosition.mock.calls.at(-1).arguments[1]({ code: 2 }));
    assert.equal(locationLayers().length, 0, 'remove the dot when location updates fail');
    assert.match(view.container.textContent, /Could not use your location/);
    assert.doesNotMatch(view.container.textContent, /Clear location/);
    await waitFor(() => assert.match(view.container.textContent, /No gardens recorded/));
    assert.equal(nearby.mock.calls.length, 1);
    assert.ok(view.button('Set where you are by tapping the map'));
  });
});
