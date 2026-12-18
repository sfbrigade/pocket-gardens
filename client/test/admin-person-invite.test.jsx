import { createQueryClient } from '../src/query-client.js';
import { expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from '../src/Api';
import AdminPeopleRoutes from '../src/Admin/People/AdminPeopleRoutes';
import AdminInvitesRoutes from '../src/Admin/Invites/AdminInvitesRoutes';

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
              <Route path='/admin/invites/*' element={<AdminInvitesRoutes />} />
            </Routes>
          </MantineProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </UnheadProvider>
  );

  return { user };
}

it('shows Linked, Invited, and None account statuses on the People list', async () => {
  vi.spyOn(Api.people, 'index').mockResolvedValue({
    data: [
      { id: 'p1', firstName: 'Seth', lastName: 'Thomas', email: 'seth@example.com', phone: '555-0001', hasAccount: true, hasPendingInvite: false },
      { id: 'p2', firstName: 'Alex', lastName: 'Jones', email: null, phone: '555-0002', hasAccount: false, hasPendingInvite: true },
      { id: 'p3', firstName: 'Ann', lastName: 'Shepherd', email: 'ann@example.com', phone: '555-0003', hasAccount: false, hasPendingInvite: false },
    ],
  });

  renderAdmin('/admin/people');

  expect(await screen.findByRole('cell', { name: 'Linked' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: 'Invited' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: 'None' })).toBeTruthy();
});

it('navigates from an unlinked email-less Person Detail to a prefilled person-bound Invite form', async () => {
  const alex = {
    id: 'a3cfa407-ab0d-44ed-b347-3baea0da9ce1',
    firstName: 'Alex',
    lastName: 'Jones',
    email: null,
    phone: '(415) 555-0100',
    homeZipCode: null,
    hasAccount: false,
    hasPendingInvite: false,
    account: null,
    pendingInvite: null,
    assignedPlots: [],
  };

  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: alex });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });
  vi.spyOn(Api.invites, 'index').mockResolvedValue({ data: [] });
  const createInvite = vi.spyOn(Api.invites, 'create').mockResolvedValue({ data: { id: 'inv-1' } });

  const { user } = renderAdmin(`/admin/people/${alex.id}`);

  const inviteButton = await screen.findByRole('link', { name: 'Invite to create account' });
  await user.click(inviteButton);

  expect(await screen.findByText(/Inviting existing person/)).toBeTruthy();
  const firstNameInput = screen.getByLabelText('First name');
  const lastNameInput = screen.getByLabelText('Last name');
  const emailInput = screen.getByLabelText('Email');

  expect(firstNameInput.value).toBe('Alex');
  expect(lastNameInput.value).toBe('Jones');
  expect(emailInput.value).toBe('');

  await user.type(emailInput, 'alex.jones@example.com');
  await user.click(screen.getByRole('button', { name: 'Submit' }));

  await waitFor(() => {
    expect(createInvite).toHaveBeenCalledWith({
      firstName: 'Alex',
      lastName: 'Jones',
      email: 'alex.jones@example.com',
      personId: alex.id,
      intendedRole: 'user',
    });
  });
});

it('shows linked account details on Person Detail and blocks inviting an already-linked person', async () => {
  const seth = {
    id: '6dfa9e71-ed3b-43f6-960d-6d03428e560c',
    firstName: 'Seth',
    lastName: 'Thomas',
    email: 'seth@example.com',
    phone: '415-555-0101',
    homeZipCode: '94110',
    hasAccount: true,
    hasPendingInvite: false,
    account: {
      id: 'u-1',
      email: 'seth@example.com',
    },
    pendingInvite: null,
    assignedPlots: [],
  };

  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: seth });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });

  renderAdmin(`/admin/people/${seth.id}`);

  expect(await screen.findByText('Linked account: seth@example.com')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'View Account' }).getAttribute('href')).toBe('/admin/users/u-1');
  expect(screen.queryByRole('link', { name: 'Invite to create account' })).toBeNull();
});

it('prevents submitting a person-bound invite when the person already has a linked account', async () => {
  const seth = {
    id: '6dfa9e71-ed3b-43f6-960d-6d03428e560c',
    firstName: 'Seth',
    lastName: 'Thomas',
    email: 'seth@example.com',
    account: { id: 'u-1', email: 'seth@example.com' },
  };
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: seth });

  renderAdmin(`/admin/invites/new?personId=${seth.id}`);

  expect(await screen.findByText(/This person already has a linked account/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
});

