import { StatusCodes } from 'http-status-codes';
import { jsonFingerprint } from '#lib/json-fingerprint.js';
import { formatMaintenanceRecord, maintenanceRecordSelect } from '#models/maintenance-record.js';

export const maintenanceFingerprint = jsonFingerprint;

export async function replayMaintenanceCreate (prisma, { body, user }, reply) {
  const row = await prisma.maintenanceRecord.findUnique({
    where: { submissionId: body.submissionId },
    select: { ...maintenanceRecordSelect(user), deletedAt: true, submissionFingerprint: true },
  });
  if (!row) return false;
  if (!user?.isActive && row.plot?.stage === 'archived') reply.code(StatusCodes.NOT_FOUND).send();
  else if (row.deletedAt) reply.code(StatusCodes.GONE).send({ message: 'This update was deleted. It will not be recreated.' });
  else if (row.submissionFingerprint !== maintenanceFingerprint(body)) reply.code(StatusCodes.CONFLICT).send({ message: 'This draft was saved with different values. Review the garden history before starting another update.' });
  else reply.code(StatusCodes.OK).send(formatMaintenanceRecord(row, user));
  return true;
}
