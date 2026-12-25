import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatRelativeDate, formatVisitDate, todayInPacific } from '../src/visit-date.js';

test('History uses the supplied calendar date across daylight saving changes', () => {
  assert.equal(formatVisitDate('2026-10-13'), 'Oct 13, 2026');
  assert.equal(formatRelativeDate('2026-10-13', '2026-10-16'), '3 days ago');
  assert.equal(formatRelativeDate('2026-03-08', '2026-03-09'), 'Yesterday');
  assert.equal(formatRelativeDate('2026-11-01', '2026-11-02'), 'Yesterday');
  assert.equal(formatRelativeDate('2024-02-28', '2024-03-01'), '2 days ago');
});

test('relative labels change units at the History thresholds', () => {
  for (const [days, label] of [
    [0, 'Today'], [1, 'Yesterday'], [2, '2 days ago'], [13, '13 days ago'],
    [14, '2 weeks ago'], [59, '8 weeks ago'], [60, '2 months ago'],
    [364, '11 months ago'], [365, '1 year ago'], [730, '2 years ago'],
  ]) {
    const date = new Date(Date.UTC(2026, 9, 16 - days)).toISOString().slice(0, 10);
    assert.equal(formatRelativeDate(date, '2026-10-16'), label, date);
  }
});

test('leap days do not advance the year label before the anniversary', () => {
  assert.equal(formatRelativeDate('2023-03-01', '2024-02-29'), '11 months ago');
  assert.equal(formatRelativeDate('2023-03-01', '2024-03-01'), '1 year ago');
  assert.equal(formatRelativeDate('2023-03-01', '2025-02-28'), '1 year ago');
  assert.equal(formatRelativeDate('2023-03-01', '2025-03-01'), '2 years ago');
});

test('missing, malformed and future dates never produce misleading relative labels', () => {
  for (const invalid of [null, undefined, '', '2026-02-31', '2026-13-01', '2026-1-1']) {
    assert.equal(formatVisitDate(invalid), 'Date not recorded');
    assert.equal(formatRelativeDate(invalid, '2026-10-16'), null);
    assert.equal(formatRelativeDate('2026-10-16', invalid), null);
  }
  assert.equal(formatRelativeDate('2026-10-17', '2026-10-16'), null);
});

test('Pacific calendar fallback respects daylight saving and the new year', () => {
  assert.equal(todayInPacific(new Date('2026-01-01T07:59:00Z')), '2025-12-31');
  assert.equal(todayInPacific(new Date('2026-07-01T07:00:00Z')), '2026-07-01');
});
