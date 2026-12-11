/**
 * Small parsers shared by Airtable import and Plot API mapping.
 */

export function parseMapCoordinates (value) {
  if (typeof value !== 'string') return { latitude: null, longitude: null };
  const match = value.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) return { latitude: null, longitude: null };
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { latitude: null, longitude: null };
  }
  return { latitude, longitude };
}

export function parseAirtableDate (value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return value;
  if (typeof value !== 'string') return null;
  // ISO date or datetime
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // M/D/YYYY or MM/DD/YYYY
  const mdy = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdy) {
    const d = new Date(Date.UTC(Number(mdy[3]), Number(mdy[1]) - 1, Number(mdy[2])));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function cleanName (value) {
  if (typeof value !== 'string') return null;
  return value.trim().replace(/\s+/g, ' ') || null;
}

export function parseAirtablePersonName ({ firstName, lastName, name } = {}) {
  const fn = cleanName(firstName);
  const ln = cleanName(lastName);
  const fullName = cleanName(name);

  if (fn && ln) return { firstName: fn, lastName: ln };
  if (fn && fullName && fullName.slice(0, fn.length + 1).toLowerCase() === `${fn.toLowerCase()} `) {
    return { firstName: fn, lastName: fullName.slice(fn.length + 1) };
  }
  if (ln && fullName && fullName.slice(-(ln.length + 1)).toLowerCase() === ` ${ln.toLowerCase()}`) {
    return { firstName: fullName.slice(0, -(ln.length + 1)), lastName: ln };
  }
  if (!fn && !ln && fullName) {
    const spaceIndex = fullName.indexOf(' ');
    return spaceIndex > 0
      ? { firstName: fullName.slice(0, spaceIndex), lastName: fullName.slice(spaceIndex + 1) }
      : { firstName: fullName, lastName: null };
  }
  return { firstName: fn, lastName: ln };
}
