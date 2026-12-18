import { createQueryClient } from '../src/query-client.js';
import { expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, Link } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../src/auth-client', async () => {
  const { createAuthClient } = await import('better-auth/react');
  const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchOptions: { customFetchImpl: mocks.fetch } });
  const { useSession, signIn, signOut, $store } = client;
  return { authClient: { useSession, signIn, signOut, $store, hydrateSession: vi.fn(client.hydrateSession) } };
});
vi.mock('../src/Api', async () => {
  const { authClient } = await import('../src/auth-client');
  return { default: { auth: { logout: () => authClient.signOut() } } };
});

import { authClient } from '../src/auth-client';
import { useAuthContext } from '../src/AuthContext';
import AuthContextProvider from '../src/AuthContextProvider';
import { RequireAuth, RequireGuest } from '../src/RouteGuards';
import { StaticContext } from '../src/StaticContext';

it('keeps logout final through failed refreshes and permits a new session for the same account', async () => {
  const profile = { id: 'member', firstName: 'Member', isAdmin: false, emailVerified: true, banned: false };
  let session = { user: profile, session: { id: 'revoked-session' } };
  const ssrSession = { user: profile, session: { id: 'revoked-session', userId: profile.id } };
  let unavailable = false;
  let failedRefreshes = 0;
  mocks.fetch.mockImplementation(async input => {
    const path = new URL(input).pathname;
    if (path.endsWith('/sign-out')) {
      unavailable = true;
      return Response.json({ success: true });
    }
    if (path.endsWith('/sign-in/email')) {
      unavailable = false;
      session = { user: profile, session: { id: 'new-session' } };
      return Response.json(session);
    }
    if (path.endsWith('/get-session')) {
      if (unavailable) {
        failedRefreshes++;
        return Response.json({ message: 'Session service unavailable' }, { status: 503 });
      }
      return Response.json(session);
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  authClient.hydrateSession(ssrSession);

  function Controls () {
    const { user, signOut } = useAuthContext();
    return (
      <>
        <output>{user ? user.firstName : 'Signed out'}</output>
        <button onClick={() => signOut.mutate()}>Log out</button>
        <button onClick={() => signOut.reset()}>Dismiss logout result</button>
        <Link to='/account'>Account</Link>
        <button onClick={() => authClient.signIn.email({ email: 'member@example.com', password: 'test' })}>Sign in again</button>
      </>
    );
  }
  const queryClient = createQueryClient({ queries: { retry: false } });
  render(
    <StaticContext value={{ authContext: { session: ssrSession } }}>
      <MemoryRouter initialEntries={['/account']}>
        <QueryClientProvider client={queryClient}>
          <MantineProvider>
            <AuthContextProvider>
              <Controls />
              <Routes>
                <Route element={<RequireAuth />}>
                  <Route path='/account' element={<div>Private account</div>} />
                </Route>
                <Route path='/' element={<div>Public home</div>} />
                <Route element={<RequireGuest />}>
                  <Route path='/login' element={<div>Public login</div>} />
                </Route>
              </Routes>
            </AuthContextProvider>
          </MantineProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </StaticContext>
  );
  const user = userEvent.setup();
  await screen.findByText('Private account');
  expect(screen.getByText('Member')).toBeTruthy();
  queryClient.setQueryData(['private', 'account'], profile);
  await user.click(screen.getByRole('button', { name: 'Log out' }));
  await waitFor(() => expect(failedRefreshes).toBeGreaterThan(0));
  // The SDK retains its prior snapshot on a 503. A revoked session must not
  // reload an old profile or block public screens while that snapshot remains.
  expect(authClient.$store.atoms.session.get().data.session.id).toBe('revoked-session');
  await screen.findByText('Public home');
  await user.click(screen.getByRole('button', { name: 'Dismiss logout result' }));
  expect(screen.getByText('Signed out')).toBeTruthy();
  expect(queryClient.getQueryData(['private', 'account'])).toBeUndefined();

  await user.click(screen.getByRole('link', { name: 'Account' }));
  await screen.findByText('Public login');
  await user.click(screen.getByRole('button', { name: 'Sign in again' }));
  await screen.findByText('Private account');
  expect(screen.getByText('Member')).toBeTruthy();
  expect(authClient.$store.atoms.session.get().data.session.id).toBe('new-session');
  expect(mocks.fetch.mock.calls.some(([url]) => String(url).includes('/api/users/me'))).toBe(false);
  expect(authClient.hydrateSession).toHaveBeenCalledTimes(1);
});
