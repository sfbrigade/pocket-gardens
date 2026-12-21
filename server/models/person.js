import { z } from 'zod';

const collapseSpaces = value => value.replace(/\s+/g, ' ');
const emptyToNull = value => value || null;
const isValidPhone = value => /^\+?[\d().\s-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, ''));

export const PersonCreateSchema = z.strictObject({
  firstName: z.string().trim().min(1, 'Enter a first name.').max(100).transform(collapseSpaces),
  lastName: z.string().trim().max(100).optional().transform(value => value ? collapseSpaces(value) : null),
  email: z.string().trim().toLowerCase().pipe(z.union([z.literal(''), z.email()])).optional().transform(emptyToNull),
  phone: z.string().trim().max(30).refine(
    value => !value || isValidPhone(value),
    'Enter a valid phone number.'
  ).optional().transform(emptyToNull),
  homeZipCode: z.string().trim().regex(/^(?:\d{5})?$/, 'Enter a 5-digit ZIP code.').optional().transform(emptyToNull),
  participationAreas: z.string().trim().max(255).optional().transform(emptyToNull),
}).refine(({ email, phone }) => email || phone, {
  path: ['_form'],
  message: 'Enter an email address or phone number.',
});

export const PersonUpdateSchema = z.strictObject({
  firstName: z.string().trim().min(1, 'Enter a first name.').max(100).transform(collapseSpaces).optional(),
  lastName: z.string().trim().max(100).nullable().transform(value => value ? collapseSpaces(value) : null).optional(),
  email: z.string().trim().toLowerCase().pipe(z.email()).nullable().optional(),
  phone: z.string().trim().max(30).refine(
    isValidPhone,
    'Enter a valid phone number.'
  ).nullable().optional(),
  homeZipCode: z.string().trim().regex(/^(?:\d{5})?$/, 'Enter a 5-digit ZIP code.').nullable().transform(emptyToNull).optional(),
  participationAreas: z.string().trim().max(255).nullable().transform(emptyToNull).optional(),
}).refine((body) => Object.keys(body).length > 0, {
  message: 'At least one field is required',
  path: ['body'],
});

export const PersonResponseSchema = z.object({
  id: z.uuid(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  hasAccount: z.boolean(),
  hasPendingInvite: z.boolean(),
});

const PersonAccountSchema = z.object({
  id: z.uuid(),
  email: z.string(),
});

const PersonPendingInviteSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  createdAt: z.coerce.date(),
  intendedRole: z.enum(['user', 'admin']),
});

const AssignedPlotSchema = z.object({
  id: z.uuid(),
  name: z.string().nullable(),
  streetAddress: z.string().nullable(),
  stage: z.string().nullable(),
});

export const PersonDetailResponseSchema = PersonResponseSchema.extend({
  homeZipCode: z.string().nullable(),
  participationAreas: z.string().nullable(),
  assignedPlots: z.array(AssignedPlotSchema),
  account: PersonAccountSchema.nullable(),
  pendingInvite: PersonPendingInviteSchema.nullable(),
});

export const PERSON_DETAIL_INCLUDE = {
  homeZip: {
    select: {
      code: true,
    },
  },
  user: {
    select: {
      id: true,
      email: true,
    },
  },
  invites: {
    where: { acceptedAt: null, revokedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: {
      id: true,
      email: true,
      createdAt: true,
      intendedRole: true,
    },
  },
  assignedPlots: {
    select: {
      plot: {
        select: {
          id: true,
          name: true,
          streetAddress: true,
          stage: true,
        },
      },
    },
  },
};

export function derivePersonDisplayName (person, fallback = null) {
  const parts = [person?.firstName, person?.lastName]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean);
  return parts.length ? parts.join(' ') : fallback;
}

export function formatPerson (person) {
  if (!person) return person;

  const pendingInvite = person.user ? null : (person.invites[0] ?? null);

  return {
    id: person.id,
    firstName: person.firstName,
    lastName: person.lastName,
    email: person.email,
    phone: person.phone,
    hasAccount: Boolean(person.user),
    hasPendingInvite: Boolean(pendingInvite),
    homeZipCode: person.homeZip?.code ?? null,
    participationAreas: person.participationAreas,
    account: person.user ?? null,
    pendingInvite,
    assignedPlots: person.assignedPlots.map(({ plot }) => ({
      id: plot.id,
      name: plot.name,
      streetAddress: plot.streetAddress,
      stage: plot.stage,
    })),
  };
}

export function findPersonById (prisma, id) {
  return prisma.person.findUnique({
    where: { id },
    include: PERSON_DETAIL_INCLUDE,
  });
}

export async function findOrCreateHomeZipId (prisma, homeZipCode) {
  if (!homeZipCode) return null;

  const zipLookup = {
    where: { code: homeZipCode },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  };

  let zip = await prisma.zipCode.findFirst(zipLookup);
  if (!zip) {
    await prisma.zipCode.createMany({ data: { code: homeZipCode }, skipDuplicates: true });
    zip = await prisma.zipCode.findFirstOrThrow(zipLookup);
  }

  return zip.id;
}
