const absoluteDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

function calendarDay (value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? date : null;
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
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  if (days < 365) return `${Math.min(11, Math.round(days / 30))} months ago`;
  const years = Math.floor(days / 365);
  return years === 1 ? '1 year ago' : `${years} years ago`;
}
