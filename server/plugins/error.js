import fp from 'fastify-plugin';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { ValidationError } from '#lib/validation-error.js';

export default fp(async (fastify) => {
  fastify.decorate('ValidationErrorSchema', z.object({
    statusCode: z.number(),
    errors: z.array(z.object({
      path: z.string(),
      message: z.string()
    })),
  }));
  fastify.setErrorHandler(function (error, request, reply) {
    const errors = error instanceof ValidationError
      ? [{ path: error.path, message: error.message }]
      : error.validation?.map(({ params: { issue } }) => ({
        path: issue.path[0] ?? 'body',
        message: issue.message,
      }));
    if (errors) {
      const statusCode = StatusCodes.UNPROCESSABLE_ENTITY;
      return reply.status(statusCode).send({ statusCode, errors });
    }
    // re-throw error to be handled by Fastify
    if (process.env.NODE_ENV !== 'production') {
      console.error(error);
    }
    throw error;
  });
});
