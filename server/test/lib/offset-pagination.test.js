import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offsetPagination, paginate } from '#lib/offset-pagination.js';

test('a next offset needs only the page query when totals are omitted', async (t) => {
  const model = { findMany: async () => [1, 2, 3], count: t.mock.fn() };
  const headers = new Map();
  const reply = { header: (key, value) => headers.set(key, value) };
  const records = await paginate(model, { pagination: { offset: 2, pageSize: 2 } }, reply);

  assert.deepEqual(records, [1, 2]);
  assert.equal(headers.get('X-Next-Offset'), '4');
  assert.equal(model.count.mock.callCount(), 0);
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
