import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LngLat } from 'maplibre-gl';
import { currentMapView, isMapView } from '../src/map-view.js';

test('restorable map views have geographic coordinates and a finite zoom', () => {
  assert.equal(isMapView({ center: [-122.43, 37.78], zoom: 11 }), true);
  assert.equal(isMapView({ center: [-200, 37.78], zoom: 16 }), false);
  assert.equal(isMapView({ center: [37.78, -122.43], zoom: 16 }), false);
  assert.equal(isMapView({ center: [-122.43, 37.78], zoom: 99 }), false);
  assert.equal(isMapView(undefined), false);
});

test('saved views keep MapLibre coordinate order and fractional zoom', () => {
  const map = { getCenter: () => new LngLat(-122.43, 37.78), getZoom: () => 12.5 };
  assert.deepEqual(currentMapView(map), { center: [-122.43, 37.78], zoom: 12.5 });
});
