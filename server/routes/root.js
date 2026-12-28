import accepts from 'accepts';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import { StatusCodes } from 'http-status-codes';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readIndexFile () {
  const filePath = path.join(__dirname, '../../client/dist/client', 'index.html');
  if (fs.existsSync(filePath)) {
    return fs.readFileSync(filePath, { encoding: 'utf8' });
  }
  return '';
}
const HTML = readIndexFile();

const HASHED_ASSET_PATTERN = /-[A-Za-z0-9_-]{8}\.[^.]+$/;
const IMMUTABLE_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export default async function (fastify, opts = {}) {
  const htmlTemplate = opts.html ?? HTML;

  fastify.register(fastifyStatic, {
    root: opts.assetsRoot ?? path.resolve(__dirname, '../../client/dist/client/assets'),
    prefix: '/assets/',
    index: false,
    preCompressed: true,
    cacheControl: false,
    setHeaders (res, filePath) {
      const hashed = HASHED_ASSET_PATTERN.test(path.basename(filePath).replace(/\.(br|gz)$/, ''));
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', hashed ? IMMUTABLE_ASSET_CACHE_CONTROL : 'public, max-age=0');
    },
  });

  fastify.get('/*',
    {
      schema: {
        description: 'This catch-all route returns the html markup fo the client SPA after performing server-side rendering.',
      }
    },
    async function (request, reply) {
      const accept = accepts(request.raw);
      if (!accept.types(['html'])) {
        return reply.code(StatusCodes.NOT_ACCEPTABLE).send();
      }
      reply.header('Cache-Control', 'private, no-store');
      try {
        const render = opts.render ?? (await import('../../client/dist/server/entry-server.js')).render;
        const staticContext = { context: { env: {} } };
        Object.keys(process.env).forEach((key) => {
          if (key.startsWith('VITE_')) {
            staticContext.context.env[key] = process.env[key];
          }
        });
        const rendered = await render(request, reply, staticContext);
        if (reply.sent) {
          return reply;
        }
        if (!rendered?.head || !rendered?.html) {
          return reply.code(StatusCodes.INTERNAL_SERVER_ERROR).send();
        }
        const serializedContext = JSON.stringify(staticContext.context)
          .replace(/[<>\u2028\u2029]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
        reply.header('Content-Type', 'text/html');
        return reply.send(
          htmlTemplate.replace(/<title\b[^>]*>(.*?)<\/title>/i, () => rendered.head.headTags)
            .replace('window.STATIC_CONTEXT = {}', () => `window.STATIC_CONTEXT=${serializedContext}`)
            .replace('<div id="root"></div>', () => `<div id="root">${rendered.html}</div>`)
        );
      } catch (error) {
        request.log.error(error);
        if (!reply.sent) {
          return reply.code(StatusCodes.INTERNAL_SERVER_ERROR).send();
        }
        return reply;
      }
    });
}
