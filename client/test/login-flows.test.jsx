import { createQueryClient } from '../src/query-client.js';
import { ApiError } from '../src/api-error.js';
import { useEffect } from 'react';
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
import { useAuthContext } from '../src/AuthContext';
import AuthContextProvider from '../src/AuthContextProvider';
import Header from '../src/Header';
import AppRoutes from '../src/AppRoutes';

vi.mock('../src/upload-photo', () => ({ default: vi.fn() }));
vi.mock('../src/Home', () => ({ default: () => <div>Home destination</div> }));
vi.mock('../src/Api', () => ({
  default: {
    auth: {
      login: vi.fn(),
      logout: vi.fn(),
      register: vi.fn(),
      sendVerificationEmail: vi.fn(),
      verifyEmail: vi.fn(),
      sendMagicLink: vi.fn(),
    },
    passwords: { reset: vi.fn(), update: vi.fn() },
    users: { get: vi.fn(), update: vi.fn() },
    invites: { get: vi.fn() },
  },
}));

const email = 'member@example.com';
const profile = { id: 'member', firstName: 'Test', lastName: 'Member', email, isAdmin: false, emailVerified: true, banned: false };
const from = '/account?tab=profile#password';
const loginEntry = `/login?from=${encodeURIComponent(from)}`;

function Location () {
  const location = useLocation();
  return <output data-testid='location'>{location.pathname}{location.search}{location.hash}</output>;
}

function open (entry = '/login', { initialAuth = { session: null }, observer } = {}) {
  const queryClient = createQueryClient({ queries: { retry: false }, mutations: { retry: false } });
  render(
    <StaticContext value={{ authContext: initialAuth, env: { VITE_FEATURE_REGISTRATION: 'true' } }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[entry]}>
          <QueryClientProvider client={queryClient}>
            <MantineProvider>
              <AuthContextProvider>
                <Header opened={false} close={() => {}} toggle={() => {}} />
                <Location />
                {observer}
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
  Api.auth.login.mockImplementation(async () => { setSession(profile); return { data: { user: profile } }; });
  Api.auth.logout.mockImplementation(async () => { setSession(null); return { data: { status: true } }; });
  Api.auth.sendMagicLink.mockResolvedValue({ data: { status: true } });
  Api.auth.sendVerificationEmail.mockResolvedValue({ data: { status: true } });
  Api.auth.verifyEmail.mockResolvedValue({ data: { status: true } });
  Api.auth.register.mockResolvedValue({ data: { status: true } });
  Api.passwords.reset.mockResolvedValue({ data: { status: true } });
});

