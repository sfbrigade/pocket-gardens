import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { today } from '#lib/maintenance-policy.js';
import { ValidationError } from '#lib/validation-error.js';
import {
  AdminVisitorReportListQuerySchema,
  AdminVisitorReportUpdateSchema,
  formatAdminVisitorReport,
  MAX_VISITOR_REPORT_CONTACT,
  MAX_VISITOR_REPORT_NOTES,
  validateVisitorReportStage,
  VisitorReportCreateSchema,
} from '#models/visitor-report.js';

test('VisitorReportCreateSchema validates observations, notes, contact, plotUncertain, dates, plot IDs, and strict keys', () => {
  const base = {
    submissionId: randomUUID(),
    plotId: 'PG-0001',
    observedDate: today(),
    observations: ['Plants look dry'],
    notes: '  Soil is crusty around the edges  ',
    reporterContact: '  neighbor@example.com  ',
  };

  const parsed = VisitorReportCreateSchema.parse(base);
  assert.equal(parsed.notes, 'Soil is crusty around the edges');
  assert.equal(parsed.reporterContact, 'neighbor@example.com');
  assert.equal(parsed.plotUncertain, false);
  assert.deepEqual(parsed.observations, ['Plants look dry']);

  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, observedDate: '2019-06-15' }).success, true);
  assert.equal(VisitorReportCreateSchema.safeParse({ ...base, observations: ['Nothing stood out'], notes: null }).success, true);

  for (const invalid of [
    { plotId: 'recABC12345' },
    { plotUncertain: true, plantId: randomUUID() },
    { observedDate: '9999-12-31' },
    { observedDate: '0000-01-01' },
    { notes: 'bad\0text' },
    { reporterContact: 'bad\0contact' },
    { reporterContact: 'a'.repeat(MAX_VISITOR_REPORT_CONTACT + 1) },
    { notes: 'a'.repeat(MAX_VISITOR_REPORT_NOTES + 1) },
    { observations: [], notes: '   ' },
    { observations: ['Plants look dry', 'Plants look dry'] },
    { observations: ['Nothing stood out', 'Plants look dry'] },
    { extra: 'nope' },
  ]) {
    assert.equal(VisitorReportCreateSchema.safeParse({ ...base, ...invalid }).success, false, JSON.stringify(invalid));
  }
});

test('validateVisitorReportStage allows non-archived named stages and rejects archived or unknown', () => {
  for (const stage of ['potential', 'preparing', 'active', 'paused']) {
    assert.doesNotThrow(() => validateVisitorReportStage({ stage }));
  }

  assert.throws(
    () => validateVisitorReportStage({ stage: 'archived' }),
    (error) => error instanceof ValidationError && error.path === 'plotId' && /Archived gardens/.test(error.message)
  );
  assert.throws(
    () => validateVisitorReportStage({ stage: null }),
    (error) => error instanceof ValidationError && error.path === 'plotId'
  );
});

test('admin schemas and formatter handle review statuses, contact, uncertain garden, sensitive flags, and nullable associations', () => {
  assert.deepEqual(AdminVisitorReportListQuerySchema.parse({}), { offset: 0, pageSize: 25, status: 'pending' });
  assert.equal(AdminVisitorReportListQuerySchema.safeParse({ status: 'done' }).success, false);

  assert.equal(AdminVisitorReportUpdateSchema.safeParse({ status: 'pending' }).success, false);
  assert.equal(AdminVisitorReportUpdateSchema.safeParse({ status: 'handled' }).success, false);

  const report = formatAdminVisitorReport({
    id: randomUUID(),
    status: 'pending',
    plotId: randomUUID(),
    plotUncertain: true,
    plantId: null,
    observedDate: new Date('2026-12-20T00:00:00.000Z'),
    observations: ['Vandalism'],
    notes: null,
    reporterContact: '415-555-0199',
    createdAt: new Date('2026-12-21T15:00:00.000Z'),
    handledAt: null,
    plot: { displayNumber: 7, name: null, streetAddress: null, streetCityAddress: '400 Valencia St, SF', stage: null },
    plant: null,
    handledBy: null,
  });

  assert.equal(report.status, 'pending');
  assert.equal(report.isSensitive, true);
  assert.equal(report.plotUncertain, true);
  assert.equal(report.reporterContact, '415-555-0199');
  assert.equal(report.plotDisplayId, 'PG-0007');
  assert.equal(report.plotName, null);
  assert.equal(report.plotStreetAddress, '400 Valencia St, SF');
  assert.equal(report.plotStage, null);
  assert.equal(report.plantId, null);
  assert.equal(report.plantName, null);
  assert.equal(report.handledBy, null);
});
