function normalizeEmail (email) {
  const trimmed = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return trimmed || null;
}

function fullNameForUser (user) {
  const combined = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return combined || user.name?.trim() || null;
}

function isUniqueUserIdViolation (error) {
  return error?.code === 'P2002';
}

function buildLinkPatch (person, user, { backfillEmail = false } = {}) {
  const patch = { userId: user.id };
  const email = normalizeEmail(user.email);
  const fullName = fullNameForUser(user);
  if (backfillEmail && !person.email?.trim() && email) patch.email = email;
  if (!person.firstName?.trim() && user.firstName?.trim()) patch.firstName = user.firstName.trim();
  if (!person.lastName?.trim() && user.lastName?.trim()) patch.lastName = user.lastName.trim();
  if (!person.name?.trim() && fullName) patch.name = fullName;
  return patch;
}

export function prismaStore (prisma) {
  return {
    findPersonByUserId: (userId) => prisma.person.findUnique({ where: { userId } }),
    findPersonById: (id) => prisma.person.findUnique({ where: { id } }),
    findPeopleByEmail: (email) => prisma.person.findMany({ where: { email }, take: 2 }),
    findAcceptedPersonInvite: (userId) => prisma.invite.findFirst({
      where: { acceptedById: userId, personId: { not: null } },
      select: { personId: true },
      orderBy: { acceptedAt: 'desc' },
    }),
    claimUnlinkedPerson: async (id, data) => {
      const { count } = await prisma.person.updateMany({ where: { id, userId: null }, data });
      return count === 1;
    },
    createPerson: (data) => prisma.person.create({ data }),
  };
}

export function adapterStore (adapter) {
  return {
    findPersonByUserId: (userId) => adapter.findOne({
      model: 'person',
      where: [{ field: 'userId', value: userId }],
    }),
    findPersonById: (id) => adapter.findOne({
      model: 'person',
      where: [{ field: 'id', value: id }],
    }),
    findPeopleByEmail: (email) => adapter.findMany({
      model: 'person',
      where: [{ field: 'email', value: email }],
      limit: 2,
    }),
    findAcceptedPersonInvite: (userId) => adapter.findOne({
      model: 'invite',
      where: [
        { field: 'acceptedById', value: userId },
        { field: 'personId', operator: 'ne', value: null },
      ],
    }),
    claimUnlinkedPerson: async (id, data) => {
      const count = await adapter.updateMany({
        model: 'person',
        where: [
          { field: 'id', value: id },
          { field: 'userId', value: null },
        ],
        update: data,
      });
      return count === 1;
    },
    createPerson: (data) => adapter.create({
      model: 'person',
      data,
    }),
  };
}

async function claimCandidate (store, candidate, user, { outcome, backfillEmail = false, logger } = {}) {
  if (candidate.userId === user.id) {
    return { outcome: 'already_linked', personId: candidate.id };
  }
  if (candidate.userId !== null) {
    logger?.warn?.('Skipped automatic person linking because matching person is already linked.', { userId: user.id, personId: candidate.id, outcome: 'conflict' });
    return { outcome: 'conflict', personId: null };
  }
  const patch = buildLinkPatch(candidate, user, { backfillEmail });
  let claimed = false;
  try {
    claimed = await store.claimUnlinkedPerson(candidate.id, patch);
  } catch (error) {
    if (!isUniqueUserIdViolation(error)) throw error;
  }
  if (claimed) return { outcome, personId: candidate.id };

  const alreadyLinked = await store.findPersonByUserId(user.id);
  if (alreadyLinked) return { outcome: 'already_linked', personId: alreadyLinked.id };

  logger?.warn?.('Skipped automatic person linking after concurrent update.', { userId: user.id, personId: candidate.id, outcome: 'conflict' });
  return { outcome: 'conflict', personId: null };
}

export async function resolvePersonForVerifiedUser (store, user, { invitePersonId, logger } = {}) {
  if (!user?.id || !user.emailVerified) {
    return { outcome: 'unverified', personId: null };
  }

  const existing = await store.findPersonByUserId(user.id);
  if (existing) {
    return { outcome: 'already_linked', personId: existing.id };
  }

  let targetPersonId = invitePersonId ?? null;
  if (!targetPersonId) {
    const acceptedInvite = await store.findAcceptedPersonInvite(user.id);
    targetPersonId = acceptedInvite?.personId ?? null;
  }

  if (targetPersonId) {
    const target = await store.findPersonById(targetPersonId);
    if (target) {
      return claimCandidate(store, target, user, {
        outcome: 'linked_via_invite',
        backfillEmail: true,
        logger,
      });
    }
  }

  const email = normalizeEmail(user.email);
  if (email) {
    const matches = await store.findPeopleByEmail(email);
    if (matches.length > 1) {
      logger?.warn?.('Skipped automatic person linking due to multiple matching person records.', { userId: user.id, matchCount: matches.length, outcome: 'ambiguous' });
      return { outcome: 'ambiguous', personId: null };
    }
    if (matches.length === 1) {
      return claimCandidate(store, matches[0], user, {
        outcome: 'linked_via_email',
        backfillEmail: false,
        logger,
      });
    }
  }

  try {
    const created = await store.createPerson({
      userId: user.id,
      firstName: user.firstName?.trim() || null,
      lastName: user.lastName?.trim() || null,
      name: fullNameForUser(user),
      email,
    });
    return { outcome: 'created', personId: created.id };
  } catch (error) {
    if (!isUniqueUserIdViolation(error)) throw error;
    const alreadyLinked = await store.findPersonByUserId(user.id);
    if (alreadyLinked) return { outcome: 'already_linked', personId: alreadyLinked.id };
    throw error;
  }
}
