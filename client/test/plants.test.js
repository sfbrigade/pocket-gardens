import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plantDisplayTitle } from '../src/plants.js';

test('plant names fall back through trimmed common and scientific names', () => {
  assert.equal(plantDisplayTitle({ plantName: ' ', commonName: ' Sage ', latinName: 'Salvia' }), 'Sage');
  assert.equal(plantDisplayTitle({ commonName: null, latinName: ' Salvia ' }), 'Salvia');
  assert.equal(plantDisplayTitle({}, 'Plant name not recorded'), 'Plant name not recorded');
});
