import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interact, setupPlotTests, waitFor } from './helpers/plot-harness.js';

test('current location on the map', async (t) => {
  const { dom, Api, mount, readDraft } = await setupPlotTests(t);
  // Enable Leaflet's SVG renderer in jsdom, which has no SVG feature detection.
  dom.window.SVGSVGElement.prototype.createSVGRect = () => ({});
  const { Browser, Map, Marker, Circle, CircleMarker, latLng, latLngBounds, point } = await import('leaflet');
  const initialize = Map.prototype.initialize;
  const getBounds = Map.prototype.getBounds;
  let map;
  t.mock.method(Map.prototype, 'initialize', function (...args) {
    initialize.apply(this, args);
    map = this;
  });
  t.mock.method(Map.prototype, 'getBounds', () => latLngBounds([[37.76, -122.44], [37.80, -122.40]]));
  t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ features: [] }) }));

  let watchId = 0;
  const watchPosition = t.mock.fn(() => ++watchId);
  const clearWatch = t.mock.fn();
  Object.defineProperty(dom.window.navigator, 'geolocation', { configurable: true, value: { watchPosition, clearWatch } });
  const reportLocation = (latitude, longitude, accuracy) => interact(() => watchPosition.mock.calls.at(-1).arguments[0]({
    coords: { latitude, longitude, accuracy }, timestamp: Date.now(),
  }));
  const locationLayers = () => Object.values(map._layers).filter((layer) => layer instanceof CircleMarker);
  const dot = () => locationLayers().find((layer) => !(layer instanceof Circle));
  const halo = () => locationLayers().find((layer) => layer instanceof Circle);
  const assertLocation = (latitude, longitude, accuracy) => {
    assert.deepEqual([dot().getLatLng().lat, dot().getLatLng().lng], [latitude, longitude]);
    assert.deepEqual(halo().getLatLng(), dot().getLatLng());
    assert.equal(halo().getRadius(), accuracy, 'accuracy is a radius in metres');
  };

  await t.test('tracks the dot and accuracy without interrupting browsing, and cleans up watches', async (t) => {
    const count = watchPosition.mock.calls.length;
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => assert.ok(view.button('Use my location')));
    assert.equal(watchPosition.mock.calls.length, count, 'tracking starts only after the button is pressed');
    assert.equal(locationLayers().length, 0);
    const setView = t.mock.method(map, 'setView');
    await view.click('Use my location');
    const options = watchPosition.mock.calls.at(-1).arguments[2];
    assert.equal(options.watch, true);
    assert.equal(options.enableHighAccuracy, true);
    await reportLocation(37.775, -122.425, 25);
    assertLocation(37.775, -122.425, 25);
    await waitFor(() => assert.equal(setView.mock.calls.length, 1));
    assert.equal(dot().getRadius(), 8, 'the dot stays a fixed pixel size');
    assert.equal(dot().options.interactive, false);
    assert.equal(halo().options.interactive, false);
    assert.equal(dot().options.fillColor, '#4285f4');
    assert.equal(dot().options.color, '#fff');
    assert.equal(view.container.querySelectorAll('.leaflet-overlay-pane svg path').length, 2);
    const originalDot = dot();
    const originalHalo = halo();

    await reportLocation(37.776, -122.424, 10);
    assertLocation(37.776, -122.424, 10);
    assert.strictEqual(dot(), originalDot);
    assert.strictEqual(halo(), originalHalo);
    assert.equal(setView.mock.calls.length, 1, 'GPS updates must not recenter the map');

    const previousWatch = watchId;
    await view.click('Use my location');
    assert.ok(clearWatch.mock.calls.some(({ arguments: [id] }) => id === previousWatch));
    await reportLocation(37.777, -122.423, 12);
    await waitFor(() => assert.equal(setView.mock.calls.length, 2, 'pressing the button again recenters'));
    const activeWatch = watchId;
    await view.unmount();
    assert.ok(clearWatch.mock.calls.some(({ arguments: [id] }) => id === activeWatch), 'unmount stops tracking');
  });

  await t.test('waits for the location recenter before listing the map area', async (t) => {
    const any3d = Browser.any3d;
    Browser.any3d = true;
    t.after(() => { Browser.any3d = any3d; });
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    const view = await mount(t, { initialEntry: '/', showHome: true, canCreatePlot: false });
    const areaButton = await waitFor(() => view.button('List this map area'));
    t.mock.method(map, 'getBounds', getBounds);
    await interact(() => map.setView([37.775, -122.389], 15, { animate: false }));
    await view.click('Use my location');
    assert.equal(areaButton.disabled, true);
    await interact(() => map.zoomIn());
    await waitFor(() => assert.ok(view.container.querySelector('.leaflet-zoom-anim')));
    await reportLocation(37.775, -122.498, 25);
    assert.equal(areaButton.disabled, true);
    await waitFor(() => assert.equal(areaButton.disabled, false));
    assert.equal(map.getZoom(), 17);
    assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001);
    await view.click('List this map area');
    const [, , east, west] = new URLSearchParams(view.location.search).get('area').split(',').map(Number);
    assert.ok(west <= -122.498 && east >= -122.498);
  });

  await t.test('preserves an explicit location recenter when pending search results arrive', async (t) => {
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    const results = Promise.withResolvers();
    const garden = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    t.mock.method(Api.plots, 'index', () => results.promise);
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    await reportLocation(37.775, -122.498, 25);
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001));
    await interact(() => results.resolve({ data: [garden], headers: {} }));
    await waitFor(() => assert.ok(view.container.querySelector('[data-explore-result="east"]')));
    await waitFor(() => assert.equal(map.getMinZoom(), 10));
    assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001);
  });

  await t.test('keeps a newer pan after locating and fits the next search', async (t) => {
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    const first = Promise.withResolvers();
    const east = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    const next = { id: 'next', Latitude: 37.79, Longitude: -122.41 };
    t.mock.method(Api.plots, 'index', ({ search }) => search === 'Garden'
      ? first.promise
      : Promise.resolve({ data: [next], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true });
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    await reportLocation(37.775, -122.498, 25);
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001));
    await interact(() => map.panTo([37.775, -122.47], { animate: false }));

    await interact(() => first.resolve({ data: [east], headers: {} }));
    await waitFor(() => assert.equal(map.getMinZoom(), 10));
    assert.ok(Math.abs(map.getCenter().lng + 122.47) < 0.001, 'the response should leave the map where the user panned');

    await view.change('Search gardens', 'Next');
    await view.submit();
    await waitFor(() => assert.ok(view.container.querySelector('[data-explore-result="next"]')));
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng - next.Longitude) < 0.001));
  });

  await t.test('resumes location and viewport updates after a picker pinch ends at an exact zoom', async (t) => {
    dom.window.sessionStorage.clear();
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    let visible = latLngBounds([[37.76, -122.44], [37.8, -122.4]]);
    t.mock.method(Map.prototype, 'getBounds', () => visible);
    const index = t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t);
    await view.click('Choose or adjust the map location');
    await waitFor(() => assert.equal(index.mock.calls.length, 1));
    const touches = (left, right) => ({ touches: [{ clientX: left, clientY: 300 }, { clientX: right, clientY: 300 }], preventDefault () {} });
    await interact(() => map.touchZoom._onTouchStart(touches(300, 500)));
    await interact(() => map.touchZoom._onTouchMove(touches(200, 600)));
    await waitFor(() => assert.equal(map.getZoom(), 14));
    visible = latLngBounds([[37.77, -122.49], [37.81, -122.46]]);
    await interact(() => map.touchZoom._onTouchEnd());
    await waitFor(() => assert.equal(index.mock.calls.length, 2));

    await view.click('Use my location');
    await reportLocation(37.775, -122.425, 25);
    await waitFor(() => assert.deepEqual(readDraft()?.position, { latitude: 37.775, longitude: -122.425, accuracy: 25 }));
  });

  await t.test('ignores a late recenter after opening a garden and still allows a fresh request', async (t) => {
    const matchMedia = dom.window.matchMedia;
    t.mock.method(dom.window, 'matchMedia', (media) => ({ ...matchMedia(media), matches: media === '(min-width: 60em)' }));
    t.mock.method(Map.prototype, 'getSize', () => point(800, 600));
    const garden = { id: 'east', Latitude: 37.775, Longitude: -122.389 };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden], headers: {} }));
    const view = await mount(t, { initialEntry: '/?q=Garden', showHome: true, queryData: [[['plot', garden.id], garden]] });
    await waitFor(() => assert.equal(map?.getZoom(), 17));
    await view.click('Use my location');
    const marker = Object.values(map._layers).find((layer) => layer instanceof Marker);
    await interact(() => marker.openPopup());
    await view.click('View garden details');

    await reportLocation(37.775, -122.498, 25);
    await waitFor(() => assert.equal(view.button('Use my location').disabled, false));
    assertLocation(37.775, -122.498, 25);
    assert.ok(Math.abs(map.getCenter().lng - garden.Longitude) < 0.001, 'an old request must not move the selected garden offscreen');

    await view.click('Use my location');
    await reportLocation(37.775, -122.498, 25);
    await waitFor(() => assert.ok(Math.abs(map.getCenter().lng + 122.498) < 0.001));
  });

  await t.test('keeps a pin placed while the first location fix is pending', async (t) => {
    dom.window.sessionStorage.clear();
    const view = await mount(t);
    await view.click('Choose or adjust the map location');
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    const manual = { latitude: 37.78, longitude: -122.42 };
    await interact(() => map.fire('click', { latlng: latLng(manual.latitude, manual.longitude) }));
    await waitFor(() => assert.deepEqual(readDraft()?.position, manual));

    await reportLocation(37.776, -122.424, 10);
    await waitFor(() => assert.equal(view.button('Use my location').disabled, false));
    assertLocation(37.776, -122.424, 10);
    assert.deepEqual(readDraft().position, manual);
  });

  await t.test('ongoing GPS updates preserve a manually adjusted garden pin', async (t) => {
    dom.window.sessionStorage.clear();
    const view = await mount(t);
    await view.click('Choose or adjust the map location');
    await waitFor(() => assert.ok(view.button('Use my location')));
    await view.click('Use my location');
    await reportLocation(37.775, -122.425, 25);
    await waitFor(() => assert.deepEqual(readDraft()?.position, { latitude: 37.775, longitude: -122.425, accuracy: 25 }));
    const gardenPin = () => Object.values(map._layers).find((layer) => layer instanceof Marker);
    await interact(() => {
      gardenPin().setLatLng([37.78, -122.42]);
      gardenPin().fire('dragend');
    });
    await waitFor(() => assert.deepEqual(readDraft()?.position, { latitude: 37.78, longitude: -122.42 }));
    const setView = t.mock.method(map, 'setView');
    await reportLocation(37.776, -122.424, 10);
    assertLocation(37.776, -122.424, 10);
    assert.deepEqual(readDraft().position, { latitude: 37.78, longitude: -122.42 });
    assert.equal(gardenPin().getLatLng().lat, 37.78);
    assert.equal(setView.mock.calls.length, 0);
  });

  await t.test('handles permission errors and out-of-coverage locations, and allows retry', async (t) => {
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
    const setView = t.mock.method(map, 'setView');
    await reportLocation(34.05, -118.24, 20);
    assert.match(view.container.textContent, /Your location is outside this map/);
    assert.equal(locationLayers().length, 0, 'do not retain an outdated dot inside the map');
    assert.equal(setView.mock.calls.length, 0);

    await reportLocation(37.776, -122.424, 10);
    assertLocation(37.776, -122.424, 10);
    await interact(() => watchPosition.mock.calls.at(-1).arguments[1]({ code: 2 }));
    assert.equal(locationLayers().length, 0, 'remove the dot when location updates fail');
    assert.match(view.container.textContent, /Could not use your location/);
  });
});
