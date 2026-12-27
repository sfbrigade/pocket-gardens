import assert from 'node:assert/strict';
import { test } from 'node:test';

import { photoVariantUrl } from '../src/photo-url.js';

test('photoVariantUrl only appends width parameters to /api/assets/ paths', () => {
  assert.equal(photoVariantUrl('/api/assets/plot_photos/1/file/a.jpg', 160), '/api/assets/plot_photos/1/file/a.jpg?w=160');
  assert.equal(photoVariantUrl('/api/assets/plot_photos/1/file/a.jpg?foo=1', 640), '/api/assets/plot_photos/1/file/a.jpg?foo=1&w=640');
  assert.equal(photoVariantUrl('/cover.jpg', 160), '/cover.jpg');
  assert.equal(photoVariantUrl('blob:http://localhost/abc', 160), 'blob:http://localhost/abc');
  assert.equal(photoVariantUrl(null, 160), null);
});
