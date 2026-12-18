import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { createAuthClient } from 'better-auth/react';

vi.mock('react-dom/client', { spy: true });
vi.mock('../src/Components/MapLibreContainer', () => ({ default: () => <div>Map ready</div> }));

const profile = { id: 'admin', firstName: 'Demo', lastName: 'Gardener', email: 'demo@example.test', isAdmin: true, emailVerified: true };
const admin = { ...profile, toJSON: () => profile };
const session = { user: profile, session: { id: 'ssr-session', userId: profile.id } };
const loginState = { flash: 'Email verified.', loginMethod: 'password', from: '/account', email: profile.email };

beforeEach(() => {
  // Each page load has its own entry module and Better Auth session store.
  vi.resetModules();
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_FEATURE_REGISTRATION', 'true');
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
  delete window.STATIC_CONTEXT.env.VITE_FEATURE_REGISTRATION;
  const brand = container.querySelector('.site-wordmark');
  const errors = vi.spyOn(console, 'error');
  await act(async () => { await import('../src/entry-client'); });

  if (ssr && import.meta.env.PROD) {
    expect(hydrateRoot).toHaveBeenCalledTimes(1);
    expect(brand).toBeTruthy();
    expect(container.querySelector('.site-wordmark')).toBe(brand);
  } else {
    expect(createRoot).toHaveBeenCalledTimes(1);
    expect(hydrateRoot).not.toHaveBeenCalled();
  }
  expect(screen.getByText('Runtime title')).toBeTruthy();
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

it('applies login history after hydration and preserves registration defaults', async () => {
  await loadPage('/login?from=%2Fadmin%2Fusers', { state: loginState });
  expect(screen.getByText(loginState.flash)).toBeTruthy();
  expect(screen.getByLabelText('Password', { exact: true })).toBeTruthy();
  expect(screen.getByLabelText('Email', { exact: true }).value).toBe(profile.email);
  expect(screen.getByText('Forgot your password?').search).toBe('?from=%2Faccount');
  expect(screen.getByText('Need an account?')).toBeTruthy();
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
