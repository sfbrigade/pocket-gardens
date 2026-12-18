import { createQueryClient } from '../src/query-client.js';
import { ApiError } from '../src/api-error.js';
import { expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { ModalsProvider } from '@mantine/modals';
import { QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from '../src/Api';
import { AuthContext } from '../src/AuthContext';
import { clearAccountQueries } from '../src/auth-session';
import AdminInvitesRoutes from '../src/Admin/Invites/AdminInvitesRoutes';
import AdminUsersRoutes from '../src/Admin/Users/AdminUsersRoutes';

const admin = { id: 'admin-1', firstName: 'Ada', lastName: 'Admin', email: 'ada@example.test', isAdmin: true, emailVerified: true };
const member = { id: 'member-2', firstName: 'Ben', lastName: 'Gardener', email: 'ben@example.test', isAdmin: false, emailVerified: true };

function renderAdmin (initialEntry) {
  const queryClient = createQueryClient({ queries: { retry: false } });
  const refetchProfile = vi.fn();
  const user = userEvent.setup();
  let location;
  let navigate;

  function TrackNavigation () {
    location = useLocation();
    navigate = useNavigate();
    return null;
  }

  render(
    <UnheadProvider head={createHead()}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <QueryClientProvider client={queryClient}>
          <MantineProvider>
            <ModalsProvider>
              <TrackNavigation />
              <AuthContext value={{ user: admin, refetchProfile }}>
                <Routes>
                  <Route path='/admin/invites/*' element={<AdminInvitesRoutes />} />
                  <Route path='/admin/users/*' element={<AdminUsersRoutes />} />
                </Routes>
              </AuthContext>
            </ModalsProvider>
          </MantineProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </UnheadProvider>
  );

  return {
    queryClient,
    refetchProfile,
    user,
    get path () { return location.pathname + location.search; },
    navigate: (to) => act(async () => { navigate(to); }),
  };
}

it('renders AdminUsersList loading indicator inside a table row and normalizes invalid page params', async () => {
  const pending = Promise.withResolvers();
  const index = vi.spyOn(Api.users, 'index').mockReturnValueOnce(pending.promise);

  renderAdmin('/admin/users?page=not-a-number');
  expect(index).toHaveBeenCalledWith(1, expect.any(AbortSignal));

  expect(document.querySelector('tbody > td')).toBeNull();
  const loadingCell = document.querySelector('tbody > tr > td[colspan="5"]');
  expect(loadingCell).toBeTruthy();

  await act(async () => {
    pending.resolve({
      data: [{ id: 'u1', firstName: 'Alice', lastName: 'Smith', email: 'alice@example.com', isAdmin: true }],
    });
  });

  expect(await screen.findByRole('cell', { name: 'Alice' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: 'Admin' })).toBeTruthy();
});

it('keeps AdminUsersList pagination in the query cache per page when an earlier request resolves late', async () => {
  const page1 = Promise.withResolvers();
  vi.spyOn(Api.users, 'index')
    .mockReturnValueOnce(page1.promise)
    .mockResolvedValueOnce({
      data: [{ id: 'u2', firstName: 'Bob', lastName: 'Jones', email: 'bob@example.com', isAdmin: false }],
      headers: { link: '</api/users?page=2>; rel="last"' },
    });

  const view = renderAdmin('/admin/users?page=1');
  await view.navigate('/admin/users?page=2');
  expect(await screen.findByRole('cell', { name: 'Bob' })).toBeTruthy();

  await act(async () => {
    page1.resolve({
      data: [{ id: 'u1', firstName: 'Alice', lastName: 'Smith', email: 'alice@example.com', isAdmin: false }],
      headers: { link: '</api/users?page=5>; rel="last"' },
    });
  });

  expect(screen.getByRole('cell', { name: 'Bob' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '5' })).toBeNull();
});

it('displays form errors without unhandled rejection and shows flash state after creating an invite', async () => {
  vi.spyOn(Api.invites, 'index').mockResolvedValue({ data: [] });
  const create = vi.spyOn(Api.invites, 'create')
    .mockRejectedValueOnce(new ApiError('An invite already exists for this email.'))
    .mockResolvedValueOnce({ data: { id: 'inv-1' } });

  const view = renderAdmin('/admin/invites/new');

  await view.user.type(screen.getByLabelText('First name'), 'Alice');
  await view.user.type(screen.getByLabelText('Email'), 'alice@example.com');
  await view.user.click(screen.getByRole('button', { name: 'Submit' }));

  expect(await screen.findByText('An invite already exists for this email.')).toBeTruthy();
  expect(view.path).toBe('/admin/invites/new');

  await view.user.click(screen.getByRole('button', { name: 'Submit' }));

  expect(await screen.findByText('Invite sent!')).toBeTruthy();
  expect(view.path).toBe('/admin/invites');
  expect(create).toHaveBeenCalledTimes(2);
});

it('resends and revokes invites via mutations without in-place cache mutation and surfaces errors', async () => {
  const invite = Object.freeze({
    id: 'inv-1',
    firstName: 'Alice',
    lastName: null,
    email: 'alice@example.com',
    personId: 'person-1',
    updatedAt: '2026-01-01T00:00:00Z',
  });
  const resentInvite = Object.freeze({
    ...invite,
    updatedAt: '2026-02-01T00:00:00Z',
  });

  const index = vi.spyOn(Api.invites, 'index')
    .mockResolvedValueOnce({ data: [invite] })
    .mockResolvedValueOnce({ data: [resentInvite] })
    .mockResolvedValueOnce({ data: [] });
  const resend = vi.spyOn(Api.invites, 'resend').mockResolvedValueOnce({ status: 200, data: resentInvite });
  const revoke = vi.spyOn(Api.invites, 'revoke')
    .mockRejectedValueOnce(new Error('Gone'))
    .mockResolvedValueOnce({ status: 200, data: invite });

  const view = renderAdmin('/admin/invites?page=0');
  const invalidateSpy = vi.spyOn(view.queryClient, 'invalidateQueries');

  expect(index).toHaveBeenCalledWith(1, expect.any(AbortSignal));
  expect(await screen.findByRole('cell', { name: 'Alice' })).toBeTruthy();

  await view.user.click(screen.getByRole('button', { name: /Resend\s+Invite/ }));
  expect(await screen.findByText('Alice <alice@example.com>?')).toBeTruthy();
  await view.user.click(screen.getByRole('button', { name: 'Yes' }));

  await waitFor(() => {
    expect(resend).toHaveBeenCalledWith('inv-1');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['invites'] });
    expect(index).toHaveBeenCalledTimes(2);
  });
  expect(invite.updatedAt).toBe('2026-01-01T00:00:00Z');

  await view.user.click(screen.getByRole('button', { name: /Revoke\s+Invite/ }));
  await view.user.click(screen.getByRole('button', { name: 'Yes' }));
  expect(await screen.findByText('Unable to revoke invite.')).toBeTruthy();

  await view.user.click(screen.getByRole('button', { name: /Revoke\s+Invite/ }));
  await view.user.click(screen.getByRole('button', { name: 'Yes' }));

  await waitFor(() => {
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['people'] });
    expect(screen.queryByRole('cell', { name: 'Alice' })).toBeNull();
    expect(screen.queryByText('Unable to revoke invite.')).toBeNull();
  });
});

