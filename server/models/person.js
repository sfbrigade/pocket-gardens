import { z } from 'zod';

import Base from './base.js';
import { Prisma } from '#prisma/client.js';

const PersonCreateSchema = z.strictObject({
  firstName: z.string().trim().min(1, 'Enter a first name.').max(100),
  lastName: z.string().trim().max(100).optional(),
  email: z.string().trim().toLowerCase().pipe(z.union([z.literal(''), z.email()])).optional(),
  phone: z.string().trim().max(30).refine(
    value => !value || (/^\+?[\d().\s-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, ''))),
    'Enter a valid phone number.'
  ).optional(),
  homeZipCode: z.string().trim().regex(/^(?:\d{5})?$/, 'Enter a 5-digit ZIP code.').optional(),
  participationAreas: z.string().trim().max(255).optional(),
}).refine(({ email, phone }) => email || phone, {
  path: ['_form'],
  message: 'Enter an email address or phone number.',
});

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
  intendedRole: z.enum(['user', 'admin']),
});

const AssignedPlotSchema = z.object({
  id: z.string().uuid(),
  name: z.string().nullable(),
  streetAddress: z.string().nullable(),
  stage: z.string().nullable(),
});

const PersonDetailResponseSchema = PersonResponseSchema.extend({
  homeZipCode: z.string().nullable(),
  participationAreas: z.string().nullable(),
  assignedPlots: z.array(AssignedPlotSchema),
  account: PersonAccountSchema.nullable(),
  pendingInvite: PersonPendingInviteSchema.nullable(),
});

export function derivePersonDisplayName (person, fallback = null) {
  const parts = [person?.firstName, person?.lastName]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean);
  return parts.length ? parts.join(' ') : fallback;
}

class Person extends Base {
  static CreateSchema = PersonCreateSchema;
  static ResponseSchema = PersonResponseSchema;
  static DetailResponseSchema = PersonDetailResponseSchema;

  constructor (data) {
    super(Prisma.PersonScalarFieldEnum, data);
  }
}

export { Person };

export default Person;
