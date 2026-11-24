import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from '../src/Api';
import { setSession } from './mock-auth-client';
import { profileKey } from '../src/auth-session';
import StaticContextProvider from '../src/StaticContextProvider';
import AuthContextProvider from '../src/AuthContextProvider';
import AdminPersonEditForm from '../src/Admin/People/AdminPersonEditForm';
import AppRedirects from '../src/AppRedirects';

vi.mock('../src/Api', () => ({
  default: {
    users: { me: vi.fn() },
    people: { get: vi.fn(), update: vi.fn() },
  },
}));

const profile = {
  id: 'admin',
  firstName: 'Test',
  lastName: 'Admin',
  email: 'admin@example.com',
  isAdmin: true,
  emailVerified: true,
  banned: false,
};

const person = {
  id: 'person-one',
  firstName: 'John',
  lastName: 'Smith',
  email: 'john.smith@example.com',
  phone: '555-111-1111',
  homeZipCode: null,
  assignedPlots: [],
};

const detailPath = `/admin/people/${person.id}`;
const editPath = `${detailPath}/edit`;

function Location () {
  const location = useLocation();
  return <output data-testid='location'>{location.pathname}</output>;
}

function renderPersonEditor (initialEntry = editPath) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const user = userEvent.setup();
  window.scrollTo = vi.fn();

  render(
    <StaticContextProvider value={{ authContext: { user: null }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <QueryClientProvider client={queryClient}>
            <MantineProvider>
              <AuthContextProvider>
                <Location />
                <AppRedirects>
                  <Routes>
                    <Route path='/admin/people/:id/edit' element={<AdminPersonEditForm />} />
                    <Route path='/admin/people/:id' element={<div>Person detail destination</div>} />
                    <Route path='/login' element={<div>Login destination</div>} />
                    <Route path='/' element={<div>Home destination</div>} />
                  </Routes>
                </AppRedirects>
              </AuthContextProvider>
            </MantineProvider>
          </QueryClientProvider>
        </MemoryRouter>
      </UnheadProvider>
    </StaticContextProvider>
  );

  return { user, queryClient };
}

beforeEach(() => {
  vi.clearAllMocks();
  setSession(profile);

  Api.users.me.mockResolvedValue({ status: 200, data: profile });
  Api.people.get.mockResolvedValue({ status: 200, data: person });
  Api.people.update.mockImplementation(async (id, values) => {
    const updated = { ...person, ...values };

    Api.people.get.mockResolvedValue({ status: 200, data: updated });

    return { status: 200, data: updated };
  });
});

describe('admin Person editing', () => {
  it('displays the existing Person information', async () => {
    renderPersonEditor();

    expect(await screen.findByLabelText('Email')).toBeTruthy();
    expect(screen.getByText('John Smith')).toBeTruthy();
    expect(screen.getByLabelText('Email').value).toBe(person.email);
    expect(screen.getByLabelText('Phone').value).toBe(person.phone);
    expect(Api.people.get).toHaveBeenCalledWith(person.id);
  });

  it('updates the email and phone and returns to the Person Detail page', async () => {
    const { user } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');
    const phone = screen.getByLabelText('Phone');

    await user.clear(email);
    await user.type(email, 'john.updated@example.com');
    await user.clear(phone);
    await user.type(phone, '555-222-2222');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(Api.people.update).toHaveBeenCalledWith(person.id, {
      email: 'john.updated@example.com',
      phone: '555-222-2222',
    }));

    expect(await screen.findByText('Person detail destination')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe(detailPath);
  });

  it('sends only the fields that have changed', async () => {
    const { user } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    await user.clear(email);
    await user.type(email, 'john.updated@example.com');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(Api.people.update).toHaveBeenCalledWith(person.id, {
      email: 'john.updated@example.com',
    }));

    await screen.findByText('Person detail destination');
  });

  it('sends null when optional contact information is cleared', async () => {
    const { user } = renderPersonEditor();

    await user.clear(await screen.findByLabelText('Email'));
    await user.clear(screen.getByLabelText('Phone'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(Api.people.update).toHaveBeenCalledWith(person.id, {
      email: null,
      phone: null,
    }));

    await screen.findByText('Person detail destination');
  });

  it('displays empty fields when contact information is missing', async () => {
    Api.people.get.mockResolvedValueOnce({
      status: 200,
      data: { ...person, email: null, phone: null },
    });

    renderPersonEditor();

    expect((await screen.findByLabelText('Email')).value).toBe('');
    expect(screen.getByLabelText('Phone').value).toBe('');
  });

  it('does not submit an invalid email address', async () => {
    const { user } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    await user.clear(email);
    await user.type(email, 'invalid-email');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(Api.people.update).not.toHaveBeenCalled();
    expect(screen.getByTestId('location').textContent).toBe(editPath);
  });

  it('returns to the Person Detail page without saving when canceled', async () => {
    const { user } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    await user.clear(email);
    await user.type(email, 'cancel.test@example.com');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByText('Person detail destination')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe(detailPath);
    expect(Api.people.update).not.toHaveBeenCalled();
  });

  it('does not send an update when no information has changed', async () => {
    const { user } = renderPersonEditor();

    await screen.findByLabelText('Email');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Person detail destination')).toBeTruthy();
    expect(Api.people.update).not.toHaveBeenCalled();
  });

  it('displays an update error and preserves the entered information', async () => {
    Api.people.update.mockRejectedValueOnce({ _form: 'Unable to update person.' });

    const { user } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    await user.clear(email);
    await user.type(email, 'john.updated@example.com');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Unable to update person.')).toBeTruthy();
    expect(screen.getByLabelText('Email').value).toBe('john.updated@example.com');
    expect(screen.getByTestId('location').textContent).toBe(editPath);
  });

  it('allows retrying when Person information fails to load', async () => {
    Api.people.get.mockRejectedValueOnce(new Error('Unable to load person'));

    const { user } = renderPersonEditor();

    await screen.findByText('Unable to load person');
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect((await screen.findByLabelText('Email')).value).toBe(person.email);
    expect(Api.people.get).toHaveBeenCalledTimes(2);
  });

  it('updates the Person Detail cache and invalidates People queries', async () => {
    const { user, queryClient } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    await waitFor(() => expect(queryClient.getQueryData(profileKey(profile.id))).toEqual(profile));

    queryClient.setQueryData(['people', 1, ''], [person]);

    await user.clear(email);
    await user.type(email, 'john.updated@example.com');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await screen.findByText('Person detail destination');

    expect(queryClient.getQueryData(['people', person.id])).toEqual({
      ...person,
      email: 'john.updated@example.com',
    });

    expect(queryClient.getQueryState(['people', 1, '']).isInvalidated).toBe(true);
  });

  it('prevents duplicate submissions while saving', async () => {
    const save = Promise.withResolvers();
    Api.people.update.mockReturnValueOnce(save.promise);

    const { user } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    await user.clear(email);
    await user.type(email, 'john.updated@example.com');

    const saveButton = screen.getByRole('button', { name: 'Save changes' });

    await user.click(saveButton);
    await waitFor(() => expect(saveButton.matches(':disabled')).toBe(true));

    expect(screen.getByLabelText('Email').matches(':disabled')).toBe(true);
    expect(screen.getByLabelText('Phone').matches(':disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Cancel' }).matches(':disabled')).toBe(true);

    await user.click(saveButton);
    expect(Api.people.update).toHaveBeenCalledTimes(1);

    await act(async () => {
      save.resolve({
        status: 200,
        data: { ...person, email: 'john.updated@example.com' },
      });
    });

    await screen.findByText('Person detail destination');
  });
});

