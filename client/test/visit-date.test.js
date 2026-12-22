import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatRecordedPlantingDate, formatRelativeDate, formatVisitDate, todayInPacific } from '../src/visit-date.js';

test('Pacific calendar fallback respects daylight saving and the new year', () => {
  assert.equal(todayInPacific(new Date('2026-01-01T07:59:00Z')), '2025-12-31');
  assert.equal(todayInPacific(new Date('2026-07-01T07:00:00Z')), '2026-07-01');
  assert.equal(formatRelativeDate('2026-03-08', '2026-03-09'), 'Yesterday');
});

test('elapsed time uses whole calendar days and skips invalid or future dates', () => {
  const today = '2026-12-21';
  for (const [days, expected] of [
    [-1, null], [0, 'Today'], [1, 'Yesterday'], [2, '2 days ago'], [13, '13 days ago'],
    [14, '2 weeks ago'], [59, '8 weeks ago'], [60, '2 months ago'], [364, '11 months ago'],
    [365, '1 year ago'], [729, '1 year ago'], [730, '2 years ago'],
  ]) {
    const date = new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);
    assert.equal(formatRelativeDate(date, today), expected);
  }
  for (const invalid of ['2026-02-30', 'invalid', undefined, null]) {
    assert.equal(formatRelativeDate(invalid, today), null);
    assert.equal(formatRelativeDate(today, invalid), null);
  }
  assert.equal(formatRecordedPlantingDate(today, today), formatVisitDate(today) + ' · Today');
  assert.equal(formatRecordedPlantingDate(today, '2026-12-20'), formatVisitDate(today));
});
