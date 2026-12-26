import { z } from 'zod';

import {
  CARE_OFFER_STATUSES,
  canSubmitCareOffer,
  confirmationBlockReason,
  validateCareOfferConfirmation,
  validateCareOfferCreation,
} from '#lib/care-offer-policy.js';
import { offsetPaginationFields } from '#lib/offset-pagination.js';
import { DisplayIdSchema, formatDisplayId } from '#lib/plot-display-id.js';
import { canViewPlot } from '#lib/plot-lifecycle.js';
import { derivePersonDisplayName } from '#models/person.js';
import { createPlotCarers } from '#models/plot-carer.js';
import { findPlotByPublicId, PlotStageSchema } from '#models/plot.js';

const CareOfferStatusSchema = z.enum(CARE_OFFER_STATUSES);

export const CareOfferCreateSchema = z.strictObject({
  submissionId: z.uuid(),
  previousOfferId: z.uuid().toLowerCase().nullable().default(null).describe('For re-offers, the latest resolved offer shown to the member.'),
});

export const CareOfferReviewSchema = z.strictObject({
  decision: z.enum(['confirm', 'decline']),
});

export const AdminCareOfferListQuerySchema = z.strictObject({
  plotId: z.string().min(1).optional(),
  ...offsetPaginationFields({ defaultPageSize: 25 }),
});

const MemberCareOfferSchema = z.strictObject({
  id: z.uuid(),
  status: CareOfferStatusSchema,
  createdAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
  withdrawnAt: z.iso.datetime().nullable(),
});

export const MemberCareOfferStatusSchema = z.strictObject({
  plotId: z.uuid(),
  isAssignedCarer: z.boolean(),
  assignedPersonId: z.uuid().nullable(),
  canOffer: z.boolean(),
  offer: MemberCareOfferSchema.nullable(),
});

export const AdminCareOfferSchema = z.strictObject({
  ...MemberCareOfferSchema.shape,
  plot: z.strictObject({
    id: z.uuid(),
    displayId: DisplayIdSchema,
    name: z.string().nullable(),
    stage: PlotStageSchema.nullable(),
  }),
  member: z.strictObject({
    id: z.uuid(),
    displayName: z.string(),
    email: z.string(),
    linkedPersonId: z.uuid().nullable(),
  }),
  canConfirm: z.boolean(),
  confirmationBlockReason: z.string().nullable(),
});

export const CareOfferConflictSchema = z.strictObject({
  code: z.string(),
  message: z.string(),
  status: CareOfferStatusSchema.optional(),
});

const MEMBER_CARE_OFFER_SELECT = {
  id: true,
  status: true,
  createdAt: true,
  reviewedAt: true,
  withdrawnAt: true,
};

const ADMIN_CARE_OFFER_INCLUDE = {
  plot: {
    select: {
      id: true,
      displayNumber: true,
      name: true,
      stage: true,
    },
  },
  user: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      banned: true,
      emailVerified: true,
      volunteerRecord: { select: { id: true } },
    },
  },
};

function notPendingMessage (status) {
  if (status === 'withdrawn') return 'This care offer was withdrawn by the member.';
  if (status === 'confirmed') return 'This care offer has already been confirmed.';
  if (status === 'declined') return 'This care offer has already been declined.';
  return 'This care offer is no longer pending.';
}

function formatMemberCareOffer (offer) {
  if (!offer) return null;
  return {
    id: offer.id,
    status: offer.status,
    createdAt: offer.createdAt.toISOString(),
    reviewedAt: offer.reviewedAt ? offer.reviewedAt.toISOString() : null,
    withdrawnAt: offer.withdrawnAt ? offer.withdrawnAt.toISOString() : null,
  };
}

function formatAdminCareOffer (offer) {
  const blockReason = offer.status === 'pending' ? confirmationBlockReason(offer.plot, offer.user) : null;
  return {
    ...formatMemberCareOffer(offer),
    plot: {
      id: offer.plot.id,
      displayId: formatDisplayId(offer.plot.displayNumber),
      name: offer.plot.name,
      stage: offer.plot.stage,
    },
    member: {
      id: offer.user.id,
      displayName: derivePersonDisplayName(offer.user, offer.user.email),
      email: offer.user.email,
      linkedPersonId: offer.user.volunteerRecord?.id ?? null,
    },
    canConfirm: offer.status === 'pending' && blockReason === null,
    confirmationBlockReason: blockReason,
  };
}

