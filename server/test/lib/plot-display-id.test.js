import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DisplayIdSchema,
  formatDisplayId,
  MAX_DISPLAY_NUMBER,
  parseDisplayId,
  parseDisplayIdSearch,
} from '#lib/plot-display-id.js';

test('formatDisplayId pads to a minimum of 4 digits and expands naturally beyond 9999', () => {
  assert.equal(formatDisplayId(1), 'PG-0001');
  assert.equal(formatDisplayId(42), 'PG-0042');
  assert.equal(formatDisplayId(999), 'PG-0999');
  assert.equal(formatDisplayId(1000), 'PG-1000');
  assert.equal(formatDisplayId(9999), 'PG-9999');
  assert.equal(formatDisplayId(10000), 'PG-10000');
  assert.equal(formatDisplayId(MAX_DISPLAY_NUMBER), 'PG-2147483647');

  for (const invalid of [0, -1, 1.5, NaN, MAX_DISPLAY_NUMBER + 1, null, undefined, '1']) {
    assert.throws(() => formatDisplayId(invalid), RangeError, String(invalid));
  }
});

test('parseDisplayId accepts canonical Display IDs case-insensitively and rejects invalid variants', () => {
  assert.equal(parseDisplayId('PG-0001'), 1);
  assert.equal(parseDisplayId('pg-0042'), 42);
  assert.equal(parseDisplayId('Pg-0999'), 999);
  assert.equal(parseDisplayId('PG-1000'), 1000);
  assert.equal(parseDisplayId('PG-9999'), 9999);
  assert.equal(parseDisplayId('PG-10000'), 10000);
  assert.equal(parseDisplayId('pg-2147483647'), MAX_DISPLAY_NUMBER);

  for (const invalid of [
    '',
    'PG-0',
    'PG-00',
    'PG-000',
    'PG-0000',
    'PG-1',
    'PG-42',
    'PG-001',
    'PG-00001',
    'PG-010000',
    'PG-2147483648',
    'PG-9999999999',
    'PG0001',
    'PG 0001',
    '0001',
    ' PG-0001',
    'PG-0001 ',
    'pg_11111111-1111-4111-8111-111111111111',
    'recPlotAlpha',
    null,
    undefined,
    1234,
  ]) {
    assert.equal(parseDisplayId(invalid), null, String(invalid));
  }
});

test('parseDisplayIdSearch accepts canonical and shorter prefixed forms while ignoring bare numbers and overflow', () => {
  assert.equal(parseDisplayIdSearch('PG-0001'), 1);
  assert.equal(parseDisplayIdSearch('pg-0042'), 42);
  assert.equal(parseDisplayIdSearch('PG-1'), 1);
  assert.equal(parseDisplayIdSearch('pg-42'), 42);
  assert.equal(parseDisplayIdSearch('PG-001'), 1);
  assert.equal(parseDisplayIdSearch('PG-042'), 42);
  assert.equal(parseDisplayIdSearch('PG-999'), 999);
  assert.equal(parseDisplayIdSearch('PG-10000'), 10000);
  assert.equal(parseDisplayIdSearch('PG-2147483647'), MAX_DISPLAY_NUMBER);

  for (const invalid of [
    '',
    '1',
    '0001',
    'PG-0',
    'PG-00',
    'PG-000',
    'PG-0000',
    'PG-00001',
    'PG-010000',
    'PG-2147483648',
    'PG-9999999999',
    'PG0001',
    'PG 0001',
    'pg_11111111-1111-4111-8111-111111111111',
    'recPlotAlpha',
  ]) {
    assert.equal(parseDisplayIdSearch(invalid), null, String(invalid));
  }
});

test('DisplayIdSchema validates strictly using parseDisplayId', () => {
  assert.equal(DisplayIdSchema.safeParse('PG-0001').success, true);
  assert.equal(DisplayIdSchema.safeParse('pg-10000').success, true);
  assert.equal(DisplayIdSchema.safeParse('PG-0000').success, false);
  assert.equal(DisplayIdSchema.safeParse('PG-001').success, false);
  assert.equal(DisplayIdSchema.safeParse('PG-00001').success, false);
  assert.equal(DisplayIdSchema.safeParse('PG-2147483648').success, false);
});
