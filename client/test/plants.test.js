import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatRecordedPlantingDate, plantDisplayTitle, todayInPacific } from '../src/plants.js';

test('plant names fall back through trimmed common and scientific names', () => {
  assert.equal(plantDisplayTitle({ plantName: ' ', commonName: ' Sage ', latinName: 'Salvia' }), 'Sage');
  assert.equal(plantDisplayTitle({ commonName: null, latinName: ' Salvia ' }), 'Salvia');
  assert.equal(plantDisplayTitle({}, 'Plant name not recorded'), 'Plant name not recorded');
});

test('Pacific calendar fallback respects daylight saving and the new year', () => {
  assert.equal(todayInPacific(new Date('2026-01-01T07:59:00Z')), '2025-12-31');
  assert.equal(todayInPacific(new Date('2026-07-01T07:00:00Z')), '2026-07-01');
});

test('planting dates use the supplied day and omit future elapsed times', () => {
  assert.equal(formatRecordedPlantingDate('2026-12-21', '2026-12-21'), 'Dec 21, 2026 · Today');
  assert.equal(formatRecordedPlantingDate('2026-12-21', '2026-12-20'), 'Dec 21, 2026');
  assert.equal(formatRecordedPlantingDate('2024-12-22', '2026-12-21'), 'Dec 22, 2024 · 1 year ago');
});
