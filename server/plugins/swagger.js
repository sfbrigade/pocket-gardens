import { authDocsEnabled } from '#lib/auth-docs.js';
import fp from 'fastify-plugin';
import { ReasonPhrases, StatusCodes } from 'http-status-codes';
import swagger from '@fastify/swagger';
import scalar from '@scalar/fastify-api-reference';
import {
  fastifyZodOpenApiPlugin,
  fastifyZodOpenApiTransform,
  fastifyZodOpenApiTransformObject,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-zod-openapi';

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const pkg = await fs.readFile(path.resolve(__dirname, '../../package.json'), {
  encoding: 'utf8',
});
const { version } = JSON.parse(pkg);

/**
 * This adds Swagger support to our API endpoints for generating documentation.
 */
export default fp(async (fastify) => {
  fastify.decorate('authResponses', {
    [StatusCodes.UNAUTHORIZED]: { description: ReasonPhrases.UNAUTHORIZED },
    [StatusCodes.FORBIDDEN]: { description: ReasonPhrases.FORBIDDEN },
  });
  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);
  await fastify.register(fastifyZodOpenApiPlugin);
  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'Pocket Gardens API',
        version,
      },
      servers: [
        {
          url: process.env.BASE_URL,
        },
      ],
    },
    transform: fastifyZodOpenApiTransform,
    transformObject: fastifyZodOpenApiTransformObject,
  });
  await fastify.register(scalar, {
    routePrefix: '/api/reference',
    configuration: authDocsEnabled()
      ? {
          sources: [
            { url: '/api/reference/openapi.json', title: 'Pocket Gardens API' },
            { url: '/api/auth/open-api/generate-schema', title: 'Better Auth' },
          ],
        }
      : undefined,
  });
});
