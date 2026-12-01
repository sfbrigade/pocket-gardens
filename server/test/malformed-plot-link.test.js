import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { StatusCodes } from 'http-status-codes';

import { options } from '#app.js';

test('malformed plot links lead browsers to the unavailable garden page', async (t) => {
  const app = Fastify({ ...options, logger: false });
  t.after(() => app.close());
  app.get('/*', async () => 'app shell');

  for (const url of ['/plots/%', '/plots/%E0%A4/sign']) {
    const response = await app.inject({ url, headers: { accept: 'text/html' } });
    assert.equal(response.statusCode, StatusCodes.MOVED_TEMPORARILY);
    assert.equal(response.headers.location, '/plots/');
  }

  const response = await app.inject({ url: '/api/plots/%', headers: { accept: 'application/json' } });
  assert.equal(response.statusCode, StatusCodes.BAD_REQUEST);
  assert.equal(response.json().code, 'FST_ERR_BAD_URL');
});
