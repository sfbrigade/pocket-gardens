import { jsonFingerprint } from '#lib/json-fingerprint.js';
import { plotDetailInclude } from '#models/plot.js';

export function submissionFingerprint (body, fields) {
  const normalized = {
    ...body,
    Latitude: fields.latitude,
    Longitude: fields.longitude,
    'Map Coordinates': fields.mapCoordinates,
    stage: fields.stage,
    permissionStatus: fields.permissionStatus,
  };
  // Retries must match submissions saved before pin confirmation was recorded.
  if (normalized.locationConfirmed === true) delete normalized.locationConfirmed;
  delete normalized.submissionId;
  if (body.carerUserIds?.length) normalized.carerUserIds = [...body.carerUserIds].sort();
  else delete normalized.carerUserIds;
  return jsonFingerprint(normalized);
}

export function findSubmission (prisma, submissionId) {
  if (!submissionId) return null;
  return prisma.plot.findUnique({ where: { submissionId }, include: plotDetailInclude() });
}
