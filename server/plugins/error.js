import fp from 'fastify-plugin';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { ValidationError } from '#lib/validation-error.js';

function validationDetail (entry) {
  const issue = entry?.params?.issue;
  const pointer = entry?.instancePath;
  let field;
  if (Array.isArray(issue?.path)) {
    field = issue.path[0];
  } else if (typeof pointer === 'string' && pointer.startsWith('/')) {
    // Ajv uses JSON Pointer, where even an empty segment is a valid field name.
    field = pointer.split('/', 2)[1].replaceAll('~1', '/').replaceAll('~0', '~');
  }
  const message = issue?.message ?? entry?.message;
  return {
    path: String(field ?? entry?.params?.missingProperty ?? 'body'),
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
      errors = [{ path: String(error.path ?? 'body'), message: error.message }];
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
