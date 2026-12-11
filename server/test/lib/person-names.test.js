import assert from 'node:assert/strict';
import { test } from 'node:test';

import { derivePersonDisplayName, normalizePersonNameFields } from '#models/person.js';

test('normalizePersonNameFields standardizes firstName, lastName, and legacy name inputs', () => {
  assert.deepEqual(
    normalizePersonNameFields({ firstName: ' Alice ', lastName: ' Smith ', name: 'Ignored Name' }),
    { firstName: 'Alice', lastName: 'Smith' }
  );
  assert.deepEqual(
    normalizePersonNameFields({ name: 'Community Volunteer' }),
    { firstName: 'Community', lastName: 'Volunteer' }
  );
  assert.deepEqual(
    normalizePersonNameFields({ name: 'Madonna' }),
    { firstName: 'Madonna', lastName: null }
  );
  assert.deepEqual(
    normalizePersonNameFields({ name: '  Mary   Jane   Watson  ' }),
    { firstName: 'Mary', lastName: 'Jane Watson' }
  );
  assert.deepEqual(
    normalizePersonNameFields({ firstName: 'Alice', name: 'alice Smith' }),
    { firstName: 'Alice', lastName: 'Smith' }
  );
  assert.deepEqual(
    normalizePersonNameFields({ firstName: 'Alice', name: 'Alice' }),
    { firstName: 'Alice', lastName: null }
  );
  assert.deepEqual(
    normalizePersonNameFields({ firstName: 'Alice', name: 'Bob Jones' }),
    { firstName: 'Alice', lastName: null }
  );
  assert.deepEqual(
    normalizePersonNameFields({ firstName: 'A_B', name: 'A_B Test' }),
    { firstName: 'A_B', lastName: 'Test' }
  );
  assert.deepEqual(
    normalizePersonNameFields({ lastName: 'Smith', name: 'Alice   smith' }),
    { firstName: 'Alice', lastName: 'Smith' }
  );
  assert.deepEqual(
    normalizePersonNameFields({ lastName: 'Smith', name: 'Bob Jones' }),
    { firstName: null, lastName: 'Smith' }
  );
  assert.deepEqual(
    normalizePersonNameFields({ firstName: '  ', lastName: '', name: '   ' }),
    { firstName: null, lastName: null }
  );
  assert.deepEqual(
    normalizePersonNameFields(),
    { firstName: null, lastName: null }
  );
});

test('derivePersonDisplayName joins trimmed name parts with optional fallback', () => {
  assert.equal(derivePersonDisplayName({ firstName: 'Alice', lastName: 'Smith' }), 'Alice Smith');
  assert.equal(derivePersonDisplayName({ firstName: ' Alice ', lastName: null }), 'Alice');
  assert.equal(derivePersonDisplayName({ firstName: null, lastName: 'Smith' }), 'Smith');
  assert.equal(derivePersonDisplayName({ firstName: '  ', lastName: '' }), null);
  assert.equal(derivePersonDisplayName({ firstName: null, lastName: null }, 'Volunteer'), 'Volunteer');
  assert.equal(derivePersonDisplayName(null, 'Contributor'), 'Contributor');
});
