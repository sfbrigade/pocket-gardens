import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiError } from '../src/api-error.js';
import {
  dateChoiceFor,
  newVisitorReportDraft,
  shouldUnlockVisitorAttempt,
  visitorReportDraftKey,
  visitorReportError,
  visitorReportPayload,
  yesterdayFrom,
} from '../src/VisitorReports/visitor-report-draft.js';

test('visitorReportDraftKey isolates drafts by account, garden, and plant', () => {
  const plotId = '11111111-1111-4111-8111-111111111111';
  const plantA = 'a1111111-1111-4111-8111-111111111111';
  const plantB = 'a2222222-2222-4222-8222-222222222222';

  const keys = new Set([
    visitorReportDraftKey('anonymous', plotId, null),
    visitorReportDraftKey('anonymous', plotId, plantA),
    visitorReportDraftKey('anonymous', plotId, plantB),
    visitorReportDraftKey('anonymous', 'other-garden', null),
    visitorReportDraftKey('user-1', plotId, null),
    visitorReportDraftKey('user-1', plotId, plantA),
  ]);
  assert.equal(keys.size, 6);
});

test('date helpers compute yesterday and classify date choices', () => {
  assert.equal(yesterdayFrom('2026-03-01'), '2026-02-28');
  assert.equal(yesterdayFrom('2026-01-01'), '2025-12-31');
  assert.equal(dateChoiceFor('2026-12-26', '2026-12-26'), 'today');
  assert.equal(dateChoiceFor('2026-12-25', '2026-12-26'), 'yesterday');
  assert.equal(dateChoiceFor('2026-12-20', '2026-12-26'), 'earlier');
});

test('payload shaping and attempt lock rules preserve retries across 429 and network errors', () => {
  const plotId = '11111111-1111-4111-8111-111111111111';
  const plantId = 'a1111111-1111-4111-8111-111111111111';
  const draft = {
    ...newVisitorReportDraft('2026-12-26', plantId),
    observations: ['Plants look dry'],
    notes: '  Needs watering  ',
    reporterContact: '  neighbor@example.com  ',
  };

  assert.deepEqual(visitorReportPayload(draft, plotId), {
    submissionId: draft.submissionId,
    plotId,
    plotUncertain: false,
    plantId,
    observedDate: '2026-12-26',
    observations: ['Plants look dry'],
    notes: 'Needs watering',
    reporterContact: 'neighbor@example.com',
  });

  const uncertainPlant = { ...draft, plotUncertain: true, reporterContact: '   ' };
  const uncertainPayload = visitorReportPayload(uncertainPlant, plotId);
  assert.equal(uncertainPayload.plotUncertain, true);
  assert.equal('plantId' in uncertainPayload, false);
  assert.equal(uncertainPayload.reporterContact, null);

  const wholeGarden = { ...newVisitorReportDraft('2026-12-26', null), observations: ['Litter or dog waste'], notes: '   ' };
  const wholePayload = visitorReportPayload(wholeGarden, plotId);
  assert.equal('plantId' in wholePayload, false);
  assert.equal(wholePayload.plotUncertain, false);
  assert.equal(wholePayload.notes, null);
  assert.equal(wholePayload.reporterContact, null);

  assert.equal(shouldUnlockVisitorAttempt(undefined), false);
  assert.equal(shouldUnlockVisitorAttempt(429), false);
  assert.equal(shouldUnlockVisitorAttempt(503), false);
  assert.equal(shouldUnlockVisitorAttempt(404), false);
  assert.equal(shouldUnlockVisitorAttempt(422), true);
  assert.equal(shouldUnlockVisitorAttempt(413), true);

  assert.match(visitorReportError(new ApiError('Rate limited', { status: 429 })), /Too many reports/);
  assert.match(visitorReportError(new ApiError('Large', { status: 413 })), /too large/);
  assert.match(visitorReportError(new ApiError('Conflict', { status: 409 })), /different details/);
  assert.match(visitorReportError(new ApiError('Not found', { status: 404 })), /no longer available/);
});
