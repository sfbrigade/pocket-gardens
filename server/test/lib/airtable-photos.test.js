import { test } from 'node:test';
import * as assert from 'node:assert';

import {
  buildPlantSlotSyncPlan,
} from '#lib/airtable-import-joins.js';
import {
  uploadAirtableAttachments,
} from '#lib/airtable-photos.js';

test('buildPlantSlotSyncPlan preserves unresolved slots and drops cleared ones', () => {
  const plan = buildPlantSlotSyncPlan([
    { slot: 1, plantAirtableId: 'recPlant1', plantId: 'uuid-1' },
    { slot: 2, plantAirtableId: 'recMissing', plantId: null },
    { slot: 3, plantAirtableId: null, plantId: null },
    { slot: 4, plantAirtableId: 'recPlant4', plantId: 'uuid-4' },
  ]);
  assert.deepStrictEqual(plan.keptSlots, [1, 2, 4]);
  assert.deepStrictEqual(plan.upserts, [
    { slot: 1, plantId: 'uuid-1' },
    { slot: 4, plantId: 'uuid-4' },
  ]);
});

test('uploadAirtableAttachments stages files in _uploads and cleans up partial uploads on failure', async () => {
  const uploads = [];
  const deletedKeys = [];
  const s3Client = {
    async putObject (key, body, type) {
      uploads.push({ key, body, type });
      if (uploads.length === 2) {
        throw new Error('upload failed');
      }
    },
    async deleteObject (key) {
      deletedKeys.push(key);
    },
  };

  const fetchImpl = async (url) => ({
    ok: true,
    status: 200,
    statusText: 'OK',
    arrayBuffer: async () => Buffer.from(`body:${url}`),
  });

  const result = await uploadAirtableAttachments({
    attachments: [
      { url: 'https://example.test/a.jpg', filename: 'a.jpg', type: 'image/jpeg' },
      { url: 'https://example.test/b.jpg', filename: 'b.jpg', type: 'image/jpeg' },
      { url: 'https://example.test/c.jpg', filename: 'c.jpg', type: 'image/jpeg' },
    ],
    dryRun: false,
    fetchImpl,
    s3Client,
  });

  assert.deepStrictEqual(result.filenames, []);
  assert.strictEqual(result.uploaded, 0);
  assert.strictEqual(result.errors.length, 1);
  // Mock pushes before throwing on the 2nd put; the 3rd still runs and succeeds.
  assert.deepStrictEqual(uploads.map(({ body, type }) => ({ body, type })), ['a', 'b', 'c'].map((name) => ({
    body: Buffer.from(`body:https://example.test/${name}.jpg`),
    type: 'image/jpeg',
  })));
  const putKeys = uploads.map(({ key }) => key);
  assert.ok(putKeys.every((key) => key.startsWith('_uploads/')));
  // Only keys that completed putObject are cleaned up (1st and 3rd).
  assert.deepStrictEqual(deletedKeys, [putKeys[0], putKeys[2]]);
});
