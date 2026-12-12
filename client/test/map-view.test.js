import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraOptions, currentMapView, isMapView } from '../src/map-view.js';

test('restorable map views have geographic coordinates and a finite zoom', () => {
  assert.equal(isMapView({ center: [37.78, -122.43], zoom: 11 }), true);
  assert.equal(isMapView({ center: [37.78, -200], zoom: 16 }), false);
  assert.equal(isMapView({ center: [37.78, -122.43], zoom: 99 }), false);
  assert.equal(isMapView(undefined), false);
});

test('saved views preserve geographic scale and coordinate order across map renderers', () => {
  const saved = { center: [37.78, -122.43], zoom: 13.5 };
  assert.deepEqual(cameraOptions(saved), { center: [-122.43, 37.78], zoom: 12.5 });
  assert.deepEqual(currentMapView({ getCenter: () => ({ lat: 37.78, lng: -122.43 }), getZoom: () => 12.5 }), saved);
});
