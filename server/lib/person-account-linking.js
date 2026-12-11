function normalizeEmail (email) {
  const trimmed = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return trimmed || null;
}

function fullNameForUser (user) {
  const combined = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return combined || user.name?.trim() || null;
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

export async function isInvitePersonAvailable (adapter, invite) {
  if (!invite?.personId) return true;
  const target = await adapter.findOne({ model: 'person', where: [{ field: 'id', value: invite.personId }] });
  return Boolean(target && target.userId === null);
}

async function claimCandidate (adapter, candidate, user, { outcome, backfillEmail = false, logger } = {}) {
  if (candidate.userId === user.id) {
    return { outcome: 'already_linked', personId: candidate.id };
  }
  if (candidate.userId !== null) {
    logger?.warn?.('Skipped automatic person linking because matching person is already linked.', { userId: user.id, personId: candidate.id, outcome: 'conflict' });
    return { outcome: 'conflict', personId: null };
  }
  const count = await adapter.updateMany({
    model: 'person',
    where: [
      { field: 'id', value: candidate.id },
      { field: 'userId', value: null },
    ],
    update: buildLinkPatch(candidate, user, { backfillEmail }),
  });
  if (count === 1) return { outcome, personId: candidate.id };

  logger?.warn?.('Skipped automatic person linking after concurrent update.', { userId: user.id, personId: candidate.id, outcome: 'conflict' });
  return { outcome: 'conflict', personId: null };
}

export async function resolvePersonForVerifiedUser (adapter, user, { invitePersonId, logger } = {}) {
  if (!user?.id || !user.emailVerified) {
    return { outcome: 'unverified', personId: null };
  }

  const existing = await adapter.findOne({
    model: 'person',
    where: [{ field: 'userId', value: user.id }],
  });
  if (existing) {
    return { outcome: 'already_linked', personId: existing.id };
  }

  let targetPersonId = invitePersonId ?? null;
  if (!targetPersonId) {
    const acceptedInvite = await adapter.findOne({
      model: 'invite',
      where: [
        { field: 'acceptedById', value: user.id },
        { field: 'personId', operator: 'ne', value: null },
      ],
    });
    targetPersonId = acceptedInvite?.personId ?? null;
  }

  if (targetPersonId) {
    const target = await adapter.findOne({
      model: 'person',
      where: [{ field: 'id', value: targetPersonId }],
    });
    if (target) {
      return claimCandidate(adapter, target, user, {
        outcome: 'linked_via_invite',
        backfillEmail: true,
        logger,
      });
    }
  }

  const email = normalizeEmail(user.email);
  if (email) {
    const matches = await adapter.findMany({
      model: 'person',
      where: [{ field: 'email', value: email }],
      limit: 2,
    });
    if (matches.length > 1) {
      logger?.warn?.('Skipped automatic person linking due to multiple matching person records.', { userId: user.id, matchCount: matches.length, outcome: 'ambiguous' });
      return { outcome: 'ambiguous', personId: null };
    }
    if (matches.length === 1) {
      return claimCandidate(adapter, matches[0], user, {
        outcome: 'linked_via_email',
        backfillEmail: false,
        logger,
      });
    }
  }

  const created = await adapter.create({
    model: 'person',
    data: {
      userId: user.id,
      firstName: user.firstName?.trim() || null,
      lastName: user.lastName?.trim() || null,
      name: fullNameForUser(user),
      email,
    },
  });
  return { outcome: 'created', personId: created.id };
}
