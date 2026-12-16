import { test } from 'node:test';
import * as assert from 'node:assert';

import {
  parseAirtableDate,
  parseAirtablePersonName,
  parseMapCoordinates,
} from '#lib/airtable-schema.js';
import {
  buildViewportWhere,
  formatPlot,
  isUuid,
  plotFieldsFromBody,
} from '#models/plot.js';

test('parseMapCoordinates extracts lat/lng', () => {
  assert.deepStrictEqual(parseMapCoordinates('37.77872, -122.46517'), {
    latitude: 37.77872,
    longitude: -122.46517,
  });
  assert.deepStrictEqual(parseMapCoordinates('not a coord'), {
    latitude: null,
    longitude: null,
  });
});

test('parseAirtableDate handles ISO and US formats', () => {
  assert.strictEqual(parseAirtableDate('2025-03-21')?.toISOString().startsWith('2025-03-21'), true);
  assert.strictEqual(parseAirtableDate('3/07/2025')?.toISOString().startsWith('2025-03-07'), true);
  assert.strictEqual(parseAirtableDate(null), null);
});

test('parseAirtablePersonName normalizes legacy firstName, lastName, and name inputs', () => {
  assert.deepStrictEqual(
    parseAirtablePersonName({ firstName: ' Alice ', lastName: ' Smith ', name: 'Ignored Name' }),
    { firstName: 'Alice', lastName: 'Smith' }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ name: 'Community Volunteer' }),
    { firstName: 'Community', lastName: 'Volunteer' }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ name: 'Madonna' }),
    { firstName: 'Madonna', lastName: null }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ name: '  Mary   Jane   Watson  ' }),
    { firstName: 'Mary', lastName: 'Jane Watson' }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ firstName: 'Mary  Jane', name: 'mary jane Smith' }),
    { firstName: 'Mary Jane', lastName: 'Smith' }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ firstName: 'Alice', name: 'Alice' }),
    { firstName: 'Alice', lastName: null }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ firstName: 'Alice', name: 'Bob Jones' }),
    { firstName: 'Alice', lastName: null }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ firstName: 'A_B', name: 'A_B Test' }),
    { firstName: 'A_B', lastName: 'Test' }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ lastName: 'Smith', name: 'Alice   smith' }),
    { firstName: 'Alice', lastName: 'Smith' }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ lastName: 'Smith', name: 'Bob Jones' }),
    { firstName: null, lastName: 'Smith' }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName({ firstName: '  ', lastName: '', name: '   ' }),
    { firstName: null, lastName: null }
  );
  assert.deepStrictEqual(
    parseAirtablePersonName(),
    { firstName: null, lastName: null }
  );
});

test('formatPlot exposes the public garden ID, coords, and Photos from related rows', () => {
  const formatted = formatPlot({
    id: '11111111-1111-4111-8111-111111111111',
    airtableId: 'recPlotAlpha',
    createdAt: new Date('2023-01-01T12:00:00.000Z'),
    latitude: 37.78,
    longitude: -122.42,
    stage: 'active',
    bedType: 'Tree Well',
    name: 'Alpha',
    photos: [
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', file: 'a.jpg', position: 0 },
      { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', file: 'b.jpg', position: 1 },
    ],
  });
  assert.strictEqual(formatted.id, '11111111-1111-4111-8111-111111111111');
  assert.strictEqual(formatted.Latitude, 37.78);
  assert.strictEqual(formatted.Longitude, -122.42);
  assert.strictEqual(formatted.stage, 'active');
  assert.strictEqual(formatted['Bed Type'], 'Tree Well');
  assert.strictEqual(formatted.Photo, undefined);
  assert.deepStrictEqual(formatted.Photos, [
    '/api/assets/plot_photos/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/file/a.jpg',
    '/api/assets/plot_photos/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/file/b.jpg',
  ]);
});

test('plotFieldsFromBody derives coordinates from Map Coordinates', () => {
  const data = plotFieldsFromBody({
    stage: 'active',
    'Map Coordinates': '37.5, -122.5',
  });
  assert.strictEqual(data.stage, 'active');
  assert.strictEqual(data.latitude, 37.5);
  assert.strictEqual(data.longitude, -122.5);
});

test('plotFieldsFromBody ignores unparseable Map Coordinates for lat/lng', () => {
  const data = plotFieldsFromBody({
    stage: 'active',
    'Map Coordinates': 'not a coord',
  });
  assert.strictEqual(data.stage, 'active');
  assert.strictEqual(data.mapCoordinates, 'not a coord');
  assert.strictEqual(data.latitude, undefined);
  assert.strictEqual(data.longitude, undefined);
});

test('isUuid accepts only 8-4-4-4-12 UUIDs', () => {
  assert.strictEqual(isUuid('11111111-1111-4111-8111-111111111111'), true);
  assert.strictEqual(isUuid('xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'), false);
  assert.strictEqual(isUuid('AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA'), true);
  assert.strictEqual(isUuid(null), false);
  assert.strictEqual(isUuid('recPlotAlpha'), false);
  assert.strictEqual(isUuid('12345678-1234-1234-1234-12345678901g'), false);
});

test('buildViewportWhere creates coordinate bounds', () => {
  assert.deepStrictEqual(
    buildViewportWhere({ north: 37.82, south: 37.75, east: -122.38, west: -122.45 }),
    {
      latitude: { gte: 37.75, lte: 37.82 },
      longitude: { gte: -122.45, lte: -122.38 },
    }
  );
});
