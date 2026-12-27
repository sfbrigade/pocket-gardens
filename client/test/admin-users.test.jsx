import { createQueryClient } from 'src/query-client.js';
import { expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { ModalsProvider } from '@mantine/modals';
import { QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from 'src/Api';
import { AuthContext } from 'src/AuthContext';
import { clearAccountQueries } from 'src/auth-session';
import AdminUsersRoutes from 'src/Admin/Users/AdminUsersRoutes';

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

it('keeps users rows while paging, disables stale controls and retries a failed page', async () => {
  const next = Promise.withResolvers();
  const index = vi.spyOn(Api.users, 'index')
    .mockResolvedValueOnce({ data: [{ ...member, updatedAt: '2026-01-01' }], headers: { 'x-total-count': '75' } })
    .mockReturnValueOnce(next.promise)
    .mockResolvedValueOnce({ data: [], headers: { 'x-total-count': '25' } });
  const view = renderAdmin('/admin/users');
  await view.user.click(await screen.findByRole('link', { name: 'Last page' }));
  await screen.findByText('Loading page…');
  expect(screen.getByRole('cell', { name: member.firstName })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'First page' })).toBeNull();
  expect(screen.getByRole('button', { name: 'First page' }).disabled).toBe(true);
  await act(async () => next.reject(new Error('Offline')));
  await screen.findByText('Unable to load users.');
  expect(screen.queryByRole('cell', { name: member.firstName })).toBeNull();
  await view.user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('No users found.');
  expect(view.path).toBe('/admin/users?page=3');
  expect(screen.getByRole('link', { name: 'Back to page 1' }).getAttribute('href')).toBe('/admin/users?page=1');
  expect(index).toHaveBeenNthCalledWith(1, { offset: 0, pageSize: 25 }, expect.any(AbortSignal));
  expect(index).toHaveBeenNthCalledWith(2, { offset: 50, pageSize: 25 }, expect.any(AbortSignal));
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
