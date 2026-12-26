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

export const CareOfferStatusSchema = z.enum(CARE_OFFER_STATUSES);

export const CareOfferCreateSchema = z.strictObject({
  submissionId: z.uuid(),
});

export const CareOfferReviewSchema = z.strictObject({
  decision: z.enum(['confirm', 'decline']),
});

export const AdminCareOfferListQuerySchema = z.strictObject({
  plotId: z.string().min(1).optional(),
  ...offsetPaginationFields({ defaultPageSize: 25 }),
});

export const MemberCareOfferSchema = z.strictObject({
  id: z.uuid(),
  status: CareOfferStatusSchema,
  createdAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
  withdrawnAt: z.iso.datetime().nullable(),
});

export const MemberCareOfferStatusSchema = z.strictObject({
  plotId: z.uuid(),
  isAssignedCarer: z.boolean(),
  canOffer: z.boolean(),
  offer: MemberCareOfferSchema.nullable(),
});

export const AdminCareOfferSchema = z.strictObject({
  id: z.uuid(),
  status: CareOfferStatusSchema,
  createdAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
  withdrawnAt: z.iso.datetime().nullable(),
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

export function formatMemberCareOffer (offer) {
  if (!offer) return null;
  return {
    id: offer.id,
    status: offer.status,
    createdAt: offer.createdAt.toISOString(),
    reviewedAt: offer.reviewedAt ? offer.reviewedAt.toISOString() : null,
    withdrawnAt: offer.withdrawnAt ? offer.withdrawnAt.toISOString() : null,
  };
}

export function formatAdminCareOffer (offer) {
  const blockReason = offer.status === 'pending' ? confirmationBlockReason(offer.plot, offer.user) : null;
  return {
    id: offer.id,
    status: offer.status,
    createdAt: offer.createdAt.toISOString(),
    reviewedAt: offer.reviewedAt ? offer.reviewedAt.toISOString() : null,
    withdrawnAt: offer.withdrawnAt ? offer.withdrawnAt.toISOString() : null,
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

export async function isUserAssignedCarer (client, plotId, userId) {
  const assignment = await client.plotAssignedVolunteer.findFirst({
    where: { plotId, person: { userId } },
    select: { personId: true },
  });
  return Boolean(assignment);
}

export async function findMemberCareOfferStatus (client, plot, userId) {
  const [isAssignedCarer, latestOffer] = await Promise.all([
    isUserAssignedCarer(client, plot.id, userId),
    client.careOffer.findFirst({
      where: { plotId: plot.id, userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: MEMBER_CARE_OFFER_SELECT,
    }),
  ]);
  return {
    plotId: plot.id,
    isAssignedCarer,
    canOffer: canSubmitCareOffer(plot, { isAssignedCarer, latestOffer }),
    offer: formatMemberCareOffer(latestOffer),
  };
}

export async function getMemberCareOfferStatus (prisma, publicPlotId, user) {
  const plot = await findPlotByPublicId(prisma, publicPlotId, { select: { id: true, stage: true } });
  if (!canViewPlot(user, plot)) return null;
  return findMemberCareOfferStatus(prisma, plot, user.id);
}

export async function submitCareOffer (prisma, publicPlotId, user, { submissionId }) {
  const plot = await findPlotByPublicId(prisma, publicPlotId, { select: { id: true, stage: true } });
  if (!canViewPlot(user, plot)) return { kind: 'not_found' };

  const existingBySubmission = await prisma.careOffer.findUnique({
    where: { userId_submissionId: { userId: user.id, submissionId } },
    select: { id: true, plotId: true },
  });
  if (existingBySubmission) {
    if (existingBySubmission.plotId !== plot.id) {
      return {
        kind: 'conflict',
        code: 'SUBMISSION_CONFLICT',
        message: 'This submission ID was already used for a different garden.',
      };
    }
    return { kind: 'ok', status: await findMemberCareOfferStatus(prisma, plot, user.id) };
  }

  try {
    return await prisma.$transaction(async (tx) => {
      // Serialize with staff confirmations and stage transitions on the same garden.
      const [locked] = await tx.$queryRaw`
        SELECT id, stage
        FROM "Plot"
        WHERE id = ${plot.id}::uuid
        FOR NO KEY UPDATE
      `;
      if (!canViewPlot(user, locked)) return { kind: 'not_found' };

      const rechecked = await tx.careOffer.findUnique({
        where: { userId_submissionId: { userId: user.id, submissionId } },
        select: { id: true, plotId: true },
      });
      if (rechecked) {
        if (rechecked.plotId !== locked.id) {
          return {
            kind: 'conflict',
            code: 'SUBMISSION_CONFLICT',
            message: 'This submission ID was already used for a different garden.',
          };
        }
        return { kind: 'ok', status: await findMemberCareOfferStatus(tx, locked, user.id) };
      }

      validateCareOfferCreation(locked);

      if (await isUserAssignedCarer(tx, locked.id, user.id)) {
        return {
          kind: 'conflict',
          code: 'ALREADY_CARER',
          message: 'You are already an assigned carer for this garden.',
        };
      }

      const pending = await tx.careOffer.findFirst({
        where: { plotId: locked.id, userId: user.id, status: 'pending' },
        select: { id: true },
      });
      if (pending) {
        return { kind: 'ok', status: await findMemberCareOfferStatus(tx, locked, user.id) };
      }

      await tx.careOffer.create({
        data: {
          submissionId,
          plotId: locked.id,
          userId: user.id,
          status: 'pending',
        },
      });
      return { kind: 'created', status: await findMemberCareOfferStatus(tx, locked, user.id) };
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      const winner = await prisma.careOffer.findUnique({
        where: { userId_submissionId: { userId: user.id, submissionId } },
        select: { id: true, plotId: true },
      });
      if (winner) {
        if (winner.plotId !== plot.id) {
          return {
            kind: 'conflict',
            code: 'SUBMISSION_CONFLICT',
            message: 'This submission ID was already used for a different garden.',
          };
        }
        const currentPlot = await prisma.plot.findUnique({ where: { id: plot.id }, select: { id: true, stage: true } });
        if (!canViewPlot(user, currentPlot)) return { kind: 'not_found' };
        return { kind: 'ok', status: await findMemberCareOfferStatus(prisma, currentPlot, user.id) };
      }
      const pending = await prisma.careOffer.findFirst({
        where: { plotId: plot.id, userId: user.id, status: 'pending' },
        select: { id: true },
      });
      if (pending) {
        const currentPlot = await prisma.plot.findUnique({ where: { id: plot.id }, select: { id: true, stage: true } });
        if (!canViewPlot(user, currentPlot)) return { kind: 'not_found' };
        return { kind: 'ok', status: await findMemberCareOfferStatus(prisma, currentPlot, user.id) };
      }
    }
    throw error;
  }
}

export async function withdrawCareOffer (prisma, publicPlotId, offerId, user) {
  const plot = await findPlotByPublicId(prisma, publicPlotId, { select: { id: true, stage: true } });
  if (!canViewPlot(user, plot)) return { kind: 'not_found' };

  return prisma.$transaction(async (tx) => {
    const [updated] = await tx.careOffer.updateManyAndReturn({
      where: { id: offerId, plotId: plot.id, userId: user.id, status: 'pending' },
      data: { status: 'withdrawn', withdrawnAt: new Date() },
      select: { id: true },
    });
    if (updated) {
      return { kind: 'ok', status: await findMemberCareOfferStatus(tx, plot, user.id) };
    }

    const existing = await tx.careOffer.findFirst({
      where: { id: offerId, plotId: plot.id, userId: user.id },
      select: { id: true, status: true },
    });
    if (!existing) return { kind: 'not_found' };
    if (existing.status === 'withdrawn') {
      return { kind: 'ok', status: await findMemberCareOfferStatus(tx, plot, user.id) };
    }
    return {
      kind: 'conflict',
      code: 'OFFER_ALREADY_REVIEWED',
      status: existing.status,
      message: existing.status === 'confirmed'
        ? 'This care offer has already been confirmed by staff.'
        : 'This care offer has already been declined by staff.',
    };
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

export async function reviewCareOffer (prisma, offerId, reviewerId, { decision }) {
  return prisma.$transaction(async (tx) => {
    const offer = await tx.careOffer.findUnique({
      where: { id: offerId },
      select: { id: true, plotId: true, userId: true, status: true },
    });
    if (!offer) return { kind: 'not_found' };

    if (decision === 'decline') {
      const { count } = await tx.careOffer.updateMany({
        where: { id: offer.id, status: 'pending' },
        data: { status: 'declined', reviewedById: reviewerId, reviewedAt: new Date() },
      });
      if (count === 0) {
        const latest = await tx.careOffer.findUnique({ where: { id: offer.id }, select: { status: true } });
        if (!latest) return { kind: 'not_found' };
        return {
          kind: 'conflict',
          code: 'OFFER_NOT_PENDING',
          status: latest.status,
          message: notPendingMessage(latest.status),
        };
      }
      const saved = await tx.careOffer.findUniqueOrThrow({
        where: { id: offer.id },
        include: ADMIN_CARE_OFFER_INCLUDE,
      });
      return { kind: 'ok', offer: formatAdminCareOffer(saved) };
    }

    // Lock the garden before validating and writing carer assignments so
    // concurrent submissions or archive transitions serialize cleanly.
    const [lockedPlot] = await tx.$queryRaw`
      SELECT id, stage
      FROM "Plot"
      WHERE id = ${offer.plotId}::uuid
      FOR NO KEY UPDATE
    `;
    if (!lockedPlot) return { kind: 'not_found' };

    const current = await tx.careOffer.findUnique({
      where: { id: offer.id },
      select: {
        id: true,
        plotId: true,
        userId: true,
        status: true,
        user: { select: { id: true, banned: true, emailVerified: true } },
      },
    });
    if (!current) return { kind: 'not_found' };
    if (current.status !== 'pending') {
      return {
        kind: 'conflict',
        code: 'OFFER_NOT_PENDING',
        status: current.status,
        message: notPendingMessage(current.status),
      };
    }

    validateCareOfferConfirmation(lockedPlot, current.user);

    const { count } = await tx.careOffer.updateMany({
      where: { id: current.id, status: 'pending' },
      data: { status: 'confirmed', reviewedById: reviewerId, reviewedAt: new Date() },
    });
    if (count === 0) {
      const latest = await tx.careOffer.findUnique({ where: { id: current.id }, select: { status: true } });
      if (!latest) return { kind: 'not_found' };
      return {
        kind: 'conflict',
        code: 'OFFER_NOT_PENDING',
        status: latest.status,
        message: notPendingMessage(latest.status),
      };
    }

    await createPlotCarers(tx, lockedPlot.id, [current.userId], { skipDuplicates: true });

    const saved = await tx.careOffer.findUniqueOrThrow({
      where: { id: current.id },
      include: ADMIN_CARE_OFFER_INCLUDE,
    });
    return { kind: 'ok', offer: formatAdminCareOffer(saved) };
  });
}