async function findMemberCareOfferStatus (tx, plot, userId) {
  const assignment = await tx.plotAssignedVolunteer.findFirst({
    where: { plotId: plot.id, person: { userId } },
    select: { personId: true },
  });
  const latestOffer = await tx.careOffer.findFirst({
    where: { plotId: plot.id, userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: MEMBER_CARE_OFFER_SELECT,
  });
  const isAssignedCarer = Boolean(assignment);
  return {
    plotId: plot.id,
    isAssignedCarer,
    assignedPersonId: assignment?.personId ?? null,
    canOffer: canSubmitCareOffer(plot, { isAssignedCarer, latestOffer }),
    offer: formatMemberCareOffer(latestOffer),
  };
}

export function getMemberCareOfferStatus (prisma, publicPlotId, user) {
  // The assignment and offer must describe the same instant, even during confirmation.
  return prisma.$transaction(async tx => {
    const plot = await findPlotByPublicId(tx, publicPlotId, { select: { id: true, stage: true } });
    if (!canViewPlot(user, plot)) return null;
    return findMemberCareOfferStatus(tx, plot, user.id);
  }, { isolationLevel: 'RepeatableRead' });
}

async function lockGarden (tx, id) {
  // Lock in the same order as stage changes and before touching any offer.
  const [plot] = await tx.$queryRaw`SELECT id, stage FROM "Plot" WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  return plot;
}

const submissionConflict = {
  kind: 'conflict',
  code: 'SUBMISSION_CONFLICT',
  message: 'This submission ID was already used for a different garden.',
};

export async function submitCareOffer (prisma, publicPlotId, user, { submissionId, previousOfferId }) {
  const garden = await findPlotByPublicId(prisma, publicPlotId, { select: { id: true } });
  if (!garden) return { kind: 'not_found' };
  const submission = {
    where: { userId_submissionId: { userId: user.id, submissionId } },
    select: { plotId: true },
  };

  try {
    return await prisma.$transaction(async tx => {
      const plot = await lockGarden(tx, garden.id);
      if (!canViewPlot(user, plot)) return { kind: 'not_found' };
      const existing = await tx.careOffer.findUnique(submission);
      if (existing && existing.plotId !== plot.id) return submissionConflict;

      const status = await findMemberCareOfferStatus(tx, plot, user.id);
      if (existing) return { kind: 'ok', status };
      validateCareOfferCreation(plot);
      if (status.isAssignedCarer) {
        return {
          kind: 'conflict',
          code: 'ALREADY_CARER',
          message: 'You are already an assigned carer for this garden.',
        };
      }

      // A duplicate with a different submission ID may be retried after the
      // original offer was resolved. Only re-offer against a seen decision.
      if (status.offer?.status === 'pending' || (status.offer?.id ?? null) !== previousOfferId) {
        return { kind: 'ok', status };
      }
      const offer = await tx.careOffer.create({
        data: {
          submissionId,
          plotId: plot.id,
          userId: user.id,
          // Transaction timestamps can precede an earlier writer after waiting on its lock.
          createdAt: new Date(Math.max(Date.now(), status.offer ? Date.parse(status.offer.createdAt) + 1 : 0)),
        },
        select: MEMBER_CARE_OFFER_SELECT,
      });
      return { kind: 'created', status: { ...status, canOffer: false, offer: formatMemberCareOffer(offer) } };
    });
  } catch (error) {
    // Different gardens have independent locks but share the account's submission IDs.
    if (error.code !== 'P2002') throw error;
    const winner = await prisma.careOffer.findUnique(submission);
    if (winner && winner.plotId !== garden.id) return submissionConflict;
    throw error;
  }
}

export async function withdrawCareOffer (prisma, publicPlotId, offerId, user) {
  const garden = await findPlotByPublicId(prisma, publicPlotId, { select: { id: true } });
  if (!garden) return { kind: 'not_found' };
  return prisma.$transaction(async tx => {
    const plot = await lockGarden(tx, garden.id);
    if (!canViewPlot(user, plot)) return { kind: 'not_found' };
    const where = { id: offerId, plotId: plot.id, userId: user.id };
    const { count } = await tx.careOffer.updateMany({
      where: { ...where, status: 'pending' },
      data: { status: 'withdrawn', withdrawnAt: new Date() },
    });
    if (!count) {
      const existing = await tx.careOffer.findFirst({ where, select: { status: true } });
      if (!existing) return { kind: 'not_found' };
      if (existing.status !== 'withdrawn') {
        return {
          kind: 'conflict',
          code: 'OFFER_ALREADY_REVIEWED',
          status: existing.status,
          message: notPendingMessage(existing.status),
        };
      }
    }
    return { kind: 'ok', status: await findMemberCareOfferStatus(tx, plot, user.id) };
  });
}

export async function findPendingCareOffers (prisma, { plotId, skip, take }) {
  let resolvedPlotId;
  if (plotId) {
    const plot = await findPlotByPublicId(prisma, plotId, { select: { id: true } });
    if (!plot) return [];
    resolvedPlotId = plot.id;
  }

  const offers = await prisma.careOffer.findMany({
    where: {
      status: 'pending',
      ...(resolvedPlotId && { plotId: resolvedPlotId }),
    },
    include: ADMIN_CARE_OFFER_INCLUDE,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    skip,
    take,
  });
  return offers.map(formatAdminCareOffer);
}

export async function findAdminCareOfferById (prisma, offerId) {
  const offer = await prisma.careOffer.findUnique({
    where: { id: offerId },
    include: ADMIN_CARE_OFFER_INCLUDE,
  });
  return offer ? formatAdminCareOffer(offer) : null;
}

export function reviewCareOffer (prisma, offerId, reviewerId, { decision }) {
  return prisma.$transaction(async tx => {
    const offer = await tx.careOffer.findUnique({
      where: { id: offerId },
      select: { plotId: true, userId: true },
    });
    if (!offer) return { kind: 'not_found' };
    const plot = await lockGarden(tx, offer.plotId);
    if (!plot) return { kind: 'not_found' };

    const confirm = decision === 'confirm';
    const { count } = await tx.careOffer.updateMany({
      where: { id: offerId, status: 'pending' },
      data: { status: confirm ? 'confirmed' : 'declined', reviewedById: reviewerId, reviewedAt: new Date() },
    });
    if (!count) {
      const latest = await tx.careOffer.findUnique({ where: { id: offerId }, select: { status: true } });
      if (!latest) return { kind: 'not_found' };
      return {
        kind: 'conflict',
        code: 'OFFER_NOT_PENDING',
        status: latest.status,
        message: notPendingMessage(latest.status),
      };
    }

    if (confirm) {
      const [member] = await tx.$queryRaw`SELECT banned, "emailVerified" FROM "User" WHERE id = ${offer.userId}::uuid FOR SHARE`;
      validateCareOfferConfirmation(plot, member);
      await createPlotCarers(tx, plot.id, [offer.userId], { skipDuplicates: true });
    }
    return { kind: 'ok', offer: await findAdminCareOfferById(tx, offerId) };
  });
}
