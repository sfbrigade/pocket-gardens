import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { assetKey } from '#lib/assets.js';
import { canViewSensitiveMaintenance, PUBLIC_MAINTENANCE_WHERE } from '#lib/maintenance-policy.js';
import s3 from '#lib/s3.js';

export default async function (fastify, opts) {
  fastify.get('/*',
    {
      schema: {
        description: 'Redirects to a signed url for the specified asset in storage',
      }
    },
    async function (request, reply) {
      const { '*': assetPath } = request.params;
      const parts = assetPath.split('/');
      const [table, id, , file] = parts;
      if (table === '_uploads') return reply.header('Cache-Control', 'private, no-store').code(StatusCodes.NOT_FOUND).send();

      // Storage cleanup can fail after a save. Only sign photos still attached to a live record.
      const checkPhoto = table === 'users' || table === 'plant_photos' || table === 'maintenance_record_photos';
      if (checkPhoto) reply.header('Cache-Control', 'private, no-store');
      if (parts.includes('..') || parts.includes('.') || assetPath.includes('\\')) return reply.code(StatusCodes.NOT_FOUND).send();
      if (checkPhoto) {
        const field = table === 'users' ? 'image' : 'file';
        if (!z.regexes.guid.test(id) || assetKey(table, id, field, file) !== assetPath) {
          return reply.code(StatusCodes.NOT_FOUND).send();
        }
        let owner;
        if (table === 'users') {
          owner = await fastify.prisma.user.findUnique({ where: { id, image: file }, select: { id: true } });
        } else if (table === 'plant_photos') {
          owner = await fastify.prisma.plantPhoto.findUnique({ where: { id, file }, select: { id: true } });
        } else {
          owner = await fastify.prisma.maintenanceRecordPhoto.findFirst({
            where: { id, file, pendingRemovalAt: null, maintenanceRecord: canViewSensitiveMaintenance(request.user) ? { deletedAt: null } : PUBLIC_MAINTENANCE_WHERE },
            select: { id: true },
          });
        }
        if (owner?.id !== id) return reply.code(StatusCodes.NOT_FOUND).send();
      }
      const url = await s3.getSignedAssetUrl(assetPath, 900);
      if (!checkPhoto) reply.header('Cache-Control', 'public, max-age=845');
      return reply.redirect(url);
    });
}
