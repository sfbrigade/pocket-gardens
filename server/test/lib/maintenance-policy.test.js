import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCreateMaintenance, canManageMaintenance, maintenanceActorId, canViewSensitiveMaintenance, sensitivePublicSummary, today, validateNewVisit } from '#lib/maintenance-policy.js';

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
  assert.equal(canViewSensitiveMaintenance(admin), true);
  assert.equal(maintenanceActorId(admin), admin.id);
  for (const user of [null, { ...admin, isActive: false }, { ...admin, isAdmin: false }]) {
    assert.equal(canViewSensitiveMaintenance(user), false);
    assert.equal(maintenanceActorId(user), null);
  }
});

test('today follows Pacific midnight, including the new year and daylight saving time', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  for (const [instant, date] of [
    ['2026-01-01T07:59:59.999Z', '2025-12-31'],
    ['2026-01-01T08:00:00.000Z', '2026-01-01'],
    ['2026-03-09T06:59:59.999Z', '2026-03-08'],
    ['2026-03-09T07:00:00.000Z', '2026-03-09'],
    ['2026-11-01T06:59:59.999Z', '2026-10-31'],
    ['2026-11-01T07:00:00.000Z', '2026-11-01'],
    ['2026-11-02T07:59:59.999Z', '2026-11-01'],
    ['2026-11-02T08:00:00.000Z', '2026-11-02'],
  ]) {
    t.mock.timers.setTime(Date.parse(instant));
    assert.equal(today(), date, instant);
  }
});

test('public status distinguishes plant loss from other damage regardless of observation order', () => {
  const taken = 'Plants taken or damaged by someone';
  assert.equal(sensitivePublicSummary(['Gaps, or plants missing', 'Something broken']), null);
  assert.equal(sensitivePublicSummary(['Vandalism', 'Plants look dry']), 'Garden damage reported. Attention needed.');
  assert.equal(sensitivePublicSummary([taken]), 'Plants lost here. Replanting needed.');
  assert.equal(sensitivePublicSummary([taken, 'Vandalism']), 'Plants lost here. Replanting needed.');
  assert.equal(sensitivePublicSummary(['Vandalism', taken]), 'Plants lost here. Replanting needed.');
});
