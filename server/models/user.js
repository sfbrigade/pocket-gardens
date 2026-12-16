import { z } from 'zod';

import { assetUrl } from '#lib/assets.js';

const UserAttributesSchema = z.object({
  firstName: z
    .string()
    .min(2, 'First name must be between 2 and 30 characters long')
    .max(30, 'First name must be between 2 and 30 characters long'),
  lastName: z
    .string()
    .min(2, 'Last name must be between 2 and 30 characters long')
    .max(30, 'Last name must be between 2 and 30 characters long'),
  email: z.email('Please enter a valid email address.'),
});

export const UserRegisterSchema = UserAttributesSchema.extend({
  inviteId: z.uuid().optional(),
});

export const UserResponseSchema = UserAttributesSchema.extend({
  id: z.uuid(),
  picture: z.string().nullable(),
  pictureUrl: z.string().nullable(),
  isAdmin: z.boolean(),
  emailVerified: z.boolean(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  banned: z.boolean(),
});

export const UserUpdateSchema = z.strictObject({
  firstName: UserAttributesSchema.shape.firstName,
  lastName: UserAttributesSchema.shape.lastName,
  picture: z.string().nullable(),
}).partial();

function userRoles (data) {
  return data.role?.split(',') ?? [];
}

function publicUserFields (data, roles) {
  const { id, firstName, lastName, email, picture, emailVerified, createdAt, updatedAt, banned } = data;
  return {
    id,
    firstName,
    lastName,
    email,
    picture: picture ?? null,
    pictureUrl: assetUrl('users', id, 'picture', picture),
    isAdmin: roles.includes('admin'),
    emailVerified: Boolean(emailVerified),
    createdAt,
    updatedAt,
    banned: Boolean(banned),
  };
}

export function formatUser (data) {
  return data ? publicUserFields(data, userRoles(data)) : null;
}

export function createRequestUser (data) {
  if (!data) return null;
  const roles = userRoles(data);
  const formatted = publicUserFields(data, roles);
  const isActive = formatted.emailVerified && !formatted.banned;
  return {
    ...formatted,
    isActive,
    canContribute: isActive && (formatted.isAdmin || roles.includes('user')),
    toJSON () {
      return UserResponseSchema.parse(formatted);
    },
  };
}
