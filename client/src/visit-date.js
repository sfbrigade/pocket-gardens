export function formatVisitDate (date) {
  const day = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(day.getTime()) ? 'Date not recorded' : day.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
}

export function todayInPacific (now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}`;
}

function calendarTime (date) {
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date ? day.getTime() : NaN;
}

export function formatRelativeDate (date, today) {
  // Calendar days stay 24 hours apart in UTC, even when Pacific clocks change.
  const days = (calendarTime(today) - calendarTime(date)) / 86400000;
  if (!Number.isFinite(days) || days < 0) return null;
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  if (days < 365) return `${Math.min(11, Math.round(days / 30))} months ago`;
  const years = Math.floor(days / 365);
  return years === 1 ? '1 year ago' : `${years} years ago`;
}

export function formatRecordedPlantingDate (date, today = todayInPacific()) {
  return [formatVisitDate(date), formatRelativeDate(date, today)].filter(Boolean).join(' · ');
}
