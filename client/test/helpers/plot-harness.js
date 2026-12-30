import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { act, createElement as h } from 'react';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

import { maintenanceViewerKey } from '../../src/Maintenance/maintenance-queries.js';
import { plotDraftKey } from '../../src/Plots/plot-form.js';

export const testAccount = 'maintenance-test-account';
export const testViewerKey = maintenanceViewerKey({ id: testAccount });
export const draftStorageKey = plotDraftKey(testAccount);

export async function interact (action) {
  await act(async () => { await action(); });
}

export async function waitFor (assertion) {
  const deadline = Date.now() + 5000;
  while (true) {
    try {
      return assertion();
    } catch (error) {
      if (Date.now() >= deadline) throw error;
    }
    await act(async () => { await delay(10); });
  }
}

export async function setupPlotTests (t) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
  const globals = Object.fromEntries([
    'window', 'document', 'Document', 'navigator', 'HTMLElement', 'HTMLInputElement',
    'HTMLTextAreaElement', 'HTMLSelectElement', 'Element', 'ShadowRoot', 'Node',
    'devicePixelRatio', 'MouseEvent', 'WheelEvent', 'KeyboardEvent', 'CustomEvent', 'File', 'FormData', 'MutationObserver',
  ].map((key) => [key, dom.window[key]]));
  Object.assign(globals, {
    matchMedia: (query) => dom.window.matchMedia(query),
    ResizeObserver: class { observe () {} unobserve () {} disconnect () {} },
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const descriptors = Object.fromEntries(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  dom.window.matchMedia = (media) => ({ matches: false, media, addEventListener () {}, removeEventListener () {} });
  // jsdom lacks the CSS Font Loading API that Mantine 9 TextareaAutosize listens to.
  Object.defineProperty(dom.window.document, 'fonts', {
    configurable: true,
    value: { addEventListener () {}, removeEventListener () {} },
  });
  t.after(() => {
    dom.window.close();
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  let nextPreview = 0;
  t.mock.method(URL, 'createObjectURL', () => `blob:test-${++nextPreview}`);
  const revokePreview = t.mock.method(URL, 'revokeObjectURL', () => {});
  // Import the client renderer after installing the DOM so React enables input events.
  const { createRoot } = await import('react-dom/client');
  const { within } = await import('@testing-library/react');
  const { DEFAULT_THEME, MantineProvider } = await import('@mantine/core');
  const { ModalsProvider } = await import('@mantine/modals');
  const { createQueryClient } = await import('../../src/query-client.js');
  const { QueryClientProvider } = await import('@tanstack/react-query');
  const { MemoryRouter, Route, Routes, useLocation, useNavigate } = await import('react-router');
  const { createHead, UnheadProvider } = await import('@unhead/react/server');
  const vite = await createServer({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });
  t.after(() => vite.close());
  const { default: PlotForm } = await vite.ssrLoadModule('/src/Plots/PlotForm.jsx');
  const { default: PlotEditForm } = await vite.ssrLoadModule('/src/Plots/PlotEditForm.jsx');
  const { default: PlotSign } = await vite.ssrLoadModule('/src/Plots/PlotSign.jsx');
  const { ExploreLocationProvider } = await vite.ssrLoadModule('/src/ExploreLocation.jsx');
  const { default: Home } = await vite.ssrLoadModule('/src/Home.jsx');
  const { default: PhotoInput } = await vite.ssrLoadModule('/src/Components/PhotoInput.jsx');
  const { default: MaintenanceForm } = await vite.ssrLoadModule('/src/Maintenance/MaintenanceForm.jsx');
  const { default: Api } = await vite.ssrLoadModule('/src/Api.js');
  const { AuthContext } = await vite.ssrLoadModule('/src/AuthContext.js');
  const { clearAccountQueries } = await vite.ssrLoadModule('/src/auth-session.js');
  t.mock.method(Api.plots, 'getForEdit', async (...args) => {
    const { data } = await Api.plots.get(...args);
    return { data: { ...data, editableFields: ['Pocket Garden Name', 'Location Description', 'permissionStatus', 'permissionAdditionalNote', 'staffPermissionNotes', 'gardenCareNote', 'environmentalNotes'] } };
  });
  t.mock.method(Api.plots, 'photos', async () => ({ data: { visits: [] } }));
  t.mock.method(Api.plots, 'editAccess', async () => ({ data: { canEdit: false } }));
  t.mock.method(Api.plots, 'getCareOffer', async (id) => ({ data: { plotId: id, isAssignedCarer: false, canOffer: false, offer: null } }));
  t.mock.method(Api.adminCareOffers, 'index', async () => ({ data: [], headers: {} }));
  const sensitiveObservations = ['Plants taken or damaged by someone', 'Vandalism'];
  t.mock.method(Api.maintenance, 'capabilities', async () => ({
    data: {
      canCreate: true,
      canManage: true,
      canManageSensitive: true,
      today: '2026-11-15',
      activities: ['Watered', 'Planted'],
      observations: ['Nothing stood out', 'Plants look dry', ...sensitiveObservations],
      sensitiveObservations,
    },
  }));
  t.mock.method(Api.plots, 'capabilities', async () => ({ data: { canCreatePlot: true, canAssignCarers: true } }));
  // Keep real modal portals so the plant form is outside the garden form in
  // the DOM. Disable animations, which are outside these interaction checks.
  const theme = {
    components: {
      Modal: { defaultProps: { transitionProps: { duration: 0 } } },
      Drawer: { defaultProps: { transitionProps: { duration: 0 } } },
    },
  };

  function mockDesktop (test) {
    const matchMedia = dom.window.matchMedia;
    const desktop = `(min-width: ${DEFAULT_THEME.breakpoints.md})`;
    test.mock.method(dom.window, 'matchMedia', (media) => ({ ...matchMedia(media), matches: media === desktop }));
  }

  async function mount (test, { queryData = [], initialEntry = '/plots/new', showHome = false, canCreatePlot = true, canAssignCarers = canCreatePlot, account = testAccount, user = account ? { id: account } : null, profileError, refetchProfile, staleTime = Infinity } = {}) {
    const client = createQueryClient({ queries: { retry: false, staleTime, gcTime: Infinity }, mutations: { gcTime: Infinity } });
    client.setQueryData(['plot-capabilities'], { canCreatePlot, canAssignCarers });
    for (const [key, data] of queryData) {
      const garden = (key[0] === 'plot' && key.length === 2) || (key[1] === 'viewport' && key.length === 3);
      client.setQueryData(garden ? [...key, user?.id ?? 'anonymous'] : key, data);
    }
    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    let disposed = false;
    async function unmount () {
      if (disposed) return;
      disposed = true;
      await interact(() => root.unmount());
      client.clear();
      container.remove();
      // React Query can have notifications queued before the observers unmount.
      await interact(() => delay(0));
    }
    test.after(unmount);
    let navigate;
    let path;
    let location;
    function Location () {
      navigate = useNavigate();
      location = useLocation();
      path = location.pathname;
      return null;
    }
    const head = createHead();
    const render = (currentUser) => interact(() => root.render(h(QueryClientProvider, { client },
      h(MantineProvider, { theme },
        h(AuthContext, { value: { user: currentUser, isPending: false, profileError, refetchProfile } },
          h(ModalsProvider, null, h(UnheadProvider, { value: head },
            h(MemoryRouter, { initialEntries: [initialEntry] },
              h(Location),
              h(ExploreLocationProvider, null, h(Routes, null,
                h(Route, { path: '/plots/new', element: h(PlotForm) }),
                h(Route, { path: '/plots/:plotId/edit', element: h(PlotEditForm) }),
                h(Route, { path: '/plots/:plotId/sign', element: h(PlotSign) }),
                h(Route, { path: '/plots/:plotId/updates/new', element: h(MaintenanceForm) }),
                h(Route, { path: '/plots/:plotId/updates/:recordId/edit', element: h(MaintenanceForm) }),
                h(Route, { path: '/photo-input', element: h(PhotoInput, { label: 'Profile photo' }) }),
                showHome && h(Route, { path: '/plots/:plotId', element: h(Home) }),
                h(Route, { path: '*', element: showHome ? h(Home) : h('div', null, 'Map or saved garden') })))))))))));
    await render(user);
    const { getByLabelText } = within(dom.window.document.body);
    const field = (label) => getByLabelText((text) => text.replace(/\s*\*$/, '').trim() === label, { selector: 'input, textarea, select' });
    const button = (text) => {
      const element = [...dom.window.document.querySelectorAll('button, a')].find((element) => element.textContent.trim() === text || element.getAttribute('aria-label') === text);
      assert.ok(element, `Button not found: ${text}`);
      return element;
    };
    return {
      client,
      container,
      field,
      button,
      getByRole: within(container).getByRole,
      unmount,
      switchAccount: id => render(id ? { id } : null),
      get path () { return path; },
      get location () { return location; },
      navigate: (path, options) => interact(() => navigate(path, options)),
      change: (label, value) => interact(() => {
        const input = field(label);
        const prototype = input.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value);
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      }),
      click: (text) => interact(() => button(text).click()),
      submit: () => interact(() => container.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))),
      dropPhoto: () => interact(() => {
        const file = new dom.window.File(['photo'], 'garden.jpg', { type: 'image/jpeg' });
        const event = new dom.window.Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'dataTransfer', { value: { files: [file], items: [{ kind: 'file', type: file.type, getAsFile: () => file }], types: ['Files'] } });
        container.querySelector('input[type=file]').parentElement.dispatchEvent(event);
      }),
      upload: (selectedFile) => interact(() => {
        const input = container.querySelector('input[type=file]');
        const file = selectedFile ?? new dom.window.File(['photo'], 'garden.jpg', { type: 'image/jpeg' });
        Object.defineProperty(input, 'files', { configurable: true, value: [file] });
        input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      }),
      selectPlantOption: (text) => interact(() => {
        const element = [...dom.window.document.querySelectorAll('[role=option]')].find((element) => element.textContent.trim() === text);
        assert.ok(element, `Plant option not found: ${text}`);
        element.click();
      }),
    };
  }

  return { dom, Api, mount, clearAccountQueries, mockDesktop, revokePreview, readDraft: (account = testAccount) => JSON.parse(dom.window.sessionStorage.getItem(plotDraftKey(account))) };
}
