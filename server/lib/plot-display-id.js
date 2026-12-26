import { z } from 'zod';

// OpenAPI drops JavaScript regex flags, so spell out both cases.
const CANONICAL_PATTERN = /^[Pp][Gg]-(\d{4}|[1-9]\d{4,9})$/;
const DisplayNumber = z.int32().positive();

export function formatDisplayId (number) {
  return `PG-${String(DisplayNumber.parse(number)).padStart(4, '0')}`;
}

export function parseDisplayId (value, { allowSearchFormat = false } = {}) {
  if (typeof value !== 'string') return null;
  const match = CANONICAL_PATTERN.exec(value) ?? (allowSearchFormat && /^PG-(\d{1,3})$/i.exec(value));
  if (!match) return null;
  return DisplayNumber.safeParse(Number(match[1])).data ?? null;
}

export const DisplayIdSchema = z.string()
  .regex(CANONICAL_PATTERN, 'Invalid garden Display ID')
  .refine(value => parseDisplayId(value) !== null, 'Invalid garden Display ID');
