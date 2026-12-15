import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { offsetPagination, offsetPaginationFields } from '#lib/offset-pagination.js';

test('pagination keeps runtime defaults separate from explicit query defaults', () => {
  const standard = z.strictObject(offsetPaginationFields()).parse({});
  assert.deepEqual(standard, {});
  assert.equal(offsetPagination(standard).skip, 0);
  assert.equal(offsetPagination(standard).take, 26);

  const carers = z.strictObject(offsetPaginationFields({ defaultPageSize: 10 })).parse({});
  assert.deepEqual(carers, { offset: 0, pageSize: 10 });
  assert.equal(offsetPagination(carers).take, 11);
});

test('pagination trims the extra row and only advertises reachable next offsets', () => {
  const limits = { maxOffset: 2147483647 };
  const headers = new Map();
  const reply = { header: (key, value) => headers.set(key, value) };
  const last = offsetPagination({ offset: limits.maxOffset - 2, pageSize: 2 }, limits);
  assert.deepEqual(last.slice([1, 2], reply), [1, 2]);
  assert.equal(headers.size, 0);
  assert.deepEqual(last.slice([1, 2, 3], reply), [1, 2]);
  assert.equal(headers.get('X-Next-Offset'), String(limits.maxOffset));

  headers.clear();
  const overflow = offsetPagination({ offset: limits.maxOffset, pageSize: 2 }, limits);
  assert.deepEqual(overflow.slice([1, 2, 3], reply), [1, 2]);
  assert.equal(headers.size, 0);

  headers.clear();
  const unsafeOverflow = offsetPagination({ offset: Number.MAX_SAFE_INTEGER, pageSize: 2 });
  assert.deepEqual(unsafeOverflow.slice([1, 2, 3], reply), [1, 2]);
  assert.equal(headers.size, 0);
});