it('falls back to default labels for an unnamed person on detail and invite pages', async () => {
  const unnamed = {
    id: '7dfa9e71-ed3b-43f6-960d-6d03428e560c',
    firstName: null,
    lastName: null,
    email: null,
    phone: null,
    homeZipCode: null,
    hasAccount: false,
    hasPendingInvite: false,
    account: null,
    pendingInvite: null,
    assignedPlots: [],
  };
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: unnamed });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });

  const { user } = renderAdmin(`/admin/people/${unnamed.id}`);

  expect(await screen.findByRole('heading', { name: 'Unnamed Person' })).toBeTruthy();
  await user.click(screen.getByRole('link', { name: 'Invite to create account' }));
  expect(await screen.findByText(/Inviting existing person/)).toBeTruthy();
  expect(screen.getByText('this person')).toBeTruthy();
});

it('saves a phone-only Person from People and offers to invite them later', async () => {
  const person = {
    id: 'new-person',
    firstName: 'Ren',
    lastName: null,
    phone: '415-555-0140',
    email: null,
    homeZipCode: '94110',
    participationAreas: 'Mission',
    account: null,
    pendingInvite: null,
    assignedPlots: [],
  };
  vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [] });
  const invite = vi.spyOn(Api.invites, 'create');
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: person });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });

  const { user } = renderAdmin('/admin/people?search=Ren&page=2');
  await user.click(await screen.findByRole('link', { name: 'Add Person' }));
  const create = vi.spyOn(Api.people, 'create').mockResolvedValue({ data: person });
  await user.type(screen.getByRole('textbox', { name: 'First name' }), 'Ren');
  await user.click(screen.getByRole('button', { name: 'Save Person' }));
  expect(screen.getByText('Enter an email address or phone number.')).toBeTruthy();
  expect(create).not.toHaveBeenCalled();

  await user.type(screen.getByLabelText('Phone'), '415-555-0140');
  await user.type(screen.getByLabelText('ZIP code'), '94110');
  await user.type(screen.getByLabelText(/Areas.*usually around/), 'Mission');
  expect(screen.getByRole('checkbox', { name: 'Send account invitation now' }).disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Save Person' }));

  expect(await screen.findByRole('heading', { name: 'Ren' })).toBeTruthy();
  expect(screen.getByText('ZIP code: 94110')).toBeTruthy();
  expect(screen.getByText(/Areas usually around: Mission/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Invite to create account' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Back to People' }).getAttribute('href')).toBe('/admin/people?search=Ren&page=2');
  expect(invite).not.toHaveBeenCalled();
});

it('offers to retry a failed inline invitation from the saved Person', async () => {
  const person = {
    id: 'new-person',
    firstName: 'Alex',
    lastName: null,
    phone: null,
    email: 'alex@example.com',
    homeZipCode: null,
    participationAreas: null,
    account: null,
    pendingInvite: null,
    assignedPlots: [],
  };
  vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [] });
  const invite = vi.spyOn(Api.invites, 'create').mockRejectedValue(new Error('Unable to send invitation email.'));
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: person });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });

  const { user } = renderAdmin('/admin/people');
  await user.click(await screen.findByRole('link', { name: 'Add Person' }));
  const create = vi.spyOn(Api.people, 'create').mockResolvedValue({ data: person });
  await user.type(screen.getByRole('textbox', { name: 'First name' }), 'Alex');
  await user.type(screen.getByLabelText('Email'), 'alex@example.com');
  await user.click(screen.getByRole('checkbox', { name: 'Send account invitation now' }));
  expect(screen.getByRole('radio', { name: 'Community Member' }).checked).toBe(true);
  await user.click(screen.getByRole('radio', { name: 'Staff/Admin' }));
  await user.click(screen.getByRole('button', { name: 'Save Person' }));

  expect((await screen.findByRole('alert')).textContent).toContain('Person saved. Unable to send invitation email.');
  expect(invite).toHaveBeenCalledWith({
    personId: person.id,
    firstName: 'Alex',
    email: 'alex@example.com',
    intendedRole: 'admin',
  });
  await user.click(screen.getByRole('link', { name: 'Invite to create account' }));
  expect(await screen.findByText(/Inviting existing person/)).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Staff/Admin' }).checked).toBe(true);
  expect(create).toHaveBeenCalledTimes(1);
});
