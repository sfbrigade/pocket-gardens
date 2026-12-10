export function formatVisitDate (date) {
  const day = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(day.getTime()) ? 'Date not recorded' : day.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
}
