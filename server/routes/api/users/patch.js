import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { replaceAsset } from '#lib/assets.js';
import { UserResponseSchema, UserUpdateSchema, formatUser } from '#models/user.js';

export default async function (fastify, opts) {
  fastify.patch('/:id',
    {
      schema: {
        description: 'Updates a User object by id.',
        params: z.object({
          id: z.string().uuid()
        }),
        body: UserUpdateSchema,
        response: {
          [StatusCodes.OK]: UserResponseSchema,
          [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
          [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        },
      },
      onRequest: fastify.requireUser,
    },
    async function (request, reply) {
      const { id } = request.params;
      let data = await fastify.prisma.user.findUnique({
        where: { id },
      });
      if (!data) {
        return reply.code(StatusCodes.NOT_FOUND).send();
      }
      if (data.id !== request.user.id && !request.user.isAdmin) {
        return reply.code(StatusCodes.FORBIDDEN).send();
      }
      const { firstName, lastName, picture } = request.body;
      const updates = {};
      if (firstName !== undefined && firstName !== data.firstName) updates.firstName = firstName;
      if (lastName !== undefined && lastName !== data.lastName) updates.lastName = lastName;
      if (firstName !== undefined || lastName !== undefined) {
        const name = `${firstName ?? data.firstName} ${lastName ?? data.lastName}`;
        if (name !== data.name) updates.name = name;
      }
      const previousPicture = data.picture;
      if (picture !== undefined && picture !== previousPicture) updates.picture = picture;

      if (Object.keys(updates).length) {
        await fastify.prisma.$transaction(async (tx) => {
          data = await tx.user.update({ where: { id }, data: updates });
          if ('picture' in updates) {
            await replaceAsset({ table: 'users', id: data.id, attribute: 'picture', previousFile: previousPicture, newFile: picture, field: 'picture' });
          }
        });
      }
      return reply.send(formatUser(data));
    });
}
