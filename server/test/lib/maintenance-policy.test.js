import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCreateMaintenance, canManageMaintenance, maintenanceActorId, validateNewVisit } from '#lib/maintenance-policy.js';

test('maintenance development capability cannot enable anonymous production writes', () => {
  for (const permits of [canCreateMaintenance, canManageMaintenance]) {
    assert.equal(permits(null, { NODE_ENV: 'production', ALLOW_ANONYMOUS_MAINTENANCE_WRITES: 'true' }), false);
    assert.equal(permits(null, { NODE_ENV: 'development', ALLOW_ANONYMOUS_MAINTENANCE_WRITES: 'true' }), true);
  }
});

test('paused gardens accept observations but not work; archived stages reject new visits', () => {
  assert.doesNotThrow(() => validateNewVisit({ stage: 'paused' }, { observations: ['Nothing stood out'] }));
  assert.throws(() => validateNewVisit({ stage: 'paused' }, { activity: ['Watered'] }), {
    name: 'ValidationError', path: 'activity', message: 'Paused gardens accept observations, notes, and photos only.',
  });
  assert.throws(() => validateNewVisit({ stage: 'archived' }, { notes: 'Visit' }));
  assert.throws(() => validateNewVisit({ stage: null }, { notes: 'Visit' }));
});

test('maintenance attribution requires an active administrator even during anonymous development', () => {
  const admin = { id: 'staff', isActive: true, isAdmin: true };
  assert.equal(maintenanceActorId(admin), admin.id);
  for (const user of [null, { ...admin, isActive: false }, { ...admin, isAdmin: false }]) {
    assert.equal(maintenanceActorId(user), null);
  }
});
