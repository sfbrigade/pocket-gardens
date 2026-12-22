import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { StatusCodes } from 'http-status-codes';

import urlData from '#plugins/url-data.js';
import rootRoutes from '#routes/root.js';

const TEMPLATE = [
  '<!doctype html>',
  '<html>',
  '<head><title></title><script>window.STATIC_CONTEXT = {}</script></head>',
  '<body><div id="root"></div></body>',
  '</html>',
].join('');

async function buildRootApp (t, { render, user = null, authSession = null, errors }) {
  const logger = errors ? { level: 'error', stream: { write: line => errors.push(JSON.parse(line)) } } : false;
  const app = Fastify({ logger });
  t.after(() => app.close());
  app.decorateRequest('user', null);
  app.decorateRequest('authSession', null);
  app.addHook('onRequest', async (request) => {
    request.user = user;
    request.authSession = authSession;
  });
  await app.register(urlData);
  await app.register(rootRoutes, { html: TEMPLATE, render });
  return app;
}

test('authenticated SSR HTML sets Cache-Control: private, no-store and embeds auth context', async (t) => {
  const user = {
    id: '555740af-17e9-48a3-93b8-d5236dfd2c29',
    toJSON () {
      return { id: this.id, firstName: 'Demo', email: 'demo@example.test', isAdmin: true };
    },
  };
  const authSession = {
    session: { id: 'session-123', userId: user.id, expiresAt: '2026-12-31T00:00:00.000Z' },
  };
  const app = await buildRootApp(t, {
    user,
    authSession,
    async render (request, _reply, staticContext) {
      staticContext.context.authContext = {
        session: request.authSession
          ? { user: request.user.toJSON(), session: request.authSession.session }
          : null,
      };
      return {
        head: { headTags: '<title>Pocket Gardens</title>' },
        html: '<main>Welcome, Demo!</main>',
      };
    },
  });

  const response = await app.inject({
    url: '/',
    headers: { accept: 'text/html' },
  });

  assert.equal(response.statusCode, StatusCodes.OK);
  assert.equal(response.headers['content-type'], 'text/html');
  assert.equal(response.headers['cache-control'], 'private, no-store');
  assert.match(response.body, /<title>Pocket Gardens<\/title>/);
  assert.match(response.body, /<div id="root"><main>Welcome, Demo!<\/main><\/div>/);
  assert.match(response.body, /window\.STATIC_CONTEXT=.*"session-123"/);
});

test('SSR escapes script-breaking characters and replacement patterns in serialized context', async (t) => {
  const payload = '</script><script>alert("$&")</script>';
  const app = await buildRootApp(t, {
    async render (_request, _reply, staticContext) {
      staticContext.context.authContext = {
        session: {
          user: { id: 'user-1', firstName: payload },
          session: { id: 'session-1', userId: 'user-1', expiresAt: '2026-12-31T00:00:00.000Z' },
        },
      };
      return {
        head: { headTags: '<title>Price $&</title>' },
        html: '<main>Cost $&</main>',
      };
    },
  });

  const response = await app.inject({
    url: '/',
    headers: { accept: 'text/html' },
  });

  assert.equal(response.statusCode, StatusCodes.OK);
  assert.doesNotMatch(response.body, /<script>alert/);
  const scriptBody = response.body.match(/<script>window\.STATIC_CONTEXT=(.*?)<\/script>/)?.[1];
  assert.ok(scriptBody);
  assert.equal(JSON.parse(scriptBody).authContext.session.user.firstName, payload);
  assert.match(response.body, /<title>Price \$&<\/title>/);
  assert.match(response.body, /<div id="root"><main>Cost \$&<\/main><\/div>/);
});

test('anonymous SSR HTML also sets Cache-Control: private, no-store', async (t) => {
  const app = await buildRootApp(t, {
    async render (_request, _reply, staticContext) {
      staticContext.context.authContext = { session: null };
      return {
        head: { headTags: '<title>Pocket Gardens</title>' },
        html: '<main>Public home</main>',
      };
    },
  });

  const response = await app.inject({
    url: '/',
    headers: { accept: 'text/html' },
  });

  assert.equal(response.statusCode, StatusCodes.OK);
  assert.equal(response.headers['content-type'], 'text/html');
  assert.equal(response.headers['cache-control'], 'private, no-store');
  assert.match(response.body, /<div id="root"><main>Public home<\/main><\/div>/);
});

test('SSR redirects complete cleanly without throwing or logging errors', async (t) => {
  const errors = [];
  const app = await buildRootApp(t, {
    errors,
    async render (request, reply) {
      const pathname = request.urlData('path');
      if (pathname.startsWith('/admin')) {
        reply.redirect(`/login?${new URLSearchParams({ from: request.url }).toString()}`);
        return undefined;
      }
      reply.redirect('/passwords/forgot');
      return undefined;
    },
  });

  const adminRedirect = await app.inject({
    url: '/admin/users?page=2',
    headers: { accept: 'text/html' },
  });
  assert.equal(adminRedirect.statusCode, StatusCodes.MOVED_TEMPORARILY);
  assert.equal(adminRedirect.headers.location, '/login?from=%2Fadmin%2Fusers%3Fpage%3D2');
  assert.equal(adminRedirect.headers['cache-control'], 'private, no-store');

  const canonicalRedirect = await app.inject({
    url: '/passwords',
    headers: { accept: 'text/html' },
  });
  assert.equal(canonicalRedirect.statusCode, StatusCodes.MOVED_TEMPORARILY);
  assert.equal(canonicalRedirect.headers.location, '/passwords/forgot');
  assert.equal(canonicalRedirect.headers['cache-control'], 'private, no-store');

  assert.equal(errors.length, 0);
});

test('unexpected SSR render failures log and return 500 without caching', async (t) => {
  const consoleError = t.mock.method(console, 'error', () => {});
  const errors = [];
  const app = await buildRootApp(t, {
    errors,
    async render () {
      throw new Error('render boom');
    },
  });

  const response = await app.inject({
    url: '/',
    headers: { accept: 'text/html' },
  });

  assert.equal(response.statusCode, StatusCodes.INTERNAL_SERVER_ERROR);
  assert.equal(response.headers['cache-control'], 'private, no-store');
  assert.equal(consoleError.mock.callCount(), 0);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].reqId);
  assert.equal(errors[0].err.message, 'render boom');
});

test('empty SSR render result without a sent reply returns 500', async (t) => {
  const app = await buildRootApp(t, {
    async render () {
      return undefined;
    },
  });

  const response = await app.inject({
    url: '/',
    headers: { accept: 'text/html' },
  });

  assert.equal(response.statusCode, StatusCodes.INTERNAL_SERVER_ERROR);
  assert.equal(response.headers['cache-control'], 'private, no-store');
});

test('non-HTML Accept header returns 406 Not Acceptable', async (t) => {
  const app = await buildRootApp(t, {
    async render () {
      throw new Error('should not render');
    },
  });

  const response = await app.inject({
    url: '/unknown-endpoint',
    headers: { accept: 'application/json' },
  });

  assert.equal(response.statusCode, StatusCodes.NOT_ACCEPTABLE);
});
