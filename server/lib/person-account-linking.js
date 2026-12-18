export async function resolvePersonForVerifiedUser (tx, userId, logger) {
  // Claim the work once across concurrent sign-ins. Rolling back a failed
  // transaction restores the flag, but an intentional conflict stays resolved.
  const [user] = await tx.user.updateManyAndReturn({
    where: { id: userId, emailVerified: true, banned: false, personLinkPending: true },
    data: { personLinkPending: false },
    select: { email: true, firstName: true, lastName: true },
  });
  if (!user || await tx.person.findUnique({ where: { userId } })) return;

  const email = user.email.trim().toLowerCase();
  const firstName = user.firstName.trim() || null;
  const lastName = user.lastName.trim() || null;
  const matches = await tx.person.findMany({ where: { email }, take: 2 });
  if (matches.length > 1) {
    logger.warn('Skipped automatic person linking due to multiple matching person records.', { userId });
    return;
  }
  const [person] = matches;
  if (!person) {
    await tx.person.create({ data: { userId, firstName, lastName, email } });
    return;
  }

  const { count } = await tx.person.updateMany({
    where: { id: person.id, email, userId: null },
    data: {
      userId,
      ...(!person.firstName?.trim() && { firstName }),
      ...(!person.lastName?.trim() && { lastName }),
    },
  });
  if (!count) logger.warn('Skipped automatic person linking because the matching person changed or is already linked.', { userId, personId: person.id });
}
