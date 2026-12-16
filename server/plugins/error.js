import fp from 'fastify-plugin';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { ValidationError } from '#lib/validation-error.js';

function validationDetail (entry) {
  const issue = entry?.params?.issue;
  const instancePath = typeof entry?.instancePath === 'string' ? entry.instancePath.split('/').find(Boolean) : undefined;
  const field = issue?.path?.[0] ?? instancePath ?? entry?.params?.missingProperty ?? 'body';
  const message = issue?.message ?? entry?.message;
  return {
    path: String(field),
    message: typeof message === 'string' && message ? message : 'Invalid value',
  };
}

export default fp(async (fastify) => {
  fastify.decorate('ValidationErrorSchema', z.object({
    statusCode: z.number(),
    errors: z.array(z.object({
      path: z.string(),
      message: z.string()
    })),
  }));
  fastify.setErrorHandler(function (error, request, reply) {
    let errors;
    if (error instanceof ValidationError) {
      errors = [{ path: error.path, message: error.message }];
    } else if (Array.isArray(error.validation) && error.validation.length) {
      errors = error.validation.map(validationDetail);
    } else {
      // Fastify logs rethrown errors at the appropriate level.
      throw error;
    }
    const statusCode = StatusCodes.UNPROCESSABLE_ENTITY;
    return reply.code(statusCode).send({ statusCode, errors });
  });
});
