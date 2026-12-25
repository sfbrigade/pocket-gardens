import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookupAddress, resolvePlotIdentification } from '../src/Plots/plot-identification.js';
import { createPlotDraft, plotPayload } from '../src/Plots/plot-form.js';

const position = { latitude: 37.77, longitude: -122.43 };

test('address lookup chooses nearby numbered results and retains cancellation', async () => {
  let request;
  const controller = new AbortController();
  const result = await lookupAddress(position, {
    baseUrl: 'https://example.test',
    signal: controller.signal,
    fetchAddress: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => ({
          features: [
            { properties: { street: 'Unnumbered St' }, geometry: { coordinates: [-122.43, 37.77] } },
            { properties: { housenumber: '1', street: 'Far St' }, geometry: { coordinates: [-122.44, 37.77] } },
            { properties: { housenumber: '440', street: '5th Avenue', city: 'San Francisco' }, geometry: { coordinates: [-122.43, 37.77] } },
          ]
        })
      };
    },
  });
  assert.equal(result.address, '440 5th Avenue, San Francisco');
  assert.equal(new URL(request.url).searchParams.get('lat'), '37.77');
  assert.equal(request.options.credentials, 'omit');
  controller.abort();
  assert.equal(request.options.signal.aborted, true);
});

test('address lookup excludes numbered addresses more than 80 metres away', async () => {
  const feature = { properties: { housenumber: '100', street: 'Market St' }, geometry: { coordinates: [-122.431, 37.77] } };
  const fetchAddress = async () => ({ ok: true, json: async () => ({ features: [feature] }) });
  await assert.rejects(lookupAddress(position, { fetchAddress }), /No nearby/);
  feature.geometry.coordinates = [-122.4308, 37.77];
  assert.equal((await lookupAddress(position, { fetchAddress })).address, '100 Market St');
});

test('moving a pin immediately excludes the previous suggestion from display and submission', () => {
  const result = { position, address: 'Old address' };
  const draft = { ...createPlotDraft(), position: { ...position, latitude: 37.78 }, locator: 'Near gate' };
  const identification = resolvePlotIdentification(draft, result);
  assert.deepEqual(identification, { address: '', name: 'Near gate' });
  assert.equal(plotPayload({ ...draft, ...identification })['Street Address'], undefined);
  draft.addressEdited = true;
  draft.address = 'My cross street';
  assert.equal(resolvePlotIdentification(draft, result).address, 'My cross street');
});
