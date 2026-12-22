import { formatRelativeDate, formatVisitDate } from './visit-date.js';

export function cleanPlantValue (value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function plantDisplayTitle (plant, fallback = 'Unnamed plant') {
  return cleanPlantValue(plant?.plantName) ||
    cleanPlantValue(plant?.commonName) ||
    cleanPlantValue(plant?.latinName) ||
    fallback;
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

export function formatRecordedPlantingDate (date, today = todayInPacific()) {
  return [formatVisitDate(date), formatRelativeDate(date, today)].filter(Boolean).join(' · ');
}
