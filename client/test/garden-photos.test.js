import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildGardenPhotos, gardenPhotoBadgeLabel, gardenPhotoCaption } from '../src/Plots/garden-photos.js';
import { formatVisitDate } from '../src/visit-date.js';

test('gallery preserves attachment identity and order even if two visits share a URL', () => {
  const plot = { Photos: ['/cover', '', '/second', '/cover'] };
  const visits = [
    { date: '2026-09-02', credit: 'Lee', photos: [{ id: 'a', url: '/same' }, { id: 'b', url: '/other' }] },
    { date: null, credit: 'Anonymous', photos: [{ id: 'c', url: '/same' }, { id: 'd', url: null }] },
  ];
  const photos = buildGardenPhotos(plot, visits);
  assert.deepEqual(photos.map(item => item.key), ['ref:/cover', 'ref:/second', 'visit:a', 'visit:b', 'visit:c']);
  assert.equal(gardenPhotoCaption(photos[1]), 'Garden reference photo 2');
  assert.equal(gardenPhotoCaption(photos[2]), `${formatVisitDate(visits[0].date)} · Lee`);
  assert.equal(gardenPhotoCaption(photos[4]), 'Date not recorded · Anonymous');
  assert.equal(buildGardenPhotos({}, visits)[0].key, 'visit:a');
  assert.deepEqual(buildGardenPhotos({}), []);
});

test('badge includes every nonzero count', () => {
  assert.equal(gardenPhotoBadgeLabel(0), '');
  assert.equal(gardenPhotoBadgeLabel(1), 'View photo (1)');
  assert.equal(gardenPhotoBadgeLabel(2), 'View photos (2)');
});
