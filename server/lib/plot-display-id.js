import { z } from 'zod';

export const DISPLAY_ID_PREFIX = 'PG-';
export const DISPLAY_ID_MIN_DIGITS = 4;
// Prisma Int maps to Postgres INT4.
export const MAX_DISPLAY_NUMBER = 2147483647;

const CANONICAL_PATTERN = /^PG-(\d{4,})$/i;
const SEARCH_PATTERN = /^PG-(\d+)$/i;

export function formatDisplayId (displayNumber) {
  if (!Number.isInteger(displayNumber) || displayNumber < 1 || displayNumber > MAX_DISPLAY_NUMBER) {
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
  if (!Number.isInteger(number) || number < 1 || number > MAX_DISPLAY_NUMBER) return null;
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
  if (!Number.isInteger(number) || number < 1 || number > MAX_DISPLAY_NUMBER) return null;
  return number;
}

export const DisplayIdSchema = z.string().refine(
  (value) => parseDisplayId(value) !== null,
  'Invalid garden Display ID'
);
