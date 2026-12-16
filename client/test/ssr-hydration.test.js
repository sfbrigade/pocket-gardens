import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import { createServer } from 'vite';
import { createRequestUser } from '../../server/models/user.js';
import { setupMapTests } from './helpers/map-harness.js';

const DOM_KEYS = [
  'window', 'navigator', 'document', 'location', 'history',
  'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement',
  'Element', 'Node', 'Document', 'ShadowRoot', 'MutationObserver', 'CustomEvent',
  'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle',
  'localStorage', 'sessionStorage', 'matchMedia', 'ResizeObserver', 'fetch',
];

async function waitFor (check, timeout = 3000) {
  const deadline = Date.now() + timeout;
  while (true) {
    try {
      return check();
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

test('production SSR hydration preserves DOM and env defaults across routes', async (t) => {
  const trackedTimers = new Set();
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (...args) => {
    const id = realSetTimeout(...args);
    trackedTimers.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    trackedTimers.delete(id);
    return realClearTimeout(id);
  };
  const clearTrackedTimers = () => {
    for (const id of trackedTimers) realClearTimeout(id);
    trackedTimers.clear();
  };

  const savedGlobals = new Map(DOM_KEYS.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const w = dom.window;
  for (const key of DOM_KEYS) {
    if (key in w) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: w[key] });
    }
  }
  w.matchMedia = globalThis.matchMedia = (media) => ({
    media,
    matches: false,
    addEventListener () {},
    removeEventListener () {},
    addListener () {},
    removeListener () {},
  });
  w.scrollTo = () => {};
  w.Element.prototype.scrollIntoView = () => {};
  globalThis.ResizeObserver = class {
    observe () {}
    unobserve () {}
    disconnect () {}
  };
  globalThis.fetch = () => new Promise(() => {});

  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    envFile: false,
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  t.after(async () => {
    clearTrackedTimers();
    await new Promise((resolve) => realSetTimeout(resolve, 0));
    clearTrackedTimers();
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    await vite.close();
    dom.window.close();
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  const { render } = await vite.ssrLoadModule('/src/entry-server.jsx');
  const { buildStaticContext, mountClient } = await vite.ssrLoadModule('/src/entry-client.jsx');
  const { defaultValue } = await vite.ssrLoadModule('/src/StaticContext.js');
  const { default: Api } = await vite.ssrLoadModule('/src/Api.js');
  const { hydrateRoot } = await import('react-dom/client');
  setupMapTests(t);

  for (const group of Object.values(Api)) {
    if (group && typeof group === 'object') {
      for (const key of Object.keys(group)) {
        if (typeof group[key] === 'function') {
          t.mock.method(group, key, () => new Promise(() => {}));
        }
      }
    }
  }

  const adminUser = createRequestUser({
    id: '555740af-17e9-48a3-93b8-d5236dfd2c29',
    firstName: 'Demo',
    lastName: 'Gardener',
    email: 'demo@example.test',
    picture: null,
    role: 'admin',
    emailVerified: true,
    banned: false,
    createdAt: new Date('2026-11-01'),
    updatedAt: new Date('2026-11-01'),
  });
  const authSession = {
    user: { id: adminUser.id },
    session: { id: 'ssr-session-1', expiresAt: new Date('2026-12-01') },
  };

  t.mock.method(Api.users, 'me', async () => ({ status: 200, data: adminUser.toJSON() }));
  t.mock.method(Api.users, 'get', async () => ({ status: 200, data: adminUser.toJSON() }));
  t.mock.method(Api.users, 'index', async () => ({ data: [adminUser.toJSON()], headers: {} }));

  await t.test('buildStaticContext deep-merges partial runtime env with defaults', () => {
    const originalTitle = defaultValue.env.VITE_SITE_TITLE;
    const originalReg = defaultValue.env.VITE_FEATURE_REGISTRATION;
    defaultValue.env.VITE_SITE_TITLE = 'Default Title';
    defaultValue.env.VITE_FEATURE_REGISTRATION = 'true';
    try {
      const merged = buildStaticContext({ env: { VITE_SITE_TITLE: 'Runtime Title' } });
      assert.equal(merged.env.VITE_SITE_TITLE, 'Runtime Title');
      assert.equal(merged.env.VITE_FEATURE_REGISTRATION, 'true');
      assert.deepEqual(merged.authContext, defaultValue.authContext);
    } finally {
      defaultValue.env.VITE_SITE_TITLE = originalTitle;
      defaultValue.env.VITE_FEATURE_REGISTRATION = originalReg;
    }
  });

  await t.test('mountClient falls back to createRoot for an empty production root and hydrates session once', () => {
    const container = document.createElement('div');
    const hydrateCalls = [];
    const createCalls = [];
    const renderCalls = [];
    const sessionCalls = [];
    const fakeClient = { hydrateSession: (s) => sessionCalls.push(s) };
    const fakeHydrate = (...args) => { hydrateCalls.push(args); return { unmount () {} }; };
    const fakeCreate = (el) => {
      createCalls.push(el);
      return { render: (node) => renderCalls.push(node), unmount () {} };
    };

    mountClient({
      container,
      runtimeContext: { authContext: { user: null, session: null }, env: {} },
      isProd: true,
      client: fakeClient,
      hydrate: fakeHydrate,
      create: fakeCreate,
    });
    assert.equal(hydrateCalls.length, 0);
    assert.equal(createCalls.length, 1);
    assert.equal(renderCalls.length, 1);
    assert.equal(sessionCalls.length, 0);

    container.innerHTML = '<div>SSR</div>';
    const session = { user: { id: 'u1' }, session: { id: 's1' } };
    mountClient({
      container,
      runtimeContext: { authContext: { user: { id: 'u1' }, session }, env: {} },
      isProd: true,
      client: fakeClient,
      hydrate: fakeHydrate,
      create: fakeCreate,
    });
    assert.equal(hydrateCalls.length, 1);
    assert.equal(sessionCalls.length, 1);
    assert.deepEqual(sessionCalls[0], session);
  });

  const routeCases = [
    { name: 'anonymous home', url: '/', signedIn: false },
    { name: 'authenticated home', url: '/', signedIn: true },
    { name: 'anonymous list view', url: '/?view=list', signedIn: false },
    { name: 'authenticated list view', url: '/?view=list', signedIn: true },
    {
      name: 'login with saved browser history state',
      url: '/login',
      signedIn: false,
      historyState: {
        flash: 'Your email has been verified.',
        loginMethod: 'password',
        from: '/account',
        email: 'gardener@example.test',
      },
    },
    { name: 'authenticated account page', url: '/account', signedIn: true },
    { name: 'cold admin users request', url: '/admin/users', signedIn: true },
  ];

  for (const { name, url, signedIn, historyState } of routeCases) {
    await t.test(`hydrates ${name} (${url}) cleanly`, async () => {
      const ssrContext = {
        context: {
          env: {
            VITE_SITE_TITLE: 'Pocket Gardens Test',
            VITE_FEATURE_REGISTRATION: 'true',
          },
        },
      };
      const rendered = await render(
        {
          url,
          urlData: () => url.split('?')[0],
          user: signedIn ? adminUser : null,
          authSession: signedIn ? authSession : null,
        },
        {},
        ssrContext
      );
      assert.ok(rendered?.html, `Expected SSR HTML for ${url}`);
      assert.equal(rendered.html.includes('<!--$!-->'), false, `SSR should not abort Suspense boundary on ${url}`);
      if (signedIn) {
        assert.match(rendered.html, /Demo(?:<!-- -->)?!/);
      } else {
        assert.doesNotMatch(rendered.html, /Demo(?:<!-- -->)?!/);
      }

      const serializedContext = JSON.parse(JSON.stringify(ssrContext.context));
      w.history.replaceState({ usr: historyState ?? null, idx: 0, key: 'ssr-test' }, '', url);
      document.head.innerHTML = rendered.head.headTags;
      document.body.innerHTML = `<div id="root">${rendered.html}</div>`;
      const container = document.getElementById('root');
      const brandBefore = container.querySelector('.site-wordmark');
      assert.ok(brandBefore, `Expected .site-wordmark in SSR HTML for ${url}`);

      const recoverableErrors = [];
      const uncaughtErrors = [];
      const consoleErrors = [];
      const originalConsoleError = console.error;
      console.error = (...args) => consoleErrors.push(args.map(String).join(' '));

      const hydratedSessions = [];
      const { authClient } = await vite.ssrLoadModule('/src/auth-client.js');
      const client = {
        hydrateSession: (session) => {
          hydratedSessions.push(session);
          return authClient.hydrateSession(session);
        },
      };

      const root = mountClient({
        container,
        runtimeContext: serializedContext,
        isProd: true,
        client,
        hydrate: (el, app) => hydrateRoot(el, app, {
          onRecoverableError: (err) => recoverableErrors.push(err?.message ?? String(err)),
          onUncaughtError: (err) => uncaughtErrors.push(err?.message ?? String(err)),
        }),
      });

      try {
        await waitFor(() => {
          if (url === '/login' && historyState) {
            assert.match(container.textContent, /Your email has been verified\./);
            assert.ok(container.querySelector('input[type="password"]'));
            assert.equal(container.querySelector('input[type="email"]').value, 'gardener@example.test');
            const forgotLink = [...container.querySelectorAll('a')].find((a) => a.textContent.includes('Forgot your password?'));
            assert.ok(forgotLink);
            assert.equal(new URL(forgotLink.getAttribute('href'), 'http://localhost').searchParams.get('from'), '/account');
          } else if (url === '/admin/users') {
            assert.match(container.textContent, /Manage Users/);
          } else if (signedIn) {
            assert.match(container.textContent, /Demo!/);
          } else {
            assert.ok(container.querySelector('.site-wordmark'));
          }
        });

        assert.equal(container.contains(brandBefore), true, `Expected hydration to preserve existing DOM on ${url}`);
        assert.deepEqual(recoverableErrors, [], `Recoverable hydration errors on ${url}`);
        assert.deepEqual(uncaughtErrors, [], `Uncaught hydration errors on ${url}`);
        assert.deepEqual(
          consoleErrors.filter((msg) => /hydrat/i.test(msg)),
          [],
          `Hydration console warnings on ${url}`
        );
        assert.equal(hydratedSessions.length, signedIn ? 1 : 0);
      } finally {
        root.unmount();
        clearTrackedTimers();
        console.error = originalConsoleError;
      }
    });
  }
});
