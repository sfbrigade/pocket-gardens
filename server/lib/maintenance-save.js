import { jsonFingerprint } from '#lib/json-fingerprint.js';
import { formatMaintenanceRecord, MAINTENANCE_RECORD_SELECT } from '#models/maintenance-record.js';

export function transactionRolledBack (error) {
  // Prisma also uses P2028 for ambiguous transaction errors. An expired commit
  // carries a timeout and closes the transaction before the database can commit.
  return error.code === 'P2034' ||
    (error.code === 'P2028' && error.meta?.operation === 'commit' && Number.isFinite(error.meta?.timeout));
}

export const maintenanceFingerprint = jsonFingerprint;

export async function replayMaintenanceCreate (prisma, body, reply) {
  const row = await prisma.maintenanceRecord.findUnique({
    where: { submissionId: body.submissionId },
    select: { ...MAINTENANCE_RECORD_SELECT, deletedAt: true, submissionFingerprint: true },
  });
  if (!row) return false;
  if (row.deletedAt) reply.code(410).send({ message: 'This update was deleted. It will not be recreated.' });
  else if (row.submissionFingerprint !== maintenanceFingerprint(body)) reply.code(409).send({ message: 'This draft was saved with different values. Review the garden history before starting another update.' });
  else reply.code(200).send(formatMaintenanceRecord(row));
  return true;
}
