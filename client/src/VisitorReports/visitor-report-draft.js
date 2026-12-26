import { errorMessage } from '../api-error.js';

export const OBSERVATION_ELIGIBLE_STAGES = ['potential', 'preparing', 'active', 'paused'];
export const MAX_VISITOR_REPORT_NOTES = 2000;
export const MAX_VISITOR_REPORT_CONTACT = 200;

export function visitorReportDraftKey (account, plotId, plantId = null) {
  return `pocket-gardens:visitor-report:v1:${account}:${plotId}:${plantId ?? 'garden'}`;
}

export function yesterdayFrom (isoDate) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) return isoDate;
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export function dateChoiceFor (observedDate, today) {
  if (observedDate === today) return 'today';
  if (observedDate === yesterdayFrom(today)) return 'yesterday';
  return 'earlier';
}

export function newVisitorReportDraft (today, plantId = null) {
  return {
    submissionId: crypto.randomUUID(),
    observedDate: today,
    plantId,
    plotUncertain: false,
    observations: [],
    notes: '',
    reporterContact: '',
    attempt: null,
  };
}

export function readVisitorReportDraft (key) {
  if (!key || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key));
    if (!value?.submissionId || !Array.isArray(value.observations) ||
      typeof value.notes !== 'string' || typeof value.observedDate !== 'string') return null;
    return {
      ...value,
      plotUncertain: Boolean(value.plotUncertain),
      reporterContact: typeof value.reporterContact === 'string' ? value.reporterContact : '',
    };
  } catch { return null; }
}

export function clearVisitorReportDraft (key, submissionId) {
  if (!key || typeof window === 'undefined') return;
  try {
    if (readVisitorReportDraft(key)?.submissionId === submissionId) {
      window.sessionStorage.removeItem(key);
    }
  } catch {}
}

export function hasVisitorReportDraftContent (draft, today) {
  return Boolean(
    draft.attempt ||
    draft.plotUncertain ||
    draft.observations.length ||
    draft.notes.trim() ||
    draft.reporterContact.trim() ||
    draft.observedDate !== today
  );
}

export function visitorReportPayload (draft, plotId) {
  const plotUncertain = Boolean(draft.plotUncertain);
  return {
    submissionId: draft.submissionId,
    plotId,
    plotUncertain,
    ...(draft.plantId && !plotUncertain ? { plantId: draft.plantId } : {}),
    observedDate: draft.observedDate,
    observations: draft.observations,
    notes: draft.notes.trim() || null,
    reporterContact: draft.reporterContact.trim() || null,
  };
}

// Keep the locked attempt across network errors and 429s so a retry replays the original submissionId.
export function shouldUnlockVisitorAttempt (status) {
  return status === 422 || status === 413;
}

export function visitorReportError (error) {
  if (error?.status === 429) return 'Too many reports sent recently. Please try again in a few minutes.';
  if (error?.status === 413) return 'Your report is too large to send. Shorten your note and try again.';
  if (error?.status === 409) return 'This draft was already sent with different details. Discard this draft to start a new report.';
  if (error?.status === 404) return 'This garden is no longer available.';
  return errorMessage(error, 'Unable to send your report. Try again from this page.', '. ');
}