it.each(['users', 'invites'])('keeps %s pagination outside the table scroll container', async resource => {
  vi.spyOn(Api[resource], 'index').mockResolvedValue({
    data: [{ ...member, updatedAt: '2026-01-01T00:00:00Z' }],
    headers: { link: `</api/${resource}?page=2>; rel="last"` },
  });
  renderAdmin(`/admin/${resource}?page=1`);
  const page = await screen.findByRole('link', { name: '2' });
  expect(page.getAttribute('href')).toBe(`/admin/${resource}?page=2`);
  const scroller = screen.getByRole('table').closest('.mantine-TableScrollContainer-scrollContainer');
  expect(scroller).toBeTruthy();
  expect(scroller.contains(page)).toBe(false);
});

it.each([
  { account: admin, title: 'My Account', notice: 'Your account has been updated!' },
  { account: member, title: 'Edit Profile', notice: 'Profile updated!' },
])('shows "$title" and updates the correct profile on /admin/users/$account.id', async ({ account, title, notice }) => {
  const updated = { ...account, firstName: 'Updated' };
  vi.spyOn(Api.users, 'get').mockResolvedValueOnce({ data: account }).mockResolvedValue({ data: updated });
  vi.spyOn(Api.users, 'update').mockResolvedValue({ data: updated });
  const { user, refetchProfile } = renderAdmin(`/admin/users/${account.id}`);

  expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
  await waitFor(() => expect(document.title).toBe(title));
  const editingSelf = account.id === admin.id;
  expect(screen.queryByText('Sign-in options') !== null).toBe(editingSelf);
  expect(screen.getByText('Administrator access')).toBeTruthy();

  const firstName = screen.getByLabelText('First name');
  await user.clear(firstName);
  await user.type(firstName, updated.firstName);
  await user.click(screen.getByRole('button', { name: 'Submit' }));
  expect(await screen.findByText(notice)).toBeTruthy();
  expect(Api.users.update).toHaveBeenCalledWith(account.id, expect.objectContaining({ firstName: updated.firstName }));
  expect(refetchProfile).toHaveBeenCalledTimes(editingSelf ? 1 : 0);
  if (editingSelf) expect(Api.users.get).not.toHaveBeenCalled();
});

