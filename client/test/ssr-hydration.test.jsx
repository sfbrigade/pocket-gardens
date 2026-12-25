import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { createAuthClient } from 'better-auth/react';

vi.mock('react-dom/client', { spy: true });
vi.mock('../src/Components/MapLibreContainer', () => ({ default: () => <div>Map ready</div> }));

const profile = { id: 'admin', firstName: 'Demo', lastName: 'Gardener', email: 'demo@example.test', isAdmin: true, emailVerified: true };
const admin = { ...profile, toJSON: () => profile };
const session = { user: profile, session: { id: 'ssr-session', userId: profile.id } };
const loginState = { flash: 'Check your inbox.', from: '/account', email: profile.email };

beforeEach(() => {
  // Each page load has its own entry module and Better Auth session store.
  vi.resetModules();
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_SITE_TITLE', 'Default title');
  document.body.innerHTML = '<div id="root"></div>';
});

afterEach(async () => {
  const root = hydrateRoot.mock.results[0]?.value ?? createRoot.mock.results[0]?.value;
  await act(async () => root?.unmount());
  document.body.innerHTML = '';
  delete window.STATIC_CONTEXT;
  vi.unstubAllEnvs();
});

async function loadPage (url, { signedIn = false, state = null, ssr = true } = {}) {
  const client = createAuthClient({
    baseURL: 'http://localhost/api/auth',
    fetchOptions: { customFetchImpl: async () => Response.json(signedIn ? session : null) },
  });
  const hydrateSession = vi.fn(client.hydrateSession);
  vi.doMock('../src/auth-client', () => ({ authClient: { hydrateSession, useSession: client.useSession } }));
  const { default: Api } = await import('../src/Api');
  vi.spyOn(Api.users, 'index').mockResolvedValue({ data: [profile], headers: {} });
  vi.spyOn(Api.plots, 'capabilities').mockResolvedValue({ data: {} });
  vi.spyOn(Api.plots, 'index').mockResolvedValue({ data: [], headers: {} });

  window.history.replaceState({ usr: state, idx: 0 }, '', url);
  const container = document.getElementById('root');
  const context = { context: { env: { VITE_SITE_TITLE: 'Runtime title' } } };
  if (ssr) {
    const { render } = await import('../src/entry-server');
    const request = { url, urlData: () => url.split('?')[0], user: signedIn ? admin : null, authSession: signedIn ? session : null };
    const { html, head } = await render(request, {}, context);
    expect(html).not.toContain('<!--$!-->');
    expect(html.includes('Demo')).toBe(signedIn);
    document.head.innerHTML = head.headTags;
    container.innerHTML = html;
  }
  window.STATIC_CONTEXT = JSON.parse(JSON.stringify(context.context));
  const brand = ssr && screen.getByRole('link', { name: 'Runtime title' });
  const errors = vi.spyOn(console, 'error');
  await act(async () => { await import('../src/entry-client'); });

  const renderedBrand = screen.getByRole('link', { name: 'Runtime title' });
  if (ssr && import.meta.env.PROD) {
    expect(hydrateRoot).toHaveBeenCalledTimes(1);
    expect(renderedBrand).toBe(brand);
  } else {
    expect(createRoot).toHaveBeenCalledTimes(1);
    expect(hydrateRoot).not.toHaveBeenCalled();
  }
  expect(hydrateSession).toHaveBeenCalledTimes(signedIn ? 1 : 0);
  if (signedIn) expect(hydrateSession).toHaveBeenCalledWith(session);
  expect(screen.queryByText('Demo!') !== null).toBe(signedIn);
  expect(errors).not.toHaveBeenCalled();
}

it('serves the garden palette before Mantine sets a color scheme', async () => {
  const { render } = await import('../src/entry-server');
  const { html } = await render({ url: '/', urlData: () => '/' }, {}, { context: {} });
  document.documentElement.removeAttribute('data-mantine-color-scheme');
  document.getElementById('root').innerHTML = html;
  const styles = window.getComputedStyle(document.documentElement);
  expect(styles.getPropertyValue('--garden-ground')).toBe('#edefe9');
  expect(styles.getPropertyValue('--mantine-color-anchor')).toBe('var(--garden-accent)');
});

