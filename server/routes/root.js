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

export default async function (fastify, opts = {}) {
  const htmlTemplate = opts.html ?? HTML;

  fastify.register(fastifyStatic, {
    root: path.resolve(__dirname, '../../client/dist/client/assets'),
    prefix: '/assets/',
    index: false,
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
        reply.header('Content-Type', 'text/html');
        return reply.send(
          htmlTemplate.replace(/<title\b[^>]*>(.*?)<\/title>/i, rendered.head.headTags)
            .replace('window.STATIC_CONTEXT = {}', `window.STATIC_CONTEXT=${JSON.stringify(staticContext.context)}`)
            .replace('<div id="root"></div>', `<div id="root">${rendered.html}</div>`)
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
