import { test } from 'node:test';
import * as assert from 'node:assert';

import { photoVariant } from '#lib/photo-variants.js';
import s3 from '#lib/s3.js';
import { syncPhotos } from '#lib/photos.js';

function mockDelegate (existing = []) {
  const rows = existing.map((row) => ({ ...row }));
  const ops = { created: [], updated: [], deleted: [] };
  let nextId = 1;
  return {
    ops,
    rows,
    async findMany () {
      return rows.map((row) => ({ ...row }));
    },
    async create ({ data }) {
      const row = { id: `new-${nextId++}`, file: null, ...data };
      rows.push(row);
      ops.created.push({ ...row });
      return row;
    },
    async update ({ where, data }) {
      const row = rows.find((r) => r.id === where.id);
      Object.assign(row, data);
      ops.updated.push({ id: where.id, ...data });
      return row;
    },
    async delete ({ where }) {
      const index = rows.findIndex((r) => r.id === where.id);
      const [removed] = rows.splice(index, 1);
      ops.deleted.push(where.id);
      return removed;
    },
  };
}

const plotGallery = {
  table: 'plot_photos',
  field: 'Photos',
  parentFk: 'plotId',
  parentId: 'plot-1',
};

test('syncPhotos inserts filenames directly, copies new assets, then deletes removed assets', async () => {
  const delegate = mockDelegate([
    { id: 'keep', file: 'keep.jpg', position: 0 },
    { id: 'gone', file: 'gone.jpg', position: 1 },
    { id: 'empty', file: null, position: 2 },
  ]);
  const calls = [];
  await syncPhotos({
    ...plotGallery,
    delegate,
    filenames: ['keep.jpg', 'fresh.jpg', 'second.jpg'],
    syncAsset: async (options) => { calls.push(options); },
  });
  assert.deepStrictEqual(delegate.ops, {
    created: [
      { id: 'new-1', file: 'fresh.jpg', plotId: 'plot-1', position: 1 },
      { id: 'new-2', file: 'second.jpg', plotId: 'plot-1', position: 2 },
    ],
    updated: [],
    deleted: ['gone', 'empty'],
  });
  assert.deepStrictEqual(calls, [
    { table: 'plot_photos', id: 'new-1', attribute: 'file', previousFile: null, newFile: 'fresh.jpg', field: 'Photos' },
    { table: 'plot_photos', id: 'new-2', attribute: 'file', previousFile: null, newFile: 'second.jpg', field: 'Photos' },
    { table: 'plot_photos', id: 'gone', attribute: 'file', previousFile: 'gone.jpg', newFile: null, field: 'Photos' },
  ]);
});

test('syncPhotos reorders retained IDs and leaves old objects alone when a copy fails', async () => {
  const delegate = mockDelegate([
    { id: 'gone', file: 'gone.jpg', position: 0 },
    { id: 'keep', file: 'keep.jpg', position: 1 },
  ]);
  const calls = [];
  await assert.rejects(syncPhotos({
    ...plotGallery,
    delegate,
    photos: [{ id: 'keep' }, { id: undefined, upload: 'fresh.jpg' }],
    syncAsset: async ({ newFile }) => {
      calls.push(newFile);
      throw new Error('copy failed');
    },
  }), /copy failed/);
  assert.deepStrictEqual(delegate.ops.updated, [{ id: 'keep', position: 0 }]);
  assert.deepStrictEqual(calls, ['fresh.jpg']);
});

test('syncPhotos rejects unknown and duplicate retained IDs before any mutations', async () => {
  for (const retained of ['missing', 'keep']) {
    const delegate = mockDelegate([{ id: 'keep', file: 'keep.jpg', position: 2 }]);
    const calls = [];
    await assert.rejects(syncPhotos({
      ...plotGallery,
      delegate,
      photos: [{ id: 'keep' }, { upload: 'fresh.jpg' }, { id: retained }],
      syncAsset: async (options) => { calls.push(options); },
    }), { name: 'ValidationError', path: 'Photos', message: `Photo ${retained} not found` });
    assert.deepStrictEqual(delegate.ops, { created: [], updated: [], deleted: [] });
    assert.deepStrictEqual(calls, []);
  }
});

test('unsupported widths and animated GIFs keep their original, as do resize failures', async (t) => {
  const log = { warn: t.mock.fn() };
  const missing = t.mock.method(s3, 'objectExists', async () => false);
  t.mock.method(s3, 'getObjectBuffer', async () => Buffer.from('broken image'));
  const jpg = 'plot_photos/1/file/a.jpg';
  const gif = 'plot_photos/1/file/a.gif';
  const avatar = 'users/1/image/a.jpg';
  assert.strictEqual(await photoVariant(avatar, 160, log), avatar);
  assert.strictEqual(await photoVariant(gif, 160, log), gif);
  assert.strictEqual(await photoVariant(jpg, 999, log), jpg);
  assert.strictEqual(missing.mock.callCount(), 0);
  assert.strictEqual(await photoVariant(jpg, 640, log), jpg);
  assert.strictEqual(log.warn.mock.callCount(), 1);
});