it.each([
  ['/', false, 'Map ready'],
  ['/', true, 'Map ready'],
  ['/?view=list', false, 'No gardens recorded.'],
  ['/?view=list', true, 'No gardens recorded.'],
  ['/account', true, 'My Account'],
  ['/register', false, 'Email me a registration link'],
])('hydrates %s (signed in: %s) and renders client content', async (url, signedIn, content) => {
  const requests = vi.spyOn(globalThis, 'fetch');
  try {
    await loadPage(url, { signedIn });
    expect(await screen.findByText(content)).toBeTruthy();
    expect(requests.mock.calls.filter(([url]) => String(url).startsWith('/api/users/'))).toEqual([]);
  } finally {
    requests.mockRestore();
  }
});

it('hydrates public plant details with the planting calendar date', async () => {
  const { default: Api } = await import('src/Api');
  vi.spyOn(Api.plots, 'getPlant').mockResolvedValue({
    data: {
      garden: { id: 'garden', name: 'Garden' },
      plant: { id: 'a2222222-2222-4222-8222-222222222222', plantName: 'Lavender' },
      planting: { state: 'current' },
      otherGardens: [],
      today: '2026-12-21',
      lastRecordedPlantingDate: '2026-12-20',
    },
  });
  vi.spyOn(Api.maintenance, 'capabilities').mockResolvedValue({ data: {} });
  await loadPage('/plots/garden/plants/a2222222-2222-4222-8222-222222222222');
  expect(await screen.findByText('Dec 20, 2026 · Yesterday')).toBeTruthy();
});

it('shows absolute dates after anonymous hydration until the garden calendar arrives', async () => {
  const { default: Api } = await import('src/Api');
  const calendar = Promise.withResolvers();
  vi.spyOn(Api.plots, 'get').mockResolvedValue({ data: { id: 'recPlot', stage: 'active' } });
  vi.spyOn(Api.maintenance, 'capabilities').mockReturnValue(calendar.promise);
  const record = { id: 'visit', date: '2026-10-13', createdAt: '2026-10-15T23:00:00Z', credit: 'Contributor', authorRole: 'community', observations: [], activity: [], photos: [], plants: [] };
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [record], headers: {} });
  await loadPage('/plots/recPlot?tab=updates');
  const visitDate = (await screen.findByRole('article')).querySelector('time');
  expect(visitDate.textContent).toBe('Oct 13, 2026');
  await act(async () => calendar.resolve({ data: { today: '2026-10-16' } }));
  await waitFor(() => expect(visitDate.textContent).toBe('3 days ago · Oct 13, 2026'));
  expect(console.error).not.toHaveBeenCalled();
});

it('sets the admin title when the lazy routes mount after hydration', async () => {
  await loadPage('/admin/users', { signedIn: true });
  await screen.findByText('Manage Users');
  await waitFor(() => expect(document.title).toBe('Manage Users - Runtime title'));
});

it('applies login history after hydration and shows registration link', async () => {
  await loadPage('/login?from=%2Fadmin%2Fusers', { state: loginState });
  expect(screen.getByText(loginState.flash)).toBeTruthy();
  expect(screen.getByLabelText('Email', { exact: true }).value).toBe(profile.email);
  expect(screen.getByText('Need an account?').search).toBe('?from=%2Faccount');
});

it('redirects an already signed-in user directly to the destination saved in history', async () => {
  const replace = vi.spyOn(window.history, 'replaceState');
  const url = '/login?from=%2Fadmin%2Fusers';
  await loadPage(url, { signedIn: true, state: loginState });
  await waitFor(() => expect(document.title).toBe('My Account - Runtime title'));
  expect(replace.mock.calls.map(([, , url]) => url)).toEqual([url, '/account']);
});

it('mounts an empty production preview root without hydration', async () => {
  document.title = '';
  await loadPage('/login', { ssr: false });
  await waitFor(() => expect(document.title).toBe('Log in - Runtime title'));
});

it('uses createRoot in development even with existing markup', async () => {
  vi.stubEnv('PROD', false);
  await loadPage('/login');
});
