import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createPath, matchRoutes, MemoryRouter, useLocation, useNavigationType } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import { setSession } from './mock-auth-client';
import { StaticContext } from '../src/StaticContext';
import Api from '../src/Api';
import App from '../src/App';
import { getAppRoutes } from '../src/AppRoutes';

vi.mock('../src/Home', () => ({ default: () => <h1>Home</h1> }));
vi.mock('../src/Api', () => ({
  default: {
    users: { me: vi.fn(), index: async () => ({ data: [] }) },
    calculateLastPage: () => 1,
  },
}));

const member = { id: 'member', firstName: 'Member', emailVerified: true };
const admin = { ...member, isAdmin: true };

function Location () {
  const location = useLocation();
  const action = useNavigationType();
  return <output>{action} {createPath(location)}</output>;
}

it('only registers public signup when enabled', () => {
  expect(matchRoutes(getAppRoutes({ VITE_FEATURE_REGISTRATION: 'false' }), '/register')).toBeNull();
  expect(matchRoutes(getAppRoutes({ VITE_FEATURE_REGISTRATION: 'true' }), '/register')).toBeTruthy();
});

it.each([
  ['/account/profile?tab=profile#password', null, '/login', 'Log in'],
  ['/admin/', null, '/login', 'Log in'],
  ['/admin/users?page=2#selected', null, '/login', 'Log in'],
  ['/admin', member, '/', 'Home'],
  ['/admin/', admin, '/admin/users', 'Manage Users'],
  ['/passwords/', member, '/passwords/forgot', 'Set or reset your password'],
])('replaces %s with the expected destination', async (path, user, target, heading) => {
  setSession(user);
  Api.users.me.mockResolvedValue({ status: 200, data: user });
  render(
    <StaticContext value={{ authContext: { user }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[path]}>
          <Location />
          <App />
        </MemoryRouter>
      </UnheadProvider>
    </StaticContext>
  );
  await screen.findByText(`REPLACE ${target}`);
  await screen.findByRole('heading', { name: heading });
  if (target === '/login') {
    const recovery = screen.getByRole('link', { name: 'Forgot your password?' });
    expect(new URL(recovery.href).searchParams.get('from')).toBe(path);
  }
});