describe('leaving a session during Person editing', () => {
  for (const switchAccount of [false, true]) {
    it(`ignores an old Person save after ${switchAccount ? 'switching accounts' : 'logging out'}`, async () => {
      const current = { ...profile, id: 'current', isAdmin: false };

      const save = Promise.withResolvers();
      Api.people.update.mockReturnValueOnce(save.promise);

      const { user, queryClient } = renderPersonEditor();
      const email = await screen.findByLabelText('Email');

      await user.clear(email);
      await user.type(email, 'john.updated@example.com');
      await user.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => expect(Api.people.update).toHaveBeenCalled());

      Api.users.me.mockResolvedValue({
        status: switchAccount ? 200 : 204,
        data: switchAccount ? current : null,
      });

      await act(async () => {
        setSession(switchAccount ? current : null);
      });

      await screen.findByText(switchAccount ? 'Home destination' : 'Login destination');

      await waitFor(() => {
        expect(queryClient.getQueryData(['people', person.id])).toBeUndefined();
      });

      await act(async () => {
        save.resolve({
          status: 200,
          data: { ...person, email: 'john.updated@example.com' },
        });
        await save.promise;
      });

      expect(queryClient.getQueryData(['people', person.id])).toBeUndefined();
      expect(screen.queryByText('Person detail destination')).toBeNull();
    });
  }
});
