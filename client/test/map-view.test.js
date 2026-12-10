import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMapView } from '../src/map-view.js';

test('restorable map views have geographic coordinates and a finite zoom', () => {
  assert.equal(isMapView({ center: [37.78, -122.43], zoom: 11 }), true);
  assert.equal(isMapView({ center: [37.78, -200], zoom: 16 }), false);
  assert.equal(isMapView({ center: [37.78, -122.43], zoom: 99 }), false);
  assert.equal(isMapView(undefined), false);
});
