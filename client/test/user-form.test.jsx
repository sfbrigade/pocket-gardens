import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from '../src/Api';
import { authContext } from '../src/AuthContext';
import { profileKey } from '../src/auth-session';
import UserForm from '../src/Users/UserForm';

const adminUser = {
  id: 'admin-1',
  firstName: 'Ada',
  lastName: 'Admin',
  email: 'ada@example.test',
  picture: null,
  pictureUrl: null,
  isAdmin: true,
  emailVerified: true,
};

const otherUser = {
  id: 'member-2',
  firstName: 'Ben',
  lastName: 'Gardener',
  email: 'ben@example.test',
  picture: null,
  pictureUrl: null,
  isAdmin: false,
  emailVerified: true,
};

function renderEditor ({ initialEntry, currentUser }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  queryClient.setQueryData(profileKey(currentUser.id), currentUser);
  const head = createHead();
  render(
    <UnheadProvider head={head}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <QueryClientProvider client={queryClient}>
          <MantineProvider>
            <authContext.Provider value={{ user: currentUser, isPending: false, profileError: null, refetchProfile: vi.fn(), signOut: { mutate: vi.fn() } }}>
              <Routes>
                <Route path='/account' element={<UserForm />} />
                <Route path='/admin/users/:userId' element={<UserForm />} />
              </Routes>
            </authContext.Provider>
          </MantineProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </UnheadProvider>
  );
  return { user: userEvent.setup(), queryClient };
}

beforeEach(() => {
  document.title = '';
  vi.restoreAllMocks();
});

it('shows My Account, sign-in options, and self update notice when editing your own account', async () => {
  const updated = { ...adminUser, firstName: 'Adeline' };
  vi.spyOn(Api.users, 'get').mockResolvedValue({ data: adminUser });
  vi.spyOn(Api.users, 'update').mockResolvedValue({ data: updated });

  const { user, queryClient } = renderEditor({ initialEntry: '/admin/users/admin-1', currentUser: adminUser });

  expect(await screen.findByRole('heading', { name: 'My Account' })).toBeTruthy();
  await waitFor(() => expect(document.title).toBe('My Account'));
  expect(screen.getByText('Sign-in options')).toBeTruthy();
  expect(screen.getByText('Administrator access')).toBeTruthy();

  const firstName = screen.getByLabelText('First name');
  await user.clear(firstName);
  await user.type(firstName, 'Adeline');
  await user.click(screen.getByRole('button', { name: 'Submit' }));

  expect(await screen.findByText('Your account has been updated!')).toBeTruthy();
  expect(queryClient.getQueryData(profileKey(adminUser.id))).toEqual(updated);
});

it('shows Edit Profile, hides sign-in options, and shows profile update notice when an admin edits another user', async () => {
  const updated = { ...otherUser, firstName: 'Benjamin' };
  vi.spyOn(Api.users, 'get').mockResolvedValue({ data: otherUser });
  vi.spyOn(Api.users, 'update').mockResolvedValue({ data: updated });

  const { user, queryClient } = renderEditor({ initialEntry: '/admin/users/member-2', currentUser: adminUser });

  expect(await screen.findByRole('heading', { name: 'Edit Profile' })).toBeTruthy();
  await waitFor(() => expect(document.title).toBe('Edit Profile'));
  expect(screen.queryByText('Sign-in options')).toBeNull();
  expect(screen.getByText('Administrator access')).toBeTruthy();

  const firstName = screen.getByLabelText('First name');
  await user.clear(firstName);
  await user.type(firstName, 'Benjamin');
  await user.click(screen.getByRole('button', { name: 'Submit' }));

  expect(await screen.findByText('Profile updated!')).toBeTruthy();
  expect(screen.queryByText('Your account has been updated!')).toBeNull();
  expect(queryClient.getQueryData(profileKey(adminUser.id))).toEqual(adminUser);
});
