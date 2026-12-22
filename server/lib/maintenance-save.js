import { StatusCodes } from 'http-status-codes';
import { jsonFingerprint } from '#lib/json-fingerprint.js';
import { formatMaintenanceRecord, MAINTENANCE_RECORD_SELECT } from '#models/maintenance-record.js';

export const maintenanceFingerprint = jsonFingerprint;

export async function replayMaintenanceCreate (prisma, body, reply, viewer) {
  const row = await prisma.maintenanceRecord.findUnique({
    where: { submissionId: body.submissionId },
    select: { ...MAINTENANCE_RECORD_SELECT, deletedAt: true, submissionFingerprint: true },
  });
  if (!row) return false;
  if (row.deletedAt) reply.code(StatusCodes.GONE).send({ message: 'This update was deleted. It will not be recreated.' });
  else if (row.submissionFingerprint !== maintenanceFingerprint(body)) reply.code(StatusCodes.CONFLICT).send({ message: 'This draft was saved with different values. Review the garden history before starting another update.' });
  else reply.code(StatusCodes.OK).send(formatMaintenanceRecord(row, viewer));
  return true;
}
