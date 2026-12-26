import { createQueryClient } from '../src/query-client.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from '../src/Api';
import uploadPhoto from '../src/upload-photo';
import { refetchSession, setSession } from './mock-auth-client';
import { StaticContext } from '../src/StaticContext';
import AuthContextProvider from '../src/AuthContextProvider';
import Header from '../src/Header';
import AppRoutes from '../src/AppRoutes';

vi.mock('../src/upload-photo', () => ({ default: vi.fn() }));
vi.mock('../src/Home', () => ({ default: () => <div>Home destination</div> }));
vi.mock('../src/Api', () => ({
  default: {
    auth: {
      logout: vi.fn(),
      register: vi.fn(),
      sendMagicLink: vi.fn(),
    },
    users: { get: vi.fn(), update: vi.fn() },
  },
}));

const email = 'member@example.com';
const profile = { id: 'member', firstName: 'Test', lastName: 'Member', email, isAdmin: false, emailVerified: true, banned: false };
const from = '/account?tab=profile#info';
const loginEntry = `/login?from=${encodeURIComponent(from)}`;

function Location () {
  const location = useLocation();
  return <output data-testid='location'>{location.pathname}{location.search}{location.hash}</output>;
}

function open (entry = '/login', { initialAuth = { session: null } } = {}) {
  const queryClient = createQueryClient({ queries: { retry: false }, mutations: { retry: false } });
  render(
    <StaticContext value={{ authContext: initialAuth, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[entry]}>
          <QueryClientProvider client={queryClient}>
            <MantineProvider>
              <AuthContextProvider>
                <Header opened={false} close={() => {}} toggle={() => {}} />
                <Location />
                <AppRoutes />
              </AuthContextProvider>
            </MantineProvider>
          </QueryClientProvider>
        </MemoryRouter>
      </UnheadProvider>
    </StaticContext>
  );
  return Object.assign(userEvent.setup(), { queryClient });
}

beforeEach(() => {
  vi.clearAllMocks();
  setSession(null);
  Api.auth.logout.mockImplementation(async () => { setSession(null); return { data: { status: true } }; });
  Api.auth.sendMagicLink.mockResolvedValue({ data: { status: true } });
  Api.auth.register.mockResolvedValue({ data: { status: true } });
});

describe('passwordless login', () => {
  it('submits the login email and original destination on Enter', async () => {
    const user = open(loginEntry);
    await user.type(screen.getByLabelText('Email', { exact: true }), `${email}{Enter}`);
    await waitFor(() => expect(Api.auth.sendMagicLink).toHaveBeenCalledWith(email, from));
  });

  it('keeps the email and destination when the login flow branches into registration', async () => {
    const user = open(loginEntry);
    await user.type(screen.getByLabelText('Email', { exact: true }), email);
    await user.click(screen.getByRole('link', { name: 'Need an account?' }));
    expect(screen.getByTestId('location').textContent).toBe(`/register?from=${encodeURIComponent(from)}`);
    expect(screen.getByLabelText('Email', { exact: true }).value).toBe(email);
    await user.type(screen.getByLabelText('First name'), 'Test');
    await user.type(screen.getByLabelText('Last name'), 'Member');
    await user.click(screen.getByRole('button', { name: 'Email me a registration link' }));
    await screen.findByText(/Check your inbox for a link to complete registration/);
    expect(Api.auth.register).toHaveBeenCalledWith({
      firstName: 'Test',
      lastName: 'Member',
      email,
      callbackURL: from,
    });
    expect(screen.getByTestId('location').textContent).toBe(loginEntry);
    await user.clear(screen.getByLabelText('Email'));
    expect(screen.queryByText(/Check your inbox for a link to complete registration/)).toBeNull();
    await user.type(screen.getByLabelText('Email'), email);
    expect(screen.queryByText(/Check your inbox for a link to complete registration/)).toBeNull();
  });

  it('handles an expired SDK session and preserves the protected destination', async () => {
    setSession(profile);
    open(from);
    await act(async () => setSession(null));
    await screen.findByRole('button', { name: 'Email me a login link' });
    expect(new URL(screen.getByRole('link', { name: 'Need an account?' }).getAttribute('href'), 'http://app.test').searchParams.get('from')).toBe(from);
    expect(screen.queryByRole('link', { name: 'Test!' })).toBeNull();
  });

  it('retries a failed initial session read on a protected page', async () => {
    setSession(null, { isPending: true });
    const user = open('/account');
    await screen.findByLabelText('Loading session');
    await act(async () => setSession(null, { error: new Error('Profile unavailable') }));
    await screen.findByText('Profile unavailable');
    refetchSession.mockImplementationOnce(async () => setSession(profile));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('link', { name: 'Test!' });
  });

  it('cancels private queries when the current account loses administrator access', async () => {
    const previous = { ...profile, isAdmin: true };
    setSession(previous);
    const user = open('/auth/magic-link?token=test-token');
    await screen.findByRole('link', { name: 'Admin' });
    user.queryClient.setQueryData(['users', previous.id], previous);
    user.queryClient.setQueryData(['plot-capabilities'], { canAssignCarers: true });
    user.queryClient.setQueryData(['plot-editor', previous.id, 'garden', true], { staffPermissionNotes: 'Staff only' });
    const publicGarden = { id: 'garden', stage: 'potential' };
    let completeGarden;
    const pendingGarden = user.queryClient.fetchQuery({
      queryKey: ['plot', 'garden', previous.id],
      queryFn: () => new Promise(resolve => { completeGarden = resolve; }),
    }).catch(() => {});
    let complete;
    const pending = user.queryClient.fetchQuery({
      queryKey: ['people', 'private-person'],
      queryFn: () => new Promise(resolve => { complete = resolve; }),
    }).catch(() => {});
    await act(async () => setSession(profile));
    await screen.findByRole('link', { name: 'Test!' });
    await act(async () => {
      complete({ email: 'private@example.com' });
      completeGarden(publicGarden);
      await pending;
      await pendingGarden;
    });
    expect(user.queryClient.getQueryData(['users', previous.id])).toBeUndefined();
    expect(user.queryClient.getQueryData(['plot-capabilities'])).toBeUndefined();
    expect(user.queryClient.getQueryData(['plot-editor', previous.id, 'garden', true])).toBeUndefined();
    expect(user.queryClient.getQueryData(['plot', 'garden', previous.id])).toBeUndefined();
    expect(user.queryClient.getQueryData(['people', 'private-person'])).toBeUndefined();
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull();
  });

  it('navigates through native verification only after confirming a magic link', async () => {
    const originalWindow = window;
    const assign = vi.fn();
    vi.stubGlobal('window', new Proxy(originalWindow, {
      get: (target, key) => key === 'location' ? { assign } : Reflect.get(target, key, target),
    }));
    try {
      const user = open(`/auth/magic-link?token=test-token&from=${encodeURIComponent(from)}`);
      expect(assign).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Log in' }));
      const url = new URL(assign.mock.calls[0][0], 'http://app.test');
      expect(url.pathname).toBe('/api/auth/magic-link/verify');
      expect(url.searchParams.get('token')).toBe('test-token');
      expect(url.searchParams.get('callbackURL')).toBe(from);
      expect(new URL(url.searchParams.get('errorCallbackURL'), url).searchParams.get('from')).toBe(from);
    } finally {
      vi.stubGlobal('window', originalWindow);
    }
  });
});

describe('initial session resolution', () => {
  it.each([
    ['matches', profile],
    ['signs out', null],
    ['changes account', { ...profile, id: 'other', firstName: 'Other' }],
  ])('uses the server profile until the SDK %s', async (_, next) => {
    setSession(null, { isPending: true });
    const { queryClient } = open('/account', { initialAuth: { session: { user: profile, session: { id: 'session-member' } } } });
    expect(screen.getByRole('link', { name: 'Test!' })).toBeTruthy();
    queryClient.setQueryData(['private'], 'cached');
    await act(async () => setSession(next));
    await screen.findByRole('link', { name: next ? `${next.firstName}!` : 'Log in' });
    expect(queryClient.getQueryData(['private'])).toBe(next === profile ? 'cached' : undefined);
    await act(async () => setSession(null, { isPending: true }));
    expect(screen.queryByRole('link', { name: 'Test!' })).toBeNull();
  });
});

describe('session refresh across tabs', () => {
  for (const { name, nextUser, clearCache } of [
    { name: 'another account signs in', nextUser: { ...profile, id: 'current', firstName: 'Current' }, clearCache: true },
    { name: 'the account signs out', nextUser: null, clearCache: true },
    { name: 'the same account refreshes its profile', nextUser: { ...profile, id: 'previous', firstName: 'Updated' }, clearCache: false },
  ]) {
    it(`${clearCache ? 'clears' : 'preserves'} cached data when ${name}`, async () => {
      const previous = { ...profile, id: 'previous', firstName: 'Previous' };
      setSession(previous);
      const user = open('/');
      await screen.findByRole('link', { name: 'Previous!' });
      user.queryClient.setQueryData(['users', previous.id], previous);
      user.queryClient.setQueryData(['plot-capabilities'], { canAssignCarers: true });
      const privatePerson = { email: 'private@example.com' };
      user.queryClient.setQueryData(['people', 'private-person'], privatePerson);
      let complete;
      const pending = user.queryClient.fetchQuery({
        queryKey: ['people', 'private-person'],
        queryFn: () => new Promise(resolve => { complete = resolve; }),
      }).catch(() => {});
      await act(async () => setSession(nextUser));
      await screen.findByRole('link', { name: nextUser ? `${nextUser.firstName}!` : 'Log in', exact: true });
      expect(user.queryClient.getQueryData(['users', previous.id])).toEqual(clearCache ? undefined : previous);
      expect(user.queryClient.getQueryData(['plot-capabilities'])).toEqual(clearCache ? undefined : { canAssignCarers: true });
      expect(user.queryClient.getQueryData(['people', 'private-person'])).toEqual(clearCache ? undefined : privatePerson);
      await act(async () => { complete(privatePerson); await pending; });
      expect(user.queryClient.getQueryData(['people', 'private-person'])).toEqual(clearCache ? undefined : privatePerson);
    });
  }
});

describe('leaving a session', () => {
  it('revokes the server session when logout precedes the first SDK snapshot', async () => {
    const session = { user: profile, session: { id: 'server-session' } };
    setSession(null, { isPending: true });
    Api.auth.logout.mockResolvedValueOnce({ data: { status: true } });
    const user = open('/account', { initialAuth: { session } });
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await screen.findByText('Home destination');
    expect(screen.getByRole('link', { name: 'Log in' })).toBeTruthy();
    await act(async () => setSession(profile, { data: session }));
    expect(screen.getByRole('link', { name: 'Log in' })).toBeTruthy();
  });

  it('keeps a newer session on its page when a previous logout finishes late', async () => {
    const logout = Promise.withResolvers();
    Api.auth.logout.mockReturnValueOnce(logout.promise);
    setSession(profile);
    const user = open('/account');
    await screen.findByText('My Account');
    await user.click(await screen.findByRole('button', { name: 'Log out' }));
    await screen.findByRole('button', { name: 'Logging out…' });
    await act(async () => setSession(profile, { data: { user: profile, session: { id: 'new-session' } } }));
    await screen.findByRole('button', { name: 'Log out' });
    user.queryClient.setQueryData(['private'], 'new session');
    await act(async () => logout.resolve({ data: { status: true } }));
    expect(screen.getByTestId('location').textContent).toBe('/account');
    expect(screen.getByRole('link', { name: 'Test!' })).toBeTruthy();
    expect(user.queryClient.getQueryData(['private'])).toBe('new session');
  });

  it('ignores an old profile save after logging out', async () => {
    const previous = { ...profile, id: 'previous', firstName: 'Previous', image: null, emailVerified: true };
    setSession(previous);
    let finishSave;
    const save = new Promise(resolve => { finishSave = resolve; });
    Api.users.update.mockReturnValue(save);
    Api.auth.logout.mockImplementation(async () => {
      setSession(null);
      return { data: { status: true } };
    });
    const user = open('/account');
    await user.type(await screen.findByLabelText('First name'), 'Edited');
    await user.click(screen.getByRole('button', { name: 'Submit', exact: true }));
    await waitFor(() => expect(Api.users.update).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await screen.findByText('Home destination');
    await screen.findByRole('link', { name: 'Log in', exact: true });
    await act(async () => { finishSave({ data: { ...previous, firstName: 'PreviousEdited' } }); await save; });
    expect(refetchSession).not.toHaveBeenCalled();
    expect(user.queryClient.getQueryData(['users', previous.id])).toBeUndefined();
    expect(screen.queryByRole('link', { name: 'PreviousEdited!' })).toBeNull();
  });

  it('keeps the confirmed avatar and retries a failed session refresh without resaving', async () => {
    setSession(profile);
    const saved = { ...profile, image: `${crypto.randomUUID()}.jpg`, imageUrl: '/saved.jpg' };
    const upload = Promise.withResolvers();
    uploadPhoto.mockReturnValueOnce(upload.promise).mockResolvedValueOnce(saved.image);
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    try {
      Api.users.update.mockResolvedValueOnce({ data: saved });
      refetchSession.mockImplementationOnce(async () => setSession(profile, { error: new Error('Offline') }));
      const user = open('/account');
      const submit = await screen.findByRole('button', { name: 'Submit' });
      await user.upload(document.querySelector('input[type=file]'), new File(['photo'], 'photo.jpg', { type: 'image/jpeg' }));
      await screen.findByText('Uploading photo…');
      expect(submit.disabled).toBe(true);
      await act(async () => upload.reject(new Error('Offline')));
      const retry = await screen.findByRole('button', { name: 'Retry upload' });
      expect(submit.disabled).toBe(true);
      await user.click(retry);
      await user.click(submit);
      await screen.findByText(/Your changes are saved/);
      expect(Api.users.update).toHaveBeenCalledWith(profile.id, { image: saved.image });
      expect(screen.getByAltText('Uploaded photo').getAttribute('src')).toBe('/saved.jpg');
      refetchSession.mockImplementationOnce(async () => setSession(saved));
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(screen.queryByText(/Your changes are saved/)).toBeNull();
      expect(Api.users.update).toHaveBeenCalledTimes(1);
    } finally {
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });
});
