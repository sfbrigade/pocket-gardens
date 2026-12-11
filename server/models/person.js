import { z } from 'zod';

import Base from './base.js';
import { Prisma } from '#prisma/client.js';

const PersonResponseSchema = z.object({
  id: z.string().uuid(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  hasAccount: z.boolean(),
  hasPendingInvite: z.boolean(),
});

const PersonAccountSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
});

const PersonPendingInviteSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  createdAt: z.coerce.date(),
});

const AssignedPlotSchema = z.object({
  id: z.string().uuid(),
  name: z.string().nullable(),
  streetAddress: z.string().nullable(),
  stage: z.string().nullable(),
});

const PersonDetailResponseSchema = PersonResponseSchema.extend({
  homeZipCode: z.string().nullable(),
  assignedPlots: z.array(AssignedPlotSchema),
  account: PersonAccountSchema.nullable(),
  pendingInvite: PersonPendingInviteSchema.nullable(),
});

function cleanNamePart (value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function cleanFullName (value) {
  if (typeof value !== 'string') return null;
  const collapsed = value.trim().replace(/\s+/g, ' ');
  return collapsed || null;
}

export function normalizePersonNameFields ({ firstName, lastName, name } = {}) {
  const fn = cleanNamePart(firstName);
  const ln = cleanNamePart(lastName);
  const fullName = cleanFullName(name);

  if (fn && ln) return { firstName: fn, lastName: ln };
  if (fn && fullName) {
    if (fullName.length > fn.length + 1 && fullName.slice(0, fn.length + 1).toLowerCase() === `${fn.toLowerCase()} `) {
      return { firstName: fn, lastName: fullName.slice(fn.length + 1) };
    }
    return { firstName: fn, lastName: null };
  }
  if (ln && fullName) {
    if (fullName.length > ln.length + 1 && fullName.slice(-(ln.length + 1)).toLowerCase() === ` ${ln.toLowerCase()}`) {
      return { firstName: fullName.slice(0, -(ln.length + 1)), lastName: ln };
    }
    return { firstName: null, lastName: ln };
  }
  if (!fn && !ln && fullName) {
    const spaceIndex = fullName.indexOf(' ');
    if (spaceIndex > 0) {
      return {
        firstName: fullName.slice(0, spaceIndex),
        lastName: fullName.slice(spaceIndex + 1),
      };
    }
    return { firstName: fullName, lastName: null };
  }
  return { firstName: fn, lastName: ln };
}

export function derivePersonDisplayName (person, fallback = null) {
  const parts = [person?.firstName, person?.lastName]
    .map(cleanNamePart)
    .filter(Boolean);
  return parts.length ? parts.join(' ') : fallback;
}

class Person extends Base {
  static ResponseSchema = PersonResponseSchema;
  static DetailResponseSchema = PersonDetailResponseSchema;

  constructor (data) {
    super(Prisma.PersonScalarFieldEnum, data);
  }
}

export { Person };

export default Person;
