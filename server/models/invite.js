import { z } from 'zod';

import Base from './base.js';
import mailer from '#lib/mailer.js';
import { Prisma } from '#prisma/client.js';

const InviteAttributesSchema = z.object({
  firstName: z
    .string()
    .trim()
    .min(1, 'Enter a first name.')
    .max(100),
  lastName: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional(),
  email: z.string().email('Please enter a valid email address.'),
  message: z.string().optional(),
  intendedRole: z.enum(['user', 'admin']).default('user'),
  personId: z.string().uuid().optional(),
});

const InviteResponseSchema = InviteAttributesSchema.extend({
  lastName: InviteAttributesSchema.shape.lastName.nullable(),
  message: InviteAttributesSchema.shape.message.nullable(),
  personId: z.string().uuid().nullable(),
  intendedRole: z.enum(['user', 'admin']),
  id: z.string().uuid(),
  updatedAt: z.coerce.date(),
  createdAt: z.coerce.date(),
  createdById: z.string().uuid(),
  acceptedAt: z.coerce.date().nullable(),
  acceptedById: z.string().uuid().nullable(),
  revokedAt: z.coerce.date().nullable(),
  revokedById: z.string().uuid().nullable(),
});

class Invite extends Base {
  static AttibutesSchema = InviteAttributesSchema;
  static ResponseSchema = InviteResponseSchema;
  static PublicResponseSchema = InviteResponseSchema.omit({ intendedRole: true });

  constructor (data) {
    super(Prisma.InviteScalarFieldEnum, data);
  }

  get isValid () {
    return !this.isAccepted && !this.isRevoked;
  }

  get isAccepted () {
    return !!this.acceptedAt;
  }

  get isRevoked () {
    return !!this.revokedAt;
  }

  get fullNameAndEmail () {
    return `${this.firstName ?? ''} ${this.lastName ?? ''} <${this.email}>`
      .trim()
      .replace(/ {2,}/g, ' ');
  }

  async sendInviteEmail () {
    const { firstName, message } = this;
    const url = new URL(`/invites/${this.id}`, process.env.BASE_URL);
    return mailer.send({
      message: {
        to: this.fullNameAndEmail,
      },
      template: 'invite',
      locals: {
        firstName,
        message,
        url: url.toString(),
      },
    });
  }
}

export { Invite };

export default Invite;
