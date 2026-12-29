import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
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
  vi.spyOn(Api.maintenance, 'capabilities').mockResolvedValue({
    data: { canCreate: false, canManage: false, canManageSensitive: false, allowAnonymous: false, activities: [], observations: ['Plants look dry'], sensitiveObservations: [], today: '2026-12-26' },
  });
  vi.spyOn(Api.plots, 'index').mockResolvedValue({ data: [], headers: {} });
  vi.spyOn(Api.plots, 'get').mockResolvedValue({ data: { id: '11111111-1111-4111-8111-111111111111', displayId: 'PG-0001', stage: 'active', 'Pocket Garden Name': 'Hydration Garden', plants: [] } });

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

it.each([
  ['/', false, 'Map ready'],
  ['/?view=list', true, 'No gardens recorded.'],
  ['/plots/11111111-1111-4111-8111-111111111111/report', false, 'Report an observation'],
  ['/account', true, 'My Account'],
  ['/register', false, 'Email me a registration link'],
  ['/plots/PG-0001/plants/edit', true, 'Correct plant inventory'],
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

it('keeps navigation working and recovers after a lazy route fails to load', async () => {
  vi.doMock('src/Plots/PlotSign', () => { throw new Error('Chunk load failed'); });
  await loadPage('/plots/11111111-1111-4111-8111-111111111111');
  const signLink = await screen.findByRole('link', { name: 'Print sign' });
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    fireEvent.click(signLink);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Unable to load this page');
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Runtime title' }));
    expect(await screen.findByText('Map ready')).toBeTruthy();
    expect(screen.queryByText('Unable to load this page')).toBeNull();
  } finally {
    errors.mockRestore();
  }
});
