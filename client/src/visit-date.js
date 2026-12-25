const absoluteDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const relativeDate = new Intl.RelativeTimeFormat('en-US');
const pacificDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function todayInPacific (now = new Date()) {
  const parts = pacificDate.formatToParts(now);
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}`;
}

function calendarDay (value) {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function formatVisitDate (date) {
  const day = calendarDay(date);
  return day ? absoluteDate.format(day) : 'Date not recorded';
}

export function formatRelativeDate (date, today) {
  const day = calendarDay(date);
  const reference = calendarDay(today);
  if (!day || !reference || day > reference) return null;
  const days = (reference - day) / 86_400_000;
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 14) return relativeDate.format(-days, 'day');
  if (days < 60) return relativeDate.format(-Math.round(days / 7), 'week');
  const years = reference.getUTCFullYear() - day.getUTCFullYear() - (today.slice(5) < date.slice(5) ? 1 : 0);
  if (years > 0) return relativeDate.format(-years, 'year');
  return relativeDate.format(-Math.min(11, Math.round(days / 30)), 'month');
}
