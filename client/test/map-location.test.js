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
  const getCurrentPosition = t.mock.fn();
  const watchPosition = t.mock.fn(() => ++watchId);
  const clearWatch = t.mock.fn();
  Object.defineProperty(dom.window.navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition, watchPosition, clearWatch },
  });
  const reportExploreLocation = (latitude, longitude, accuracy) => interact(() => getCurrentPosition.mock.calls.at(-1).arguments[0]({
    coords: { latitude, longitude, accuracy }, timestamp: Date.now(),
  }));
  const reportExploreError = (error) => interact(() => getCurrentPosition.mock.calls.at(-1).arguments[1](error));
  const reportPickerLocation = (latitude, longitude, accuracy) => interact(() => watchPosition.mock.calls.at(-1).arguments[0]({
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

  await t.test('a list fix ranks page one, retains sorting through navigation and clears it on request', async (t) => {
    const garden = { id: 'garden', Latitude: 37.775, Longitude: -122.42, stage: 'active' };
    const nearby = t.mock.method(Api.plots, 'nearby', async () => ({ data: [{ ...garden, distanceMetres: 121 }] }));
    t.mock.method(Api.plots, 'get', async () => ({ data: garden }));
    const view = await mount(t, { initialEntry: '/?q=mural&view=list&page=2', showHome: true });
    await view.click('Use my location');
    await reportExploreError({ code: 3 });
    assert.equal(getCurrentPosition.mock.calls.at(-1).arguments[2].enableHighAccuracy, false);
    await reportExploreLocation(37.775111, -122.422277, 20);
    await waitFor(() => assert.match(view.container.textContent, /120 m away/));
    assert.equal(view.location.search, '?q=mural&view=list');
    assert.deepEqual(nearby.mock.calls[0].arguments[0], { latitude: 37.7751, longitude: -122.4223, search: 'mural', pageSize: 25, offset: 0 });
    await interact(() => view.container.querySelector('a[data-explore-result]').click());
    await waitFor(() => view.button('Add an update'));
    await view.click('Add an update');
    await waitFor(() => assert.equal(view.path, '/plots/garden/updates/new'));
    await view.navigate(-2);
    await waitFor(() => assert.match(view.container.textContent, /120 m away/));
    await view.click('Clear location');
    await waitFor(() => assert.match(view.container.textContent, /No gardens match/));
    assert.doesNotMatch(view.container.textContent, /Nearest first|120 m away/);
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
    await reportExploreLocation(37.775, -122.422, 20);
    await waitFor(() => assert.match(view.container.textContent, /120 m away/));
    assert.equal(scroll.scrollTop, 0);
    scroll.scrollTop = 250;
    await interact(() => scroll.dispatchEvent(new dom.window.Event('scroll')));
    await view.click('Clear location');
    await waitFor(() => assert.doesNotMatch(view.container.textContent, /Nearest first/));
    assert.equal(scroll.scrollTop, 0);
  });

  for (const viewName of ['list', 'map']) {
    await t.test(`manual fallback from ${viewName} uses map center and supersedes pending GPS`, async (t) => {
      const plot = { id: 'spot', Latitude: 37.775, Longitude: -122.42 };
      t.mock.method(Api.plots, 'index', async () => ({ data: [plot] }));
      const nearby = t.mock.method(Api.plots, 'nearby', async () => ({ data: [{ ...plot, distanceMetres: 0 }] }));
      const view = await mount(t, { initialEntry: '/?q=spot&view=' + viewName, showHome: true });
      await waitFor(() => view.button('Use my location'));
      await view.click('Use my location');
      if (viewName === 'list') {
        await reportExploreError({ code: 1 });
        await view.click('Choose location on map');
        await waitFor(() => view.button('Use map center'));
      } else {
        await reportExploreLocation(37.85, -122.42, 10);
      }

      await interact(() => map.jumpTo({ center: [-122.42, 37.85] }));
      await view.click('Use map center');
      assert.match(view.container.textContent, /Move the map into San Francisco/);
      assert.equal(nearby.mock.calls.length, 0);

      await interact(() => map.jumpTo({ center: [-122.42, 37.775] }));
      await view.click('Use map center');
      await waitFor(() => assert.equal(nearby.mock.calls.length, 1));
      assert.equal(view.path, '/');
      assert.equal(view.field('Map').checked, true);
      assert.equal(dot().getElement().dataset.hasAccuracy, 'false');
      assert.deepEqual(dot().getLngLat().toArray(), [-122.42, 37.775]);

      await view.click('Use my location');
      await reportExploreError({ code: 1 });
      await view.click('Use map center');
      await reportExploreLocation(37.776, -122.425, 10);
      assert.deepEqual(dot().getLngLat().toArray(), [-122.42, 37.775]);
      await interact(() => view.field('List').click());
      await waitFor(() => assert.match(view.container.textContent, /< 10 m away/));
    });
  }

  await t.test('locating on the map places a one-shot dot with accuracy scaling and recenters on demand', async (t) => {
    const count = getCurrentPosition.mock.calls.length;
    const watchCount = watchPosition.mock.calls.length;
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => assert.ok(view.button('Use my location')));
    assert.equal(getCurrentPosition.mock.calls.length, count, 'location runs only after the button is pressed');
    assert.equal(locationLayers().length, 0);
    const jumpTo = t.mock.method(map, 'jumpTo');
    await view.click('Use my location');
    assert.equal(watchPosition.mock.calls.length, watchCount, 'Explore uses one-shot geolocation instead of a continuous watch');
    const options = getCurrentPosition.mock.calls.at(-1).arguments[2];
    assert.equal(options.enableHighAccuracy, true);
    await reportExploreLocation(37.775, -122.425, 25);
    assertLocation(37.775, -122.425, 25);
    await waitFor(() => assert.equal(jumpTo.mock.calls.length, 1));
    const originalDot = dot();
    const originalDiameter = diameter();
    await interact(() => map.setZoom(15));
    assert.ok(Math.abs(diameter() - originalDiameter / 2) < 0.01);

    await view.click('Use my location');
    await reportExploreLocation(37.777, -122.423, 12);
    assertLocation(37.777, -122.423, 12);
    assert.strictEqual(dot(), originalDot);
    await waitFor(() => assert.equal(jumpTo.mock.calls.length, 2, 'pressing the button again recenters'));
  });

  await t.test('delayed GPS does not close an open garden or overwrite a newer search', async (t) => {
    const garden = { id: 'garden', Latitude: 37.775, Longitude: -122.42, stage: 'active' };
    t.mock.method(Api.plots, 'index', async () => ({ data: [garden] }));
    t.mock.method(Api.plots, 'get', async () => ({ data: garden }));
    const view = await mount(t, { initialEntry: '/?q=mural&view=list&page=2', showHome: true });
    await waitFor(() => assert.ok(view.container.querySelector('a[data-explore-result]')));
    await view.click('Use my location');
    await interact(() => view.container.querySelector('a[data-explore-result]').click());
    await waitFor(() => assert.equal(view.path, '/plots/garden'));
    await reportExploreLocation(37.775111, -122.422277, 20);
    assert.equal(view.path, '/plots/garden');
    await view.unmount();

    const second = await mount(t, { initialEntry: '/?q=mural&view=list&page=2', showHome: true });
    await second.click('Use my location');
    await second.change('Search gardens', 'poppy');
    await second.submit();
    await waitFor(() => assert.equal(second.location.search, '?q=poppy&view=list'));
    await reportExploreLocation(37.775111, -122.422277, 20);
    assert.equal(second.location.search, '?q=poppy&view=list');
    await second.unmount();

    const third = await mount(t, { initialEntry: '/?q=mural&view=list&page=2', showHome: true });
    await third.click('Use my location');
    await interact(() => third.container.querySelector('a[href="/plots/new"]').click());
    await waitFor(() => assert.equal(third.path, '/plots/new'));
    await reportExploreLocation(37.775111, -122.422277, 20);
    assert.equal(third.path, '/plots/new');
    await third.unmount();

    const fourth = await mount(t, { initialEntry: '/?q=mural&page=2', showHome: true });
    await waitFor(() => assert.ok(maps.pinForPlot('garden')));
    await fourth.click('Use my location');
    await interact(() => maps.pinForPlot('garden').click());
    await waitFor(() => fourth.button('Add an update'));
    await fourth.click('Add an update');
    await waitFor(() => assert.equal(fourth.path, '/plots/garden/updates/new'));
    await reportExploreLocation(37.775111, -122.422277, 20);
    assert.equal(fourth.path, '/plots/garden/updates/new');
  });

  await t.test('clearing location drops the saved GPS camera from session storage', async (t) => {
    dom.window.sessionStorage.clear();
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    await reportExploreLocation(37.775111, -122.422277, 20);
    await view.click('Clear location');
    assert.doesNotMatch(JSON.stringify(dom.window.sessionStorage), /-122\.422[23]/);
    await view.unmount();

    const reopened = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => reopened.button('Use my location'));
    assert.notEqual(map.getZoom(), 16);
    assert.equal(locationLayers().length, 0);
  });

  await t.test('switching accounts drops the previous location and ignores late fixes', async (t) => {
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => view.button('Use my location'));
    await view.click('Use my location');
    await reportExploreLocation(37.775, -122.425, 25);
    assertLocation(37.775, -122.425, 25);
    await view.click('Use my location');
    await view.switchAccount('another-user');
    await reportExploreLocation(37.776, -122.424, 10);
    assert.equal(locationLayers().length, 0);
    assert.doesNotMatch(view.container.textContent, /Clear location|Location found/);
    assert.notEqual(map.getZoom(), 16);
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
    await reportExploreLocation(37.775017, -122.498032, 25);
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
    await reportExploreLocation(37.775, -122.498, 25);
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
    await reportExploreLocation(37.775, -122.498, 25);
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
    await reportExploreLocation(37.775, -122.498, 25);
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
    await reportPickerLocation(37.775, -122.425, 25);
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

    await reportExploreLocation(37.775, -122.498, 25);
    await waitFor(() => assert.equal(view.button('Use my location').disabled, false));
    assertLocation(37.775, -122.498, 25);
    assert.ok(Math.abs(map.getCenter().lng - garden.Longitude) < 0.001, 'an old request must not move the selected garden offscreen');

    await view.click('Use my location');
    await reportExploreLocation(37.775, -122.498, 25);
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
    await reportPickerLocation(37.775, -122.425, 25);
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

    await reportPickerLocation(37.776, -122.424, 10);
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
      await reportPickerLocation(37.775, -122.425, accuracy);
      await waitFor(() => assert.equal(readDraft()?.position?.accuracy, accuracy));
      assert.equal(jump.mock.calls.length, 1);
      assert.ok(map.getCenter().distanceTo({ lat: 37.775, lng: -122.425 }) < 1);
      await interact(() => map.jumpTo({ center: [-122.44, 37.78] }));
      jump.mock.resetCalls();
    }
  });

  await t.test('ongoing GPS updates preserve a manually adjusted garden pin and clean up on unmount', async (t) => {
    dom.window.sessionStorage.clear();
    const view = await mount(t);
    await view.click('Choose or adjust the map location');
    await waitFor(() => assert.ok(view.button('Use my location')));
    await view.click('Use my location');
    const activeWatch = watchId;
    await reportPickerLocation(37.775, -122.425, 25);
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
    await reportPickerLocation(37.776, -122.424, 10);
    assertLocation(37.776, -122.424, 10);
    assert.deepEqual(readDraft().position, { latitude: 37.78, longitude: -122.42 });
    assert.equal(gardenPin().getLngLat().lat, 37.78);
    assert.equal(jumpTo.mock.calls.length, 0);
    await view.unmount();
    assert.ok(clearWatch.mock.calls.some(({ arguments: [id] }) => id === activeWatch), 'unmount stops picker tracking');
  });

  await t.test('a browser without geolocation offers map-center fallback from the list', async (t) => {
    const original = dom.window.navigator.geolocation;
    Object.defineProperty(dom.window.navigator, 'geolocation', { configurable: true, value: undefined });
    t.after(() => Object.defineProperty(dom.window.navigator, 'geolocation', { configurable: true, value: original }));
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true });
    await view.click('Use my location');
    assert.match(view.container.textContent, /Location access is unavailable/);
    assert.ok(view.button('Choose location on map'));
  });

  await t.test('handles permission errors and out-of-coverage locations, and allows retry', async (t) => {
    mockDesktop(t);
    const view = await mount(t, { initialEntry: '/', showHome: true });
    await waitFor(() => assert.ok(view.button('Use my location')));
    await view.click('Use my location');
    await reportExploreError({ code: 1 });
    assert.match(view.container.textContent, /Could not use your location/);
    assert.equal(locationLayers().length, 0);
    assert.ok(view.button('Use map center'));

    await view.click('Use my location');
    await reportExploreLocation(37.775, -122.425, 25);
    assertLocation(37.775, -122.425, 25);

    await view.click('Use my location');
    await reportExploreLocation(34.05, -118.24, 20);
    assert.match(view.container.textContent, /Your location is outside this map/);
    assert.equal(locationLayers().length, 0, 'do not retain an outdated dot inside the map');
    assert.ok(view.button('Use map center'));

    const nearby = t.mock.method(Api.plots, 'nearby', async () => ({ data: [{ id: 'near', distanceMetres: 120 }] }));
    await view.click('Use my location');
    await reportExploreLocation(37.776, -122.424, 10);
    assertLocation(37.776, -122.424, 10);
    await waitFor(() => assert.match(view.container.textContent, /120 m away/));
    assert.equal(nearby.mock.calls[0].arguments[0].longitude, -122.424);

    await view.click('Use my location');
    await reportExploreError({ code: 2 });
    assert.equal(locationLayers().length, 0, 'remove the dot when a retry fails');
    assert.match(view.container.textContent, /Could not use your location/);
    assert.doesNotMatch(view.container.textContent, /Clear location/);
    await waitFor(() => assert.match(view.container.textContent, /No gardens recorded/));
    assert.equal(nearby.mock.calls.length, 1);
    assert.ok(view.button('Use map center'));
  });
});
