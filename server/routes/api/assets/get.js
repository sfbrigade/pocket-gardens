import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { isSafeAssetFilename } from '#lib/assets.js';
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
      if (parts[0] === 'users') {
        reply.header('Cache-Control', 'private, no-store');
        const [, id, attribute, file] = parts;
        if (parts.length !== 4 || !z.regexes.guid.test(id) || attribute !== 'image' || !isSafeAssetFilename(file)) {
          return reply.code(StatusCodes.NOT_FOUND).send();
        }
        const user = await fastify.prisma.user.findUnique({ where: { id, image: file }, select: { id: true } });
        if (!user || user.id !== id) return reply.code(StatusCodes.NOT_FOUND).send();
        return reply.redirect(await s3.getSignedAssetUrl(assetPath, 900));
      }
      if (parts.includes('..') || assetPath.includes('\\')) return reply.code(StatusCodes.NOT_FOUND).send();
      const [table, id, attribute, file] = parts;
      if (table === '_uploads') return reply.header('Cache-Control', 'private, no-store').code(StatusCodes.NOT_FOUND).send();

      // Storage cleanup can fail after a save. Only sign photos still attached to a live record.
      const checkPhoto = table === 'plant_photos' || table === 'maintenance_record_photos';
      if (checkPhoto) {
        reply.header('Cache-Control', 'private, no-store');
        if (parts.length !== 4 || !z.regexes.guid.test(id) || attribute !== 'file' || !file) return reply.code(StatusCodes.NOT_FOUND).send();
        const photo = table === 'plant_photos'
          ? await fastify.prisma.plantPhoto.findUnique({ where: { id, file }, select: { id: true } })
          : await fastify.prisma.maintenanceRecordPhoto.findFirst({
            where: { id, file, pendingRemovalAt: null, maintenanceRecord: { deletedAt: null } },
            select: { id: true },
          });
        if (!photo) return reply.code(StatusCodes.NOT_FOUND).send();
      }
      const url = await s3.getSignedAssetUrl(assetPath, 900);
      if (!checkPhoto) reply.header('Cache-Control', 'public, max-age=845');
      return reply.redirect(url);
    });
}
