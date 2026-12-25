import assert from 'node:assert/strict';
import { test } from 'node:test';
import { submissionFingerprint } from '#lib/plot-submission.js';

test('plot fingerprints ignore nested key order, submission IDs and carer order', () => {
  const fields = {
    latitude: 37.77,
    longitude: -122.43,
    mapCoordinates: '37.77, -122.43',
    stage: 'active',
    permissionStatus: 'unknown',
  };
  const body = {
    'Location Description': 'Second tree well',
    plants: [{ newPlant: { plantName: 'Yarrow', latinName: 'Achillea millefolium' }, quantity: 2, notes: 'By gate' }],
  };
  const fingerprint = submissionFingerprint(body, fields);
  assert.equal(fingerprint, '10c9da0ca07be1c97cebed1c0c9dfadeea1cc3d639eddc7708b75aed85c48e55');
  const confirmed = { ...fields, locationConfirmed: true };
  assert.equal(submissionFingerprint(body, confirmed), fingerprint);
  assert.equal(submissionFingerprint({ ...body, locationConfirmed: true }, confirmed), fingerprint);
  assert.notEqual(submissionFingerprint({ ...body, locationConfirmed: false }, { ...fields, locationConfirmed: false }), fingerprint);
  assert.equal(submissionFingerprint({
    ...body,
    submissionId: 'another-draft',
    carerUserIds: [],
    plants: [{ notes: 'By gate', quantity: 2, newPlant: { latinName: 'Achillea millefolium', plantName: 'Yarrow' } }],
  }, fields), fingerprint);

  const withCarers = (carerUserIds) => submissionFingerprint({ ...body, carerUserIds }, fields);
  assert.equal(withCarers(['a', 'b']), withCarers(['b', 'a']));
  assert.notEqual(withCarers(['a']), fingerprint);
});
