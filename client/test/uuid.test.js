import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isUuid } from '../src/uuid.js';

test('isUuid validates RFC 9562 UUIDs and rejects invalid values', () => {
  for (const valid of [
    crypto.randomUUID(),
    '11111111-1111-4111-8111-111111111111',
    'A2222222-2222-4222-B222-222222222222',
    '0195f1b2-3c4d-7e8f-9a0b-1c2d3e4f5a6b',
    '00000000-0000-0000-0000-000000000000',
    'ffffffff-ffff-ffff-ffff-ffffffffffff',
  ]) {
    assert.equal(isUuid(valid), true, `expected ${valid} to be valid`);
  }

  for (const invalid of [
    null,
    undefined,
    123,
    '',
    'not-a-uuid',
    'PG-0001',
    'pg_11111111-1111-4111-8111-111111111111',
    ' 11111111-1111-4111-8111-111111111111',
    '11111111-1111-0111-8111-111111111111',
    '11111111-1111-9111-8111-111111111111',
    '11111111-1111-4111-0111-111111111111',
    '11111111-1111-4111-c111-111111111111',
    '11111111-1111-4111-8111-11111111111g',
    '11111111-1111-4111-8111-11111111111',
  ]) {
    assert.equal(isUuid(invalid), false, `expected ${String(invalid)} to be invalid`);
  }
});