it('caches plain users and keeps a confirmed role when the background refresh fails', async () => {
  const get = vi.spyOn(Api.users, 'get').mockResolvedValueOnce({ data: member }).mockRejectedValue(new Error('Offline'));
  vi.spyOn(Api.users, 'setRole').mockResolvedValue({ data: { user: { role: 'user,admin' } } });
  const { user, queryClient } = renderAdmin('/admin/users/' + member.id);
  const checkbox = await screen.findByRole('checkbox', { name: 'Is an Administrator?' });
  expect(get).toHaveBeenCalledWith(member.id, expect.any(AbortSignal));
  expect(queryClient.getQueryData(['users', member.id])).toEqual(member);
  await user.click(checkbox);
  await user.click(screen.getByRole('button', { name: 'Save administrator access' }));
  await screen.findByText('Administrator access has been updated.');
  await waitFor(() => expect(queryClient.getQueryState(['users', member.id]).status).toBe('error'));
  expect(queryClient.getQueryData(['users', member.id])).toEqual({ ...member, isAdmin: true });
  expect(checkbox.checked).toBe(true);
});

it.each(['users', 'invites'])('keeps %s rows while paging, disables stale controls and retries a failed page', async resource => {
  const next = Promise.withResolvers();
  vi.spyOn(Api[resource], 'index')
    .mockResolvedValueOnce({ data: [{ ...member, updatedAt: '2026-01-01' }], headers: { link: '</api/list?page=3>; rel="last"' } })
    .mockReturnValueOnce(next.promise)
    .mockResolvedValueOnce({ data: [] });
  const view = renderAdmin('/admin/' + resource);
  await view.user.click(await screen.findByRole('link', { name: '2' }));
  await screen.findByText('Loading page…');
  expect(screen.getByRole('cell', { name: member.firstName })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '3' })).toBeNull();
  expect(screen.getByRole('button', { name: '3' }).disabled).toBe(true);
  if (resource === 'invites') {
    expect(screen.getByRole('button', { name: /Resend\s+Invite/ }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: /Revoke\s+Invite/ }).disabled).toBe(true);
  }
  await act(async () => next.reject(new Error('Offline')));
  await screen.findByText('Unable to load ' + resource + '.');
  expect(screen.queryByRole('cell', { name: member.firstName })).toBeNull();
  await view.user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('No ' + resource + ' found.');
  expect(view.path).toBe('/admin/' + resource + '?page=2');
});

it('ignores a late role change after a different session loads the same member', async () => {
  const pending = Promise.withResolvers();
  vi.spyOn(Api.users, 'get').mockResolvedValue({ data: member });
  const setRole = vi.spyOn(Api.users, 'setRole').mockReturnValue(pending.promise);
  const { user, queryClient } = renderAdmin('/admin/users/' + member.id);
  await user.click(await screen.findByRole('checkbox', { name: 'Is an Administrator?' }));
  await user.click(screen.getByRole('button', { name: 'Save administrator access' }));
  await waitFor(() => expect(setRole).toHaveBeenCalledTimes(1));
  clearAccountQueries(queryClient);
  const newer = { ...member, firstName: 'Updated elsewhere' };
  queryClient.setQueryData(['users', member.id], newer);
  await act(async () => pending.resolve({ data: { user: { role: 'admin' } } }));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(queryClient.getQueryData(['users', member.id])).toEqual(newer);
  expect(queryClient.getQueryState(['users', member.id]).isInvalidated).toBe(false);
});
