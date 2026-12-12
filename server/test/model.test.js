import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import Base from '#models/base.js';
import { derivePersonDisplayName } from '#models/person.js';

test('database-backed model fields are visible to response validation', () => {
  const model = new Base({ email: 'email' }, { email: 'test@example.com' });
  assert.deepEqual(z.object({ email: z.string() }).parse(model), { email: 'test@example.com' });
});

test('derivePersonDisplayName joins trimmed name parts with optional fallback', () => {
  assert.equal(derivePersonDisplayName({ firstName: 'Alice', lastName: 'Smith' }), 'Alice Smith');
  assert.equal(derivePersonDisplayName({ firstName: ' Alice ', lastName: null }), 'Alice');
  assert.equal(derivePersonDisplayName({ firstName: null, lastName: 'Smith' }), 'Smith');
  assert.equal(derivePersonDisplayName({ firstName: '  ', lastName: '' }), null);
  assert.equal(derivePersonDisplayName({ firstName: null, lastName: null }, 'Volunteer'), 'Volunteer');
  assert.equal(derivePersonDisplayName(null, 'Contributor'), 'Contributor');
});
