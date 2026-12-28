import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageParams, parsePageParam, totalPages } from '../src/pagination.js';

test('page parsing accepts the maximum and resets invalid or out-of-range pages', () => {
  assert.equal(parsePageParam(new URLSearchParams('page=4')), 4);
  assert.equal(parsePageParam(new URLSearchParams('page=3'), 3), 3);
  for (const search of ['', 'page=0', 'page=-1', 'page=1.5', 'page=abc', 'page=4']) {
    assert.equal(parsePageParam(new URLSearchParams(search), 3), 1, search);
  }
});

test('one-based pages use zero-based offsets and respect page size overrides', () => {
  assert.deepEqual(pageParams(1), { offset: 0, pageSize: 25 });
  assert.deepEqual(pageParams(3), { offset: 50, pageSize: 25 });
  assert.deepEqual(pageParams(3, 10), { offset: 20, pageSize: 10 });
});

test('total pages include a partial last page and handle empty results', () => {
  assert.equal(totalPages({ 'x-total-count': '0' }), 0);
  assert.equal(totalPages({ 'x-total-count': '50' }), 2);
  assert.equal(totalPages({ 'x-total-count': '51' }), 3);
  assert.equal(totalPages({ 'x-total-count': '51' }, 10), 6);
});
