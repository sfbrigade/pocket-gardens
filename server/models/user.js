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
  email: z.string().email('Please enter a valid email address.'),
});

export const UserRegisterSchema = UserAttributesSchema.extend({
  inviteId: z.string().uuid().optional(),
});

export const UserResponseSchema = UserAttributesSchema.extend({
  id: z.string().uuid(),
  picture: z.string().nullable(),
  pictureUrl: z.string().nullable(),
  isAdmin: z.boolean(),
  emailVerified: z.boolean(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  banned: z.boolean(),
});

export const UserUpdateSchema = UserAttributesSchema.pick({ firstName: true, lastName: true }).extend({
  picture: z.string().nullable(),
}).partial().strict();

export function userPictureUrl (user) {
  return user ? assetUrl('users', user.id, 'picture', user.picture) : null;
}

export function isUserAdmin (user) {
  return user?.role?.split(',').includes('admin') ?? false;
}

export function isUserActive (user) {
  return Boolean(user?.emailVerified && !user?.banned);
}

export function canUserContribute (user) {
  return isUserActive(user) && (isUserAdmin(user) || (user?.role?.split(',').includes('user') ?? false));
}

export function formatUser (data) {
  if (!data) return null;
  const { id, firstName, lastName, email, picture, emailVerified, createdAt, updatedAt, banned } = data;
  return {
    id,
    firstName,
    lastName,
    email,
    picture: picture ?? null,
    pictureUrl: userPictureUrl(data),
    isAdmin: isUserAdmin(data),
    emailVerified: Boolean(emailVerified),
    createdAt,
    updatedAt,
    banned: Boolean(banned),
  };
}

export function createRequestUser (data) {
  if (!data) return null;
  const formatted = formatUser(data);
  return {
    ...formatted,
    isActive: isUserActive(data),
    canContribute: canUserContribute(data),
    toJSON () {
      return UserResponseSchema.parse(formatted);
    },
  };
}
