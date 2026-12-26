import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';

import { DisplayIdSchema, formatDisplayId, parseDisplayId } from '#lib/plot-display-id.js';

const search = { allowSearchFormat: true };

test('Display IDs round-trip at padding and Postgres integer boundaries', () => {
  const pattern = new RegExp(z.toJSONSchema(DisplayIdSchema).pattern);
  assert.doesNotMatch('PG-1', pattern);
  for (const [number, expected] of [
    [1, 'PG-0001'], [42, 'PG-0042'], [999, 'PG-0999'], [1000, 'PG-1000'],
    [9999, 'PG-9999'], [10000, 'PG-10000'], [2147483647, 'PG-2147483647'],
  ]) {
    assert.equal(formatDisplayId(number), expected);
    const alias = expected.toLowerCase();
    assert.match(alias, pattern);
    assert.equal(DisplayIdSchema.parse(alias), alias);
    assert.equal(parseDisplayId(alias), number);
    assert.equal(parseDisplayId(expected, search), number);
  }
  for (const invalid of [0, -1, 1.5, NaN, 2147483648, null, undefined, '1']) {
    assert.throws(() => formatDisplayId(invalid), z.ZodError, String(invalid));
  }
});

test('only Explore accepts shortened prefixed numbers', () => {
  for (const [alias, number] of [['PG-1', 1], ['pg-42', 42], ['PG-001', 1], ['Pg-999', 999]]) {
    assert.equal(parseDisplayId(alias), null, alias);
    assert.equal(DisplayIdSchema.safeParse(alias).success, false, alias);
    assert.equal(parseDisplayId(alias, search), number, alias);
  }
});

test('lookup and search ignore malformed, out-of-range and non-Display IDs', () => {
  for (const invalid of [
    '', '1', '0001', 'PG-0', 'PG-0000', 'PG-00001', 'PG-010000', 'PG-2147483648', 'PG-9999999999',
    'PG0001', 'PG 0001', ' PG-0001', 'PG-0001 ', 'pg_11111111-1111-4111-8111-111111111111', 'recPlotAlpha',
    null, undefined, 1234,
  ]) {
    assert.equal(parseDisplayId(invalid), null, String(invalid));
    assert.equal(parseDisplayId(invalid, search), null, String(invalid));
    assert.equal(DisplayIdSchema.safeParse(invalid).success, false, String(invalid));
  }
});
