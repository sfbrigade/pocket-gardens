export function transactionRolledBack (error) {
  // Prisma also uses P2028 for ambiguous transaction errors. An expired commit
  // carries a timeout and closes the transaction before the database can commit.
  return error.code === 'P2034' ||
    (error.code === 'P2028' && error.meta?.operation === 'commit' && Number.isFinite(error.meta?.timeout));
}
