import { z } from 'zod';

import mailer from '#lib/mailer.js';

export const InviteAttributesSchema = z.object({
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

export const InviteResponseSchema = InviteAttributesSchema.extend({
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

export const InvitePublicResponseSchema = InviteResponseSchema.omit({ intendedRole: true });

export function isInviteAccepted (invite) {
  return Boolean(invite?.acceptedAt);
}

export function isInviteRevoked (invite) {
  return Boolean(invite?.revokedAt);
}

export function isInviteValid (invite) {
  return Boolean(invite) && !isInviteAccepted(invite) && !isInviteRevoked(invite);
}

export function inviteFullNameAndEmail (invite) {
  return `${invite.firstName ?? ''} ${invite.lastName ?? ''} <${invite.email}>`
    .trim()
    .replace(/ {2,}/g, ' ');
}

export async function sendInviteEmail (invite) {
  const { firstName, message } = invite;
  const url = new URL(`/invites/${invite.id}`, process.env.BASE_URL);
  return mailer.send({
    message: {
      to: inviteFullNameAndEmail(invite),
    },
    template: 'invite',
    locals: {
      firstName,
      message,
      url: url.toString(),
    },
  });
}
