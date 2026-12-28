import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
import { basemapStyleUrl } from '../src/map-view.js';

test('homepage server rendering keeps MapLibre behind the browser mount', async (t) => {
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });
  t.after(() => vite.close());
  const { render } = await vite.ssrLoadModule('/src/entry-server.jsx');
  const request = { url: '/', urlData: () => '/' };

  const homepage = await render(request, {}, { context: {} });
  assert.match(homepage.html, /role="status">Loading map\.\.\./);
  assert.doesNotMatch(homepage.html, /data-msg=|window is not defined|maplibregl-map/);
  assert.match(homepage.head.headTags, /<title>Pocket Gardens<\/title>/);
  const preload = JSDOM.fragment(homepage.head.headTags).querySelector('link[rel="preload"][as="fetch"][crossorigin="anonymous"]');
  assert.equal(preload?.href, basemapStyleUrl);

  const list = await render({ ...request, url: '/?view=list' }, {}, { context: {} });
  assert.ok(!list.head.headTags.includes(basemapStyleUrl));

  const { head } = await render({ url: '/login', urlData: () => '/login' }, {}, { context: {} });
  assert.match(head.headTags, /<title>Log in - Pocket Gardens<\/title>/);

  const details = await render({ url: '/plots/recPlotAlpha', urlData: () => '/plots/recPlotAlpha' }, {}, { context: {} });
  assert.match(details.html, /Garden details/);
  assert.doesNotMatch(details.html, /Loading map|window is not defined|data-msg=/);
  const form = await render({ url: '/plots/new', urlData: () => '/plots/new' }, {}, { context: {} });
  assert.match(form.html, /Checking garden creation access/);
  assert.match(form.head.headTags, /Create a garden/);
  assert.doesNotMatch(form.html, /window is not defined|data-msg=/);
});