describe('login choices', () => {
  it('starts with email-link login and submits using Enter without requiring a password', async () => {
    const user = open(loginEntry);
    expect(screen.queryByLabelText('Password', { exact: true })).toBeNull();
    await user.type(screen.getByLabelText('Email', { exact: true }), `${email}{Enter}`);
    await waitFor(() => expect(Api.auth.sendMagicLink).toHaveBeenCalledWith(email, from));
    expect(Api.auth.login).not.toHaveBeenCalled();
  });

  it('does not submit an invalid email or an empty password', async () => {
    const user = open();
    await user.click(screen.getByRole('button', { name: 'Email me a login link' }));
    expect(Api.auth.sendMagicLink).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Email', { exact: true }), email);
    await user.click(screen.getByRole('radio', { name: 'Log in with password' }));
    await user.click(screen.getByRole('button', { name: 'Log in with password' }));
    expect(Api.auth.login).not.toHaveBeenCalled();
  });

  it('allows existing short passwords and returns to the requested page', async () => {
    const user = open(loginEntry);
    await user.type(screen.getByLabelText('Email', { exact: true }), email);
    await user.click(screen.getByRole('radio', { name: 'Log in with password' }));
    await user.type(screen.getByLabelText('Password', { exact: true }), 'test{Enter}');
    await waitFor(() => expect(Api.auth.login).toHaveBeenCalledWith(email, 'test'));
    expect(await screen.findByText('My Account')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe(from);
  });

  it('clears an email-link success notice when the email changes', async () => {
    const user = open();
    await user.type(screen.getByLabelText('Email', { exact: true }), `${email}{Enter}`);
    await screen.findByText(/a login link will arrive shortly/);
    await user.clear(screen.getByLabelText('Email', { exact: true }));
    expect(screen.queryByText(/a login link will arrive shortly/)).toBeNull();
  });

  it('clears an old verification error and resend action when the email changes', async () => {
    Api.auth.login.mockRejectedValue(new ApiError('Please verify your email before logging in.', { code: 'EMAIL_NOT_VERIFIED' }));
    const user = open();
    await user.type(screen.getByLabelText('Email', { exact: true }), email);
    await user.click(screen.getByRole('radio', { name: 'Log in with password' }));
    await user.type(screen.getByLabelText('Password', { exact: true }), 'a long password{Enter}');
    await screen.findByRole('button', { name: 'Resend verification email' });
    await user.clear(screen.getByLabelText('Email', { exact: true }));
    expect(screen.queryByRole('button', { name: 'Resend verification email' })).toBeNull();
    expect(screen.queryByText('Please verify your email before logging in.')).toBeNull();
  });

  it('keeps the email and clears old errors when switching methods', async () => {
    Api.auth.sendMagicLink.mockRejectedValue(new ApiError('Too many attempts. Please try again in a few minutes.'));
    const user = open();
    await user.type(screen.getByLabelText('Email', { exact: true }), `${email}{Enter}`);
    await screen.findByText(/Too many attempts/);
    await user.click(screen.getByRole('radio', { name: 'Log in with password' }));
    expect(screen.queryByText(/Too many attempts/)).toBeNull();
    expect(screen.getByLabelText('Email', { exact: true }).value).toBe(email);
  });

  it('returns to password login after saving a password', () => {
    open('/login?passwordReset=success');
    expect(screen.getByRole('radio', { name: 'Log in with password' }).checked).toBe(true);
    expect(screen.getByLabelText('Password', { exact: true })).toBeTruthy();
  });

  it('clears anonymous cached data and pending requests after explicit password login', async () => {
    const user = open(loginEntry);
    user.queryClient.setQueryData(['plot-capabilities'], { canAssignCarers: false });
    let complete;
    const pending = user.queryClient.fetchQuery({
      queryKey: ['people', 'private-person'],
      queryFn: () => new Promise(resolve => { complete = resolve; }),
    }).catch(() => {});
    await user.type(screen.getByLabelText('Email', { exact: true }), email);
    await user.click(screen.getByRole('radio', { name: 'Log in with password' }));
    await user.type(screen.getByLabelText('Password', { exact: true }), 'test{Enter}');
    await screen.findByText('My Account');
    await act(async () => { complete({ email: 'private@example.com' }); await pending; });
    expect(user.queryClient.getQueryData(['plot-capabilities'])).toBeUndefined();
    expect(user.queryClient.getQueryData(['people', 'private-person'])).toBeUndefined();
  });

  it('handles an expired SDK session and preserves the protected destination', async () => {
    setSession(profile);
    open(from);
    await act(async () => setSession(null));
    await screen.findByRole('button', { name: 'Email me a login link' });
    expect(new URL(screen.getByRole('link', { name: 'Forgot your password?' }).getAttribute('href'), 'http://app.test').searchParams.get('from')).toBe(from);
    expect(screen.queryByRole('link', { name: 'Test!' })).toBeNull();
  });

  it('hides the previous profile while the new identity profile is pending or fails', async () => {
    const previous = { ...profile, id: 'previous', firstName: 'Previous' };
    setSession(previous);
    const user = open('/account');
    await screen.findByRole('link', { name: 'Previous!' });
    user.queryClient.setQueryData(['users', previous.id], previous);
    await act(async () => setSession(null, { isPending: true }));
    expect(screen.queryByRole('link', { name: 'Previous!' })).toBeNull();
    await screen.findByLabelText('Loading session');
    await act(async () => setSession(null, { error: new Error('Profile unavailable') }));
    await screen.findByText('Profile unavailable');
    expect(user.queryClient.getQueryData(['users', previous.id])).toBeUndefined();
    refetchSession.mockImplementationOnce(async () => setSession(profile));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('link', { name: 'Test!' });
  });

  it('cancels private queries when the SDK changes identity', async () => {
    const previous = { ...profile, id: 'previous', firstName: 'Previous', isAdmin: true };
    setSession(previous);
    const user = open('/auth/magic-link?token=test-token');
    user.queryClient.setQueryData(['users', previous.id], previous);
    user.queryClient.setQueryData(['plot-capabilities'], { canAssignCarers: true });
    user.queryClient.setQueryData(['plot-editor', previous.id, 'garden', true], { staffPermissionNotes: 'Staff only' });
    const publicGarden = { id: 'garden', stage: 'potential' };
    let completeGarden;
    const pendingGarden = user.queryClient.fetchQuery({
      queryKey: ['plot', 'garden'],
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
    expect(user.queryClient.getQueryData(['plot', 'garden'])).toEqual(publicGarden);
    expect(user.queryClient.getQueryData(['people', 'private-person'])).toBeUndefined();
    expect(screen.queryByRole('link', { name: 'Previous!' })).toBeNull();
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

  it('prevents duplicate requests and method changes while an email link is being sent', async () => {
    let complete;
    Api.auth.sendMagicLink.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const user = open();
    await user.type(screen.getByLabelText('Email', { exact: true }), `${email}{Enter}`);
    expect(screen.getByLabelText('Email', { exact: true }).matches(':disabled')).toBe(true);
    expect(screen.getByRole('radio', { name: 'Log in with password' }).matches(':disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Email me a login link' }));
    expect(Api.auth.sendMagicLink).toHaveBeenCalledTimes(1);
    await act(async () => complete({ data: { status: true } }));
  });
});

describe('verification and recovery branches', () => {
  for (const method of ['password', 'magic-link']) {
    it(`keeps the invitation and return destination through ${method} registration`, async () => {
      Api.invites.get.mockResolvedValue({ data: { email } });
      const user = open(`/invites/invitation-id?from=${encodeURIComponent(from)}`);
      await user.type(await screen.findByLabelText('First name'), 'Test');
      await user.type(screen.getByLabelText('Last name'), 'Member');
      if (method === 'password') {
        await user.click(screen.getByRole('radio', { name: 'Register with password' }));
        await user.type(screen.getByLabelText('Password', { exact: true }), 'a long password');
      }
      await user.click(screen.getByRole('button', { name: method === 'password' ? 'Register with password' : 'Email me a registration link' }));
      await waitFor(() => expect(Api.auth.register).toHaveBeenCalledWith(expect.objectContaining({
        email,
        inviteId: 'invitation-id',
        registrationMethod: method,
        callbackURL: method === 'password' ? `/login?from=${encodeURIComponent(from)}` : from,
      })));
      expect(await screen.findByText(method === 'password'
        ? 'Please check your email to verify your account before logging in.'
        : /Check your inbox for a link to complete registration/)).toBeTruthy();
      expect(screen.getByTestId('location').textContent).toBe(`/login?from=${encodeURIComponent(from)}`);
    });
  }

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
    expect(Api.auth.register).toHaveBeenCalledWith(expect.objectContaining({ email, registrationMethod: 'magic-link', callbackURL: from }));
    expect(screen.getByTestId('location').textContent).toBe(`/login?from=${encodeURIComponent(from)}`);
  });

  it('keeps the resend action available after a temporary verification delivery failure', async () => {
    Api.auth.login.mockRejectedValue(new ApiError('Please verify your email before logging in.', { code: 'EMAIL_NOT_VERIFIED' }));
    Api.auth.sendVerificationEmail.mockRejectedValueOnce(new ApiError('Email delivery failed. Please try again.'));
    const user = open();
    await user.type(screen.getByLabelText('Email', { exact: true }), email);
    await user.click(screen.getByRole('radio', { name: 'Log in with password' }));
    await user.type(screen.getByLabelText('Password', { exact: true }), 'a long password{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Resend verification email' }));
    await screen.findByText('Email delivery failed. Please try again.');
    await user.click(screen.getByRole('button', { name: 'Resend verification email' }));
    expect(await screen.findByText('Please check your email for a verification link.')).toBeTruthy();
  });

  it('resends verification with the intended return page', async () => {
    Api.auth.login.mockRejectedValue(new ApiError('Please verify your email before logging in.', { code: 'EMAIL_NOT_VERIFIED' }));
    const user = open(loginEntry);
    await user.type(screen.getByLabelText('Email', { exact: true }), email);
    await user.click(screen.getByRole('radio', { name: 'Log in with password' }));
    await user.type(screen.getByLabelText('Password', { exact: true }), 'a long password{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Resend verification email' }));
    await waitFor(() => expect(Api.auth.sendVerificationEmail).toHaveBeenCalledWith(email, `/login?from=${encodeURIComponent(from)}`));
    expect(Api.auth.login).toHaveBeenCalledTimes(1);
  });

  it('opens password recovery from the account with the profile email and return path', async () => {
    setSession(profile);
    const user = open('/account');
    await user.click(await screen.findByRole('link', { name: 'Set or reset your password' }));
    expect(screen.getByTestId('location').textContent).toBe('/passwords/forgot?from=%2Faccount');
    expect(screen.getByLabelText('Email', { exact: true }).value).toBe(email);
  });

  it('retains the email and return page when opening and leaving password recovery', async () => {
    const user = open(loginEntry);
    await user.type(screen.getByLabelText('Email', { exact: true }), email);
    await user.click(screen.getByRole('link', { name: 'Forgot your password?' }));
    expect(screen.getByLabelText('Email', { exact: true }).value).toBe(email);
    expect(new URL(screen.getByRole('link', { name: /Back to login/ }).getAttribute('href'), 'http://app.test').searchParams.get('from')).toBe(from);
    await user.click(screen.getByRole('button', { name: 'Email me a password link' }));
    await waitFor(() => expect(Api.passwords.reset).toHaveBeenCalledWith(email, `/passwords/reset?from=${encodeURIComponent(from)}`));
    await user.click(screen.getByRole('link', { name: /Back to login/ }));
    expect(screen.getByRole('radio', { name: 'Log in with password' }).checked).toBe(true);
    expect(screen.getByLabelText('Email', { exact: true }).value).toBe(email);
  });

  it('clears a recovery error when the email is edited', async () => {
    Api.passwords.reset.mockRejectedValueOnce(new ApiError('Temporary network failure.'));
    const user = open('/passwords/forgot');
    await user.type(screen.getByLabelText('Email', { exact: true }), `${email}{Enter}`);
    await screen.findByText('Temporary network failure.');
    await user.clear(screen.getByLabelText('Email', { exact: true }));
    expect(screen.queryByText('Temporary network failure.')).toBeNull();
  });

  it('opens password login with the same destination after email verification', async () => {
    const user = open(`/auth/verify-email?token=test-token&from=${encodeURIComponent(from)}`);
    await user.click(screen.getByRole('button', { name: 'Verify email' }));
    await screen.findByText('Your email has been verified. You can now log in.');
    expect(screen.getByRole('radio', { name: 'Log in with password' }).checked).toBe(true);
    expect(screen.getByTestId('location').textContent).toBe(`/login?from=${encodeURIComponent(from)}`);
  });

  for (const [code, message] of [
    ['BANNED_USER', 'Your account has been deactivated.'],
    ['REGISTRATION_CLOSED', 'Registration is closed. A valid invitation is required.'],
    ['INVALID_INVITATION', 'This invitation is invalid or no longer available.'],
    ['__proto__', 'This link is invalid or has expired. Please request a new one.'],
  ]) {
    it(`shows the ${code} callback error with a safe return link`, async () => {
      const user = open(`/auth/magic-link?error=${code}&from=${encodeURIComponent(from)}`);
      await screen.findByText(message);
      expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
      await user.click(screen.getByRole('link', { name: 'Back to login' }));
      expect(screen.getByTestId('location').textContent).toBe(`/login?from=${encodeURIComponent(from)}`);
    });
  }

  it('keeps email confirmation available when a signed-in profile read fails', async () => {
    setSession(profile, { error: new Error('Profile service unavailable') });
    const user = open(`/auth/magic-link?error=INVALID_TOKEN&from=${encodeURIComponent(from)}`);
    await screen.findByText('This link is invalid or has expired. Please request a new one.');
    expect(screen.queryByText('Profile service unavailable')).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Back to login' }));
    await screen.findByRole('button', { name: 'Email me a login link' });
  });

  it('retains the destination when requesting another expired login link', async () => {
    const user = open(`/auth/magic-link?error=INVALID_TOKEN&from=${encodeURIComponent(from)}`);
    await screen.findByText(/This link is invalid or has expired/);
    await user.click(screen.getByRole('link', { name: /Back to login|Request a new login link/ }));
    expect(screen.getByTestId('location').textContent).toBe(`/login?from=${encodeURIComponent(from)}`);
  });

  it('retains the email and selects password login after password registration', async () => {
    const user = open('/register');
    await user.type(screen.getByLabelText('First name'), 'Test');
    await user.type(screen.getByLabelText('Last name'), 'Member');
    await user.type(screen.getByLabelText('Email', { exact: true }), email);
    await user.click(screen.getByRole('radio', { name: 'Register with password' }));
    await user.type(screen.getByLabelText('Password', { exact: true }), 'a long password{Enter}');
    await screen.findByText('Please check your email to verify your account before logging in.');
    expect(screen.getByRole('radio', { name: 'Log in with password' }).checked).toBe(true);
    expect(screen.getByLabelText('Email', { exact: true }).value).toBe(email);
  });

  it('does not submit a missing reset token and retains the return page when requesting another', async () => {
    const user = open(`/passwords/reset?from=${encodeURIComponent(from)}`);
    expect(screen.queryByRole('button', { name: 'Save password' })).toBeNull();
    expect(Api.passwords.update).not.toHaveBeenCalled();
    await user.click(screen.getByRole('link', { name: 'Request another?' }));
    expect(screen.getByTestId('location').textContent).toBe(`/passwords/forgot?from=${encodeURIComponent(from)}`);
  });

  it('offers another link to the same destination after a reset token is rejected', async () => {
    Api.passwords.update.mockRejectedValueOnce(new ApiError('This link has expired.'));
    const user = open(`/passwords/reset?token=expired&from=${encodeURIComponent(from)}`);
    await user.type(screen.getByLabelText('New password'), 'new password{Enter}');
    await screen.findByText('This link has expired.');
    const recovery = screen.getByRole('link', { name: 'Request another?' });
    expect(new URL(recovery.href).searchParams.get('from')).toBe(from);
  });

  it('reloads into password login with the intended destination after a successful reset', async () => {
    const originalWindow = window;
    const assign = vi.fn();
    vi.stubGlobal('window', new Proxy(originalWindow, {
      get: (target, key) => key === 'location' ? { assign } : Reflect.get(target, key, target),
    }));
    Api.passwords.update.mockResolvedValueOnce({ data: { status: true } });
    try {
      const user = open(`/passwords/reset?token=test-token&from=${encodeURIComponent(from)}`);
      await user.type(screen.getByLabelText('New password'), 'a new long password{Enter}');
      await waitFor(() => expect(assign).toHaveBeenCalledWith(`/login?passwordReset=success&from=${encodeURIComponent(from)}`));
      expect(Api.passwords.update).toHaveBeenCalledWith('test-token', 'a new long password');
    } finally {
      vi.stubGlobal('window', originalWindow);
    }
  });
});

