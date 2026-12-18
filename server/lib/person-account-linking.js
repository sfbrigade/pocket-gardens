function normalizeEmail (email) {
  const trimmed = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return trimmed || null;
}

function buildLinkPatch (person, user) {
  const patch = { userId: user.id };
  if (!person.firstName?.trim() && user.firstName?.trim()) patch.firstName = user.firstName.trim();
  if (!person.lastName?.trim() && user.lastName?.trim()) patch.lastName = user.lastName.trim();
  return patch;
}

async function claimCandidate (tx, candidate, user, { logger } = {}) {
  if (candidate.userId !== null) {
    logger?.warn?.('Skipped automatic person linking because matching person is already linked.', { userId: user.id, personId: candidate.id, outcome: 'conflict' });
    return { outcome: 'conflict', personId: null };
  }
  const { count } = await tx.person.updateMany({
    where: { id: candidate.id, userId: null },
    data: buildLinkPatch(candidate, user),
  });
  if (count === 1) return { outcome: 'linked_via_email', personId: candidate.id };

  logger?.warn?.('Skipped automatic person linking after concurrent update.', { userId: user.id, personId: candidate.id, outcome: 'conflict' });
  return { outcome: 'conflict', personId: null };
}

export async function resolvePersonForVerifiedUser (tx, user, { logger } = {}) {
  if (!user?.id || !user.emailVerified) {
    return { outcome: 'unverified', personId: null };
  }

  const existing = await tx.person.findUnique({
    where: { userId: user.id },
  });
  if (existing) {
    return { outcome: 'already_linked', personId: existing.id };
  }

  const email = normalizeEmail(user.email);
  if (email) {
    const matches = await tx.person.findMany({
      where: { email },
      take: 2,
    });
    if (matches.length > 1) {
      logger?.warn?.('Skipped automatic person linking due to multiple matching person records.', { userId: user.id, matchCount: matches.length, outcome: 'ambiguous' });
      return { outcome: 'ambiguous', personId: null };
    }
    if (matches.length === 1) {
      return claimCandidate(tx, matches[0], user, { logger });
    }
  }

  const created = await tx.person.create({
    data: {
      userId: user.id,
      firstName: user.firstName?.trim() || null,
      lastName: user.lastName?.trim() || null,
      email,
    },
  });
  return { outcome: 'created', personId: created.id };
}
