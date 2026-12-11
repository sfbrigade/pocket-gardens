import { z } from 'zod';

import Base from './base.js';
import { Prisma } from '#prisma/client.js';

const PersonResponseSchema = z.object({
  id: z.string().uuid(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  hasAccount: z.boolean(),
  hasPendingInvite: z.boolean(),
});

const PersonAccountSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  role: z.string(),
  emailVerified: z.boolean(),
  banned: z.boolean(),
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

class Person extends Base {
  static ResponseSchema = PersonResponseSchema;
  static DetailResponseSchema = PersonDetailResponseSchema;

  constructor (data) {
    super(Prisma.PersonScalarFieldEnum, data);
  }
}

export { Person };

export default Person;
