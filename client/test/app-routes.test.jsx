import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createPath, matchRoutes, MemoryRouter, useLocation, useNavigationType } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import { setSession } from './mock-auth-client';
import { StaticContext } from '../src/StaticContext';
import App from '../src/App';
import { appRoutes } from '../src/AppRoutes';

vi.mock('../src/Home', () => ({ default: () => <h1>Home</h1> }));
vi.mock('../src/Api', () => ({
  default: {
    users: { index: async () => ({ data: [] }) },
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

it('registers public signup unconditionally and omits removed password and invite routes', () => {
  expect(matchRoutes(appRoutes, '/register')).toBeTruthy();
  expect(matchRoutes(appRoutes, '/invites/some-id')).toBeNull();
  expect(matchRoutes(appRoutes, '/passwords/forgot')).toBeNull();
  expect(matchRoutes(appRoutes, '/auth/verify-email')).toBeNull();
});

it.each([
  ['/account/profile?tab=profile#info', null, '/login', 'Log in'],
  ['/admin/', null, '/login', 'Log in'],
  ['/admin/users?page=2#selected', null, '/login', 'Log in'],
  ['/admin', member, '/', 'Home'],
  ['/register', member, '/', 'Home'],
  ['/admin/', admin, '/admin/users', 'Manage Users'],
])('replaces %s with the expected destination', async (path, user, target, heading) => {
  setSession(user);
  render(
    <StaticContext value={{ authContext: { session: null }, env: {} }}>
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
    const registration = screen.getByRole('link', { name: 'Need an account?' });
    expect(new URL(registration.href).searchParams.get('from')).toBe(path);
  }
});
