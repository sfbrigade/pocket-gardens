import { z } from 'zod';

const DISPLAY_ID_PREFIX = 'PG-';
const DISPLAY_ID_MIN_DIGITS = 4;
// Prisma Int maps to Postgres INT4.
export const MAX_DISPLAY_NUMBER = 2147483647;

// Use character classes instead of /i so JSON Schema / OpenAPI output stays case-insensitive.
const CANONICAL_PATTERN = /^[Pp][Gg]-(\d{4,})$/;
const SEARCH_PATTERN = /^PG-(\d+)$/i;

function isValidDisplayNumber (number) {
  return Number.isInteger(number) && number >= 1 && number <= MAX_DISPLAY_NUMBER;
}

export function formatDisplayId (displayNumber) {
  if (!isValidDisplayNumber(displayNumber)) {
    throw new RangeError(`Invalid garden display number: ${displayNumber}`);
  }
  return `${DISPLAY_ID_PREFIX}${String(displayNumber).padStart(DISPLAY_ID_MIN_DIGITS, '0')}`;
}

export function parseDisplayId (value) {
  if (typeof value !== 'string') return null;
  const match = CANONICAL_PATTERN.exec(value);
  if (!match) return null;
  const digits = match[1];
  const number = Number(digits);
  if (!isValidDisplayNumber(number)) return null;
  if (String(number).padStart(DISPLAY_ID_MIN_DIGITS, '0') !== digits) return null;
  return number;
}

export function parseDisplayIdSearch (value) {
  if (typeof value !== 'string') return null;
  const match = SEARCH_PATTERN.exec(value);
  if (!match) return null;
  const digits = match[1];
  if (digits.length > DISPLAY_ID_MIN_DIGITS && digits.startsWith('0')) return null;
  const number = Number(digits);
  return isValidDisplayNumber(number) ? number : null;
}

export const DisplayIdSchema = z.string()
  .regex(CANONICAL_PATTERN, 'Invalid garden Display ID')
  .refine((value) => parseDisplayId(value) !== null, 'Invalid garden Display ID');
