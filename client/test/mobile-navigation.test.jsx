import { setSession } from './mock-auth-client';
import { beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import App from '../src/App';
import Api from '../src/Api';
import StaticContextProvider from '../src/StaticContextProvider';

vi.mock('../src/Api', () => ({ default: { auth: { logout: vi.fn() }, users: { me: vi.fn(), get: vi.fn() } } }));

vi.mock('../src/Home', () => ({ default: () => <h1>Home</h1> }));

beforeEach(() => vi.clearAllMocks());

it('provides account, admin and logout actions in the mobile navigation', async () => {
  const profile = { id: 'admin', firstName: 'Admin', lastName: 'Check', email: 'admin@example.com', isAdmin: true, emailVerified: true, picture: null };
  setSession(profile);
  Api.users.me.mockResolvedValue({ status: 200, data: profile });
  Api.users.get.mockResolvedValue({ status: 200, data: profile });
  Api.auth.logout.mockImplementation(async () => {
    setSession(null);
    Api.users.me.mockResolvedValue({ status: 204, data: null });
    return { data: { status: true } };
  });
  render(
    <StaticContextProvider value={{ authContext: { user: profile }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={['/account']}><App /></MemoryRouter>
      </UnheadProvider>
    </StaticContextProvider>
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Open navigation' }));
  const navigation = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
  expect(navigation.getByRole('link', { name: 'Admin!' }).getAttribute('href')).toBe('/account');
  expect(navigation.getByRole('link', { name: 'Users' }).getAttribute('href')).toBe('/admin/users');
  expect(navigation.getByRole('link', { name: 'Invites' }).getAttribute('href')).toBe('/admin/invites');
  expect(navigation.getByRole('link', { name: 'People' }).getAttribute('href')).toBe('/admin/people');
  expect(navigation.getByRole('link', { name: 'Plant Library' }).getAttribute('href')).toBe('/admin/plants');
  await user.click(navigation.getByRole('button', { name: 'Log out' }));
  expect(await screen.findByRole('heading', { name: 'Home', exact: true })).toBeTruthy();
  await user.click(await screen.findByRole('button', { name: 'Open navigation' }));
  expect(await navigation.findByRole('link', { name: 'Log in' })).toBeTruthy();
  expect(Api.auth.logout).toHaveBeenCalledTimes(1);
});

it('finishes logout after the mobile drawer closes while the request is pending', async () => {
  const profile = { id: 'admin', firstName: 'Admin', lastName: 'Check', email: 'admin@example.com', isAdmin: true, emailVerified: true, picture: null };
  setSession(profile);
  Api.users.me.mockResolvedValue({ status: 200, data: profile });
  Api.users.get.mockResolvedValue({ status: 200, data: profile });
  let finishLogout;
  const logoutResponse = new Promise(resolve => { finishLogout = resolve; });
  Api.auth.logout.mockReturnValue(logoutResponse);
  render(
    <StaticContextProvider value={{ authContext: { user: profile }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={['/account']}><App /></MemoryRouter>
      </UnheadProvider>
    </StaticContextProvider>
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Open navigation' }));
  const navigation = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
  await user.click(await navigation.findByRole('button', { name: 'Log out' }));
  expect(Api.auth.logout).toHaveBeenCalledTimes(1);
  expect(navigation.getByRole('button', { name: 'Logging out…' }).disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Close navigation' }));

  await act(async () => {
    setSession(null);
    Api.users.me.mockResolvedValue({ status: 204, data: null });
    finishLogout({ data: { status: true } });
    await logoutResponse;
  });

  expect(await screen.findByRole('heading', { name: 'Home', exact: true })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Open navigation' }));
  expect(await navigation.findByRole('link', { name: 'Log in' })).toBeTruthy();
  expect(navigation.queryByRole('link', { name: 'Admin!' })).toBeNull();
  expect(navigation.queryByRole('link', { name: 'Users' })).toBeNull();
});

it.each(['/admin/plants', '/admin/plants/new', '/admin/plants/a1111111-1111-4111-8111-111111111111/edit'])('hides admin navigation and redirects inactive administrators away from %s', async (path) => {
  for (const profile of [
    { id: 'unverified-admin', firstName: 'Pending', lastName: 'Admin', email: 'pending@example.com', isAdmin: true, emailVerified: false, banned: false, picture: null },
    { id: 'banned-admin', firstName: 'Banned', lastName: 'Admin', email: 'banned@example.com', isAdmin: true, emailVerified: true, banned: true, picture: null },
  ]) {
    setSession(profile);
    Api.users.me.mockResolvedValue({ status: 200, data: profile });
    const view = render(
      <StaticContextProvider value={{ authContext: { user: profile }, env: {} }}>
        <UnheadProvider head={createHead()}>
          <MemoryRouter initialEntries={[path]}><App /></MemoryRouter>
        </UnheadProvider>
      </StaticContextProvider>
    );
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Home', exact: true })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const navigation = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
    expect(navigation.queryByRole('link', { name: 'Plant Library' })).toBeNull();
    expect(navigation.queryByRole('link', { name: 'Users' })).toBeNull();
    view.unmount();
  }
});
