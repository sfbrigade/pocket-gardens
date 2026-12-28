import { visiblePlotWhere, visibleMaintenancePlotWhere } from '#lib/plot-lifecycle.js';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { assetKey } from '#lib/assets.js';
import { maintenanceDetailsWhere } from '#lib/maintenance-policy.js';
import { photoVariant } from '#lib/photo-variants.js';
import s3 from '#lib/s3.js';

// Expire cached redirects before their 15-minute storage signatures.
const PUBLIC_CACHE = 'public, max-age=845';
const PRIVATE_CACHE = 'private, no-store';

export default async function (fastify, opts) {
  fastify.get('/*',
    {
      schema: {
        description: 'Redirects to a signed storage URL. Garden, plant and visit photos support WebP previews at widths of 160 or 640 pixels. Other widths return the original.',
        querystring: z.object({ w: z.string().optional() }),
      }
    },
    async function (request, reply) {
      const { '*': assetPath } = request.params;
      const parts = assetPath.split('/');
      const [table, id, , file] = parts;
      reply.header('Cache-Control', PRIVATE_CACHE);
      if (table === '_uploads' || table === '_variants') return reply.code(StatusCodes.NOT_FOUND).send();

      // Storage cleanup can fail after a save. Only sign photos still attached to a live record.
      const checkPhoto = table === 'users' || table === 'plot_photos' || table === 'plant_photos' || table === 'maintenance_record_photos';
      if (parts.includes('..') || parts.includes('.') || assetPath.includes('\\')) return reply.code(StatusCodes.NOT_FOUND).send();
      if (checkPhoto) {
        const field = table === 'users' ? 'image' : 'file';
        if (!z.regexes.guid.test(id) || assetKey(table, id, field, file) !== assetPath) {
          return reply.code(StatusCodes.NOT_FOUND).send();
        }
        let owner;
        if (table === 'users') {
          owner = await fastify.prisma.user.findUnique({ where: { id, image: file }, select: { id: true } });
        } else if (table === 'plot_photos') {
          owner = await fastify.prisma.plotPhoto.findFirst({
            where: { id, file, plot: visiblePlotWhere(request.user) },
            select: { id: true },
          });
        } else if (table === 'plant_photos') {
          owner = await fastify.prisma.plantPhoto.findUnique({ where: { id, file }, select: { id: true } });
        } else {
          owner = await fastify.prisma.maintenanceRecordPhoto.findFirst({
            where: { id, file, pendingRemovalAt: null, maintenanceRecord: { ...maintenanceDetailsWhere(request.user), ...visibleMaintenancePlotWhere(request.user) } },
            select: { id: true },
          });
        }
        if (owner?.id !== id) return reply.code(StatusCodes.NOT_FOUND).send();
      }
      // An attached photo can be removed or restricted before its signed URL expires.
      const key = checkPhoto ? await photoVariant(assetPath, Number(request.query.w), request.log) : assetPath;
      const url = await s3.getSignedAssetUrl(key, 900, { cacheControl: checkPhoto ? PRIVATE_CACHE : undefined });
      if (!checkPhoto) reply.header('Cache-Control', PUBLIC_CACHE);
      return reply.redirect(url);
    });
}