it('preserves the auth context value across public navigation', async () => {
  const observed = vi.fn();
  function Observer () {
    const auth = useAuthContext();
    useEffect(() => { observed(auth); }, [auth]);
    return null;
  }
  const user = open('/login', { observer: <Observer /> });
  await user.click(screen.getByRole('link', { name: 'Forgot your password?' }));
  await screen.findByRole('button', { name: 'Email me a password link' });
  expect(observed).toHaveBeenCalledTimes(1);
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
    it(`${clearCache ? 'clears' : 'preserves'} cached data when focus returns and ${name}`, async () => {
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

  for (const switchAccount of [false, true]) {
    it(`ignores an old profile save after ${switchAccount ? 'logging in as another account' : 'logging out'}`, async () => {
      const previous = { ...profile, id: 'previous', firstName: 'Previous', image: null, emailVerified: true };
      const current = { ...profile, id: 'current', firstName: 'Current' };
      setSession(previous);
      let finishSave;
      const save = new Promise(resolve => { finishSave = resolve; });
      Api.users.update.mockReturnValue(save);
      Api.auth.logout.mockImplementation(async () => {
        setSession(null);
        return { data: { status: true } };
      });
      Api.auth.login.mockImplementation(async () => {
        setSession(current);
        return { data: current };
      });
      const user = open('/account');
      await user.type(await screen.findByLabelText('First name'), 'Edited');
      await user.click(screen.getByRole('button', { name: 'Submit', exact: true }));
      await waitFor(() => expect(Api.users.update).toHaveBeenCalled());
      await user.click(screen.getByRole('button', { name: 'Log out' }));
      await screen.findByText('Home destination');
      await screen.findByRole('link', { name: 'Log in', exact: true });
      if (switchAccount) {
        await user.click(screen.getByRole('link', { name: 'Log in', exact: true }));
        await user.type(screen.getByLabelText('Email', { exact: true }), email);
        await user.click(screen.getByRole('radio', { name: 'Log in with password' }));
        await user.type(screen.getByLabelText('Password', { exact: true }), 'a long password{Enter}');
        await screen.findByRole('link', { name: 'Current!' });
      }
      await act(async () => { finishSave({ data: { ...previous, firstName: 'PreviousEdited' } }); await save; });
      expect(refetchSession).not.toHaveBeenCalled();
      expect(user.queryClient.getQueryData(['users', previous.id])).toBeUndefined();
      expect(screen.queryByRole('link', { name: 'PreviousEdited!' })).toBeNull();
    });
  }

  it('refreshes the session for an uppercase self-edit without resubmitting a legacy avatar', async () => {
    const current = { ...profile, id: crypto.randomUUID(), isAdmin: true, image: 'legacy.jpg' };
    const updated = { ...current, firstName: 'Updated' };
    setSession(current);
    Api.users.update.mockResolvedValueOnce({ data: updated });
    refetchSession.mockImplementationOnce(async () => setSession(updated));
    const user = open(`/admin/users/${current.id.toUpperCase()}`);
    const firstName = await screen.findByLabelText('First name');
    await user.clear(firstName);
    await user.type(firstName, updated.firstName);
    await user.click(screen.getByRole('button', { name: 'Submit', exact: true }));
    expect(await screen.findByText('Your account has been updated!')).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'Updated!' })).toBeTruthy();
    expect(refetchSession).toHaveBeenCalledTimes(1);
    expect(Api.users.get).not.toHaveBeenCalled();
    expect(Api.users.update).toHaveBeenCalledWith(current.id, { firstName: updated.firstName });
  });

  it('keeps the confirmed avatar and retries a failed session refresh without resaving', async () => {
    setSession(profile);
    const saved = { ...profile, image: `${crypto.randomUUID()}.jpg`, imageUrl: '/saved.jpg' };
    const upload = Promise.withResolvers();
    uploadPhoto.mockReturnValueOnce(upload.promise).mockResolvedValueOnce(saved.image);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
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
  });

  it('uses the shared logout action to switch accounts without leaving an invitation', async () => {
    const invitedEmail = 'invited@example.com';
    setSession(profile);
    Api.invites.get.mockResolvedValue({ data: { email: invitedEmail } });
    Api.auth.logout.mockImplementationOnce(async () => {
      setSession(null);
      return { data: { status: true } };
    });
    const inviteEntry = `/invites/invitation-id?from=${encodeURIComponent(from)}`;
    const user = open(inviteEntry);
    expect((await screen.findByRole('link', { name: 'Back to your account' })).getAttribute('href')).toBe('/account');
    await user.click(await screen.findByRole('button', { name: 'Log out to accept invitation' }));
    expect(await screen.findByLabelText('Email', { exact: true })).toBeTruthy();
    expect(screen.getByLabelText('Email', { exact: true }).value).toBe(invitedEmail);
    expect(screen.getByTestId('location').textContent).toBe(inviteEntry);
    expect(screen.getByRole('link', { name: 'Back to login' }).getAttribute('href')).toBe(loginEntry);
    expect(screen.queryByRole('link', { name: 'Test!' })).toBeNull();
    expect(Api.auth.logout).toHaveBeenCalledTimes(1);
  });

  it('keeps the current user signed in and limits a logout error to that session', async () => {
    setSession(profile);
    Api.auth.logout.mockRejectedValueOnce(new ApiError('Unable to log out. Please try again.'));
    const user = open('/account');
    await user.click(await screen.findByRole('button', { name: 'Log out' }));
    expect(await screen.findByText('Unable to log out. Please try again.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Test!' })).toBeTruthy();

    await act(async () => setSession(null));
    await screen.findByRole('button', { name: 'Email me a login link' });
    expect(screen.queryByText('Unable to log out. Please try again.')).toBeNull();
  });

  it('clears cached private profiles on logout before another account can log in', async () => {
    setSession(profile);
    Api.auth.logout.mockImplementationOnce(async () => {
      setSession(null);
      return { data: { status: true } };
    });
    const user = open('/account');
    await screen.findByRole('button', { name: 'Log out' });
    user.queryClient.setQueryData(['users', profile.id], profile);
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await screen.findByText('Home destination');
    await waitFor(() => {
      expect(user.queryClient.getQueryData(['users', profile.id])).toBeUndefined();
      expect(screen.queryByRole('link', { name: 'Test!' })).toBeNull();
      expect(screen.getByRole('link', { name: 'Log in' })).toBeTruthy();
    });
  });
});
