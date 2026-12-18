import { createQueryClient } from '../src/query-client.js';
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from '../src/Api';
import AdminPeopleRoutes from '../src/Admin/People/AdminPeopleRoutes';

function renderAdmin (initialEntry) {
  const queryClient = createQueryClient({ queries: { retry: false } });
  const user = userEvent.setup();
  window.scrollTo = vi.fn();

  render(
    <UnheadProvider head={createHead()}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <QueryClientProvider client={queryClient}>
          <MantineProvider>
            <Routes>
              <Route path='/admin/people/*' element={<AdminPeopleRoutes />} />
            </Routes>
          </MantineProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </UnheadProvider>
  );

  return { user };
}

it('shows Linked and None account statuses on the People list', async () => {
  vi.spyOn(Api.people, 'index').mockResolvedValue({
    data: [
      { id: 'p1', firstName: 'Seth', lastName: 'Thomas', email: 'seth@example.com', phone: '555-0001', hasAccount: true },
      { id: 'p3', firstName: 'Ann', lastName: 'Shepherd', email: 'ann@example.com', phone: '555-0003', hasAccount: false },
    ],
  });

  renderAdmin('/admin/people');

  expect(await screen.findByRole('cell', { name: 'Linked' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: 'None' })).toBeTruthy();
});

it('shows linked account details on Person Detail without invite actions', async () => {
  const seth = {
    id: '6dfa9e71-ed3b-43f6-960d-6d03428e560c',
    firstName: 'Seth',
    lastName: 'Thomas',
    email: 'seth@example.com',
    phone: '415-555-0101',
    homeZipCode: '94110',
    hasAccount: true,
    account: {
      id: 'u-1',
      email: 'seth@example.com',
    },
    assignedPlots: [],
  };

  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: seth });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });

  renderAdmin(`/admin/people/${seth.id}`);

  expect(await screen.findByText('Linked account: seth@example.com')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'View Account' }).getAttribute('href')).toBe('/admin/users/u-1');
  expect(screen.queryByRole('link', { name: 'Invite to create account' })).toBeNull();
});

it('falls back to default labels for an unnamed unlinked person on detail', async () => {
  const unnamed = {
    id: '7dfa9e71-ed3b-43f6-960d-6d03428e560c',
    firstName: null,
    lastName: null,
    email: null,
    phone: null,
    homeZipCode: null,
    hasAccount: false,
    account: null,
    assignedPlots: [],
  };
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: unnamed });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });

  renderAdmin(`/admin/people/${unnamed.id}`);

  expect(await screen.findByRole('heading', { name: 'Unnamed Person' })).toBeTruthy();
  expect(screen.getByText('No linked account.')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Invite to create account' })).toBeNull();
});

it('saves a phone-only Person from People without invite fields', async () => {
  const person = {
    id: 'new-person',
    firstName: 'Ren',
    lastName: null,
    phone: '415-555-0140',
    email: null,
    homeZipCode: '94110',
    participationAreas: 'Mission',
    account: null,
    assignedPlots: [],
  };
  vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [] });
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: person });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });

  const { user } = renderAdmin('/admin/people?search=Ren&page=2');
  await user.click(await screen.findByRole('link', { name: 'Add Person' }));
  const create = vi.spyOn(Api.people, 'create').mockResolvedValue({ data: person });
  await user.type(screen.getByRole('textbox', { name: 'First name' }), 'Ren');
  await user.click(screen.getByRole('button', { name: 'Save Person' }));
  expect(screen.getByText('Enter an email address or phone number.')).toBeTruthy();
  expect(create).not.toHaveBeenCalled();

  expect(screen.queryByRole('checkbox', { name: 'Send account invitation now' })).toBeNull();
  await user.type(screen.getByLabelText('Phone'), '415-555-0140');
  await user.type(screen.getByLabelText('ZIP code'), '94110');
  await user.type(screen.getByLabelText(/Areas.*usually around/), 'Mission');
  await user.click(screen.getByRole('button', { name: 'Save Person' }));

  expect(await screen.findByRole('heading', { name: 'Ren' })).toBeTruthy();
  expect(screen.getByText('Person saved.')).toBeTruthy();
  expect(screen.getByText('ZIP code: 94110')).toBeTruthy();
  expect(screen.getByText(/Areas usually around: Mission/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Back to People' }).getAttribute('href')).toBe('/admin/people?search=Ren&page=2');
});
