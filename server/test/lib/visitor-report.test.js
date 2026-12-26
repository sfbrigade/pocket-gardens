import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { today } from '#lib/maintenance-policy.js';
import { ValidationError } from '#lib/validation-error.js';
import { canAccessVisitorReportPlot, validateVisitorReportStage } from '#lib/visitor-report-policy.js';
import {
  AdminVisitorReportListQuerySchema,
  AdminVisitorReportUpdateSchema,
  formatAdminVisitorReport,
  MAX_VISITOR_REPORT_NOTES,
  VisitorReportCreateSchema,
} from '#models/visitor-report.js';

function nextDay (isoDate) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

test('VisitorReportCreateSchema validates observations, notes, dates, plot IDs, and strict keys', () => {
  const base = {
    submissionId: randomUUID(),
    plotId: 'PG-0001',
    observedDate: today(),
    observations: ['Plants look dry'],
    notes: '  Soil is crusty around the edges  ',
  };

  const parsed = VisitorReportCreateSchema.parse(base);
  assert.equal(parsed.notes, 'Soil is crusty around the edges');
  assert.deepEqual(parsed.observations, ['Plants look dry']);

  // Accepts case-insensitive Display ID and canonical UUID, rejects legacy Airtable/pg_ IDs.
  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, plotId: 'pg-0042' }).success, true);
  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, plotId: randomUUID() }).success, true);
  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, plotId: 'recABC12345' }).success, false);
  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, plotId: `pg_${randomUUID()}` }).success, false);

  // Accepts older calendar dates (no arbitrary 2020 floor), rejects future dates.
  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, observedDate: '2019-06-15' }).success, true);
  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, observedDate: nextDay(today()) }).success, false);

  // Requires at least an observation or non-blank note.
  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, observations: [], notes: '   ' }).success, false);
  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, observations: [], notes: 'Just a note' }).success, true);

  // Enforces uniqueness and "Nothing stood out" mutual exclusion via shared ObservationsSchema.
  assert.equal(
    VisitorReportCreateSchema.safeParse({ ...base, observations: ['Plants look dry', 'Plants look dry'] }).success,
    false
  );
  assert.equal(
    VisitorReportCreateSchema.safeParse({ ...base, observations: ['Nothing stood out', 'Plants look dry'] }).success,
    false
  );
  assert.equal(
    VisitorReportCreateSchema.safeParse({ ...base, observations: ['Nothing stood out'], notes: null }).success,
    true
  );

  // Enforces max note length and strict object keys.
  assert.equal(
    VisitorReportCreateSchema.safeParse({ ...base, notes: 'a'.repeat(MAX_VISITOR_REPORT_NOTES + 1) }).success,
    false
  );
  assert.equal(
    VisitorReportCreateSchema.safeParse({ ...base, extra: 'nope' }).success,
    false
  );
});

test('visitor-report-policy enforces ADR 0008 archived visibility and stage eligibility', () => {
  const archived = { stage: 'archived' };
  const active = { stage: 'active' };
  const activeUser = { isActive: true };

  assert.equal(canAccessVisitorReportPlot(null, null), false);
  assert.equal(canAccessVisitorReportPlot(null, archived), false);
  assert.equal(canAccessVisitorReportPlot({ isActive: false }, archived), false);
  assert.equal(canAccessVisitorReportPlot(activeUser, archived), true);
  assert.equal(canAccessVisitorReportPlot(null, active), true);

  for (const stage of ['potential', 'preparing', 'active', 'paused']) {
    assert.doesNotThrow(() => validateVisitorReportStage({ stage }));
  }

  assert.throws(
    () => validateVisitorReportStage(archived),
    (error) => error instanceof ValidationError && error.path === 'plotId' && /Archived gardens/.test(error.message)
  );
  assert.throws(
    () => validateVisitorReportStage({ stage: null }),
    (error) => error instanceof ValidationError && error.path === 'plotId'
  );
});

test('admin schemas and formatter handle sensitive flags and nullable associations', () => {
  assert.deepEqual(AdminVisitorReportListQuerySchema.parse({}), { offset: 0, pageSize: 25, status: 'pending' });
  assert.equal(AdminVisitorReportListQuerySchema.safeParse({ status: 'all' }).success, false);
  assert.equal(AdminVisitorReportUpdateSchema.safeParse({ status: 'handled' }).success, true);
  assert.equal(AdminVisitorReportUpdateSchema.safeParse({ status: 'pending' }).success, false);

  const report = formatAdminVisitorReport({
    id: randomUUID(),
    plotId: randomUUID(),
    plantId: null,
    observedDate: new Date('2026-12-20T00:00:00.000Z'),
    observations: ['Vandalism'],
    notes: null,
    createdAt: new Date('2026-12-21T15:00:00.000Z'),
    handledAt: null,
    plot: { displayNumber: 7, name: null, streetAddress: null, stage: null },
    plant: null,
    handledBy: null,
  });

  assert.equal(report.status, 'pending');
  assert.equal(report.isSensitive, true);
  assert.equal(report.plotDisplayId, 'PG-0007');
  assert.equal(report.plotName, null);
  assert.equal(report.plotStreetAddress, null);
  assert.equal(report.plotStage, null);
  assert.equal(report.plantId, null);
  assert.equal(report.plantName, null);
  assert.equal(report.handledBy, null);
});
