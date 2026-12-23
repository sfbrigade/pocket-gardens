import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import { ApiError } from '../src/api-error';
import Api from '../src/Api';
import { setSession } from './mock-auth-client';
import { StaticContext } from '../src/StaticContext';
import AuthContextProvider from '../src/AuthContextProvider';
import AdminPersonEditForm from '../src/Admin/People/AdminPersonEditForm';
import { personQueryOptions } from '../src/Admin/People/people-queries';
import { RequireAuth, RequireAdmin } from '../src/RouteGuards';

vi.mock('../src/Api', () => ({
  default: {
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
  homeZipCode: '94110',
  participationAreas: 'Mission',
  hasAccount: false,
  account: null,
  assignedPlots: [],
};

const detailPath = `/admin/people/${person.id}`;
const editPath = `${detailPath}/edit`;

function Location () {
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <>
      <output data-testid='location'>{location.pathname}</output>
      <button type='button' onClick={() => navigate('/')}>Go home</button>
    </>
  );
}

function renderPersonEditor (initialEntry = editPath) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const user = userEvent.setup();
  window.scrollTo = vi.fn();

  render(
    <StaticContext value={{ authContext: { user: null }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <QueryClientProvider client={queryClient}>
            <MantineProvider>
              <AuthContextProvider>
                <Location />
                <Routes>
                  <Route element={<RequireAuth />}>
                    <Route element={<RequireAdmin />}>
                      <Route path='/admin/people/:id/edit' element={<AdminPersonEditForm />} />
                      <Route path='/admin/people/:id' element={<div>Person detail destination</div>} />
                    </Route>
                  </Route>
                  <Route path='/login' element={<div>Login destination</div>} />
                  <Route path='/' element={<div>Home destination</div>} />
                </Routes>
              </AuthContextProvider>
            </MantineProvider>
          </QueryClientProvider>
        </MemoryRouter>
      </UnheadProvider>
    </StaticContext>
  );

  return { user, queryClient };
}

beforeEach(() => {
  vi.clearAllMocks();
  setSession(profile);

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
    expect(screen.getByLabelText(/^First name/).value).toBe(person.firstName);
    expect(screen.getByLabelText('Last name').value).toBe(person.lastName);
    expect(screen.getByLabelText('Email').value).toBe(person.email);
    expect(screen.getByLabelText('Phone').value).toBe(person.phone);
    expect(screen.getByLabelText('ZIP code').value).toBe(person.homeZipCode);
    expect(screen.getByLabelText('Areas they’re usually around').value).toBe(person.participationAreas);
    expect(Api.people.get.mock.calls[0][0]).toBe(person.id);
    expect(Api.people.get.mock.calls[0][1]).toHaveProperty('aborted', false);
  });

  it('updates all Person information and returns to the Person Detail page', async () => {
    const { user } = renderPersonEditor();

    await screen.findByLabelText('Email');

    const updates = [
      [/^First name/, 'Jonathan'],
      ['Last name', 'Garcia'],
      ['Email', 'john.updated@example.com'],
      ['Phone', '555-222-2222'],
      ['ZIP code', '94112'],
      ['Areas they’re usually around', 'Excelsior'],
    ];

    for (const [label, value] of updates) {
      const input = screen.getByLabelText(label);
      await user.clear(input);
      await user.type(input, value);
    }

    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(Api.people.update).toHaveBeenCalledWith(person.id, {
      firstName: 'Jonathan',
      lastName: 'Garcia',
      email: 'john.updated@example.com',
      phone: '555-222-2222',
      homeZipCode: '94112',
      participationAreas: 'Excelsior',
    }));

    expect(await screen.findByText('Person detail destination')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe(detailPath);
  });

  it('sends only the fields that have changed for a Person with an Account', async () => {
    Api.people.get.mockResolvedValueOnce({
      status: 200,
      data: {
        ...person,
        hasAccount: true,
        account: {
          id: 'account-one',
          email: 'account@example.com',
        },
      },
    });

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

  it.each([
    ['Email', 'email'],
    ['Phone', 'phone'],
  ])('sends null when optional information and %s are cleared', async (label, field) => {
    const { user } = renderPersonEditor();

    await screen.findByLabelText('Email');

    await user.clear(screen.getByLabelText('Last name'));
    await user.clear(screen.getByLabelText(label));
    await user.clear(screen.getByLabelText('ZIP code'));
    await user.clear(screen.getByLabelText('Areas they’re usually around'));

    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(Api.people.update).toHaveBeenCalledWith(person.id, {
      lastName: null,
      [field]: null,
      homeZipCode: null,
      participationAreas: null,
    }));

    await screen.findByText('Person detail destination');
  });

  it('displays empty fields and allows missing optional information to be added', async () => {
    Api.people.get.mockResolvedValueOnce({
      status: 200,
      data: {
        ...person,
        lastName: null,
        email: null,
        homeZipCode: null,
        participationAreas: null,
      },
    });

    const { user } = renderPersonEditor();

    expect((await screen.findByLabelText('Email')).value).toBe('');
    expect(screen.getByLabelText('Last name').value).toBe('');
    expect(screen.getByLabelText('ZIP code').value).toBe('');
    expect(screen.getByLabelText('Areas they’re usually around').value).toBe('');
    expect(screen.getByLabelText('Phone').value).toBe(person.phone);

    await user.type(screen.getByLabelText('Last name'), 'Smith');
    await user.type(screen.getByLabelText('Email'), person.email);
    await user.type(screen.getByLabelText('ZIP code'), '94110');
    await user.type(screen.getByLabelText('Areas they’re usually around'), 'Mission');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(Api.people.update).toHaveBeenCalledWith(person.id, {
      lastName: 'Smith',
      email: person.email,
      homeZipCode: '94110',
      participationAreas: 'Mission',
    }));

    await screen.findByText('Person detail destination');
  });

  it.each([
    {
      description: 'a missing first name',
      fields: [[/^First name/, '']],
      message: 'Enter a first name.',
    },
    {
      description: 'missing contact information',
      fields: [['Email', ''], ['Phone', '']],
      message: 'Enter an email address or phone number.',
    },
    {
      description: 'an invalid email address',
      fields: [['Email', 'invalid-email']],
      message: 'Enter a valid email address.',
    },
    {
      description: 'an invalid ZIP code',
      fields: [['ZIP code', '123']],
      message: 'Enter a valid ZIP code.',
    },
  ])('does not submit $description', async ({ fields, message }) => {
    const { user } = renderPersonEditor();

    await screen.findByLabelText('Email');

    for (const [label, value] of fields) {
      const input = screen.getByLabelText(label);
      await user.clear(input);
      if (value) await user.type(input, value);
    }

    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(message)).toBeTruthy();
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

  it.each([
    'Unable to update person.',
    'Enter an email address or phone number.',
  ])('displays an update error and preserves the entered information: %s', async (message) => {
    Api.people.update.mockRejectedValueOnce(new ApiError(message, {
      status: 422,
      issues: [{ path: '_form', message }],
    }));

    const { user } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    await user.clear(email);
    await user.type(email, 'john.updated@example.com');

    const firstName = screen.getByLabelText(/^First name/);
    await user.clear(firstName);
    await user.type(firstName, 'Jonathan');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByLabelText('Email').value).toBe('john.updated@example.com');
    expect(screen.getByLabelText(/^First name/).value).toBe('Jonathan');
    expect(screen.getByTestId('location').textContent).toBe(editPath);
    expect(screen.getByRole('button', { name: 'Save changes' }).matches(':disabled')).toBe(false);
  });

  it('allows retrying when Person information fails to load', async () => {
    Api.people.get.mockRejectedValueOnce(new Error('Unable to load person'));

    const { user } = renderPersonEditor();

    await screen.findByText('Unable to load person.');
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect((await screen.findByLabelText('Email')).value).toBe(person.email);
    expect(Api.people.get).toHaveBeenCalledTimes(2);
  });

  it('updates the Person Detail cache and invalidates People list queries', async () => {
    const { user, queryClient } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    queryClient.setQueryData(['people', 1, ''], [person]);

    await user.clear(email);
    await user.type(email, 'john.updated@example.com');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await screen.findByText('Person detail destination');

    expect(queryClient.getQueryData(['people', person.id])).toEqual({
      ...person,
      email: 'john.updated@example.com',
    });

    expect(queryClient.getQueryState(['people', person.id]).isInvalidated).toBe(false);
    expect(queryClient.getQueryState(['people', 1, '']).isInvalidated).toBe(true);
    expect(Api.people.get).toHaveBeenCalledTimes(1);
  });

  it('does not navigate or scroll after leaving the form during a save', async () => {
    const save = Promise.withResolvers();
    Api.people.update.mockReturnValueOnce(save.promise);

    const { user, queryClient } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');
    const updated = { ...person, email: 'john.updated@example.com' };

    await user.clear(email);
    await user.type(email, updated.email);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(Api.people.update).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: 'Go home' }));
    await screen.findByText('Home destination');

    window.scrollTo.mockClear();

    await act(async () => {
      save.resolve({ status: 200, data: updated });
    });

    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    expect(queryClient.getQueryData(['people', person.id])).toEqual(updated);
    expect(screen.getByTestId('location').textContent).toBe('/');
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it('prevents an older Person request from overwriting saved information', async () => {
    const read = Promise.withResolvers();
    const save = Promise.withResolvers();
    let readSignal;

    Api.people.update.mockReturnValueOnce(save.promise);

    const { user, queryClient } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');
    const updated = { ...person, email: 'john.updated@example.com' };
    const queryKey = ['people', person.id];

    Api.people.get.mockImplementationOnce((_id, signal) => {
      readSignal = signal;
      return read.promise;
    });

    await act(async () => {
      queryClient.refetchQueries({ queryKey, exact: true });
    });

    await waitFor(() => expect(Api.people.get).toHaveBeenCalledTimes(2));

    await user.clear(email);
    await user.type(email, updated.email);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await act(async () => {
      save.resolve({ status: 200, data: updated });
    });

    await screen.findByText('Person detail destination');
    expect(readSignal.aborted).toBe(true);

    await act(async () => {
      read.resolve({ status: 200, data: person });
      await read.promise;
    });

    await waitFor(() => {
      expect(queryClient.getQueryData(queryKey)).toEqual(updated);
      expect(queryClient.getQueryState(queryKey).fetchStatus).toBe('idle');
    });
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

    for (const label of [
      /^First name/,
      'Last name',
      'Email',
      'Phone',
      'ZIP code',
      'Areas they’re usually around',
    ]) {
      expect(screen.getByLabelText(label).matches(':disabled')).toBe(true);
    }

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
  it.each([false, true])('ignores an old Person save after switching admin accounts during a save (pending read: %s)', async (pendingRead) => {
    const current = { ...profile, id: 'current', isAdmin: true };
    const save = Promise.withResolvers();
    const currentRead = Promise.withResolvers();
    let currentReadSignal;
    const queryKey = personQueryOptions(person.id).queryKey;
    const updated = { ...person, email: 'john.updated@example.com' };
    const currentPerson = { ...person, email: 'john.current@example.com' };

    Api.people.update.mockReturnValueOnce(save.promise);

    const { user, queryClient } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    await user.clear(email);
    await user.type(email, updated.email);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(Api.people.update).toHaveBeenCalledTimes(1));

    Api.people.get.mockResolvedValue({
      status: 200,
      data: currentPerson,
    });

    if (pendingRead) {
      Api.people.get.mockImplementationOnce((_id, signal) => {
        currentReadSignal = signal;
        return currentRead.promise;
      });
    }

    await act(async () => {
      setSession(current);
    });

    await waitFor(() => {
      if (pendingRead) {
        expect(queryClient.getQueryData(queryKey)).toBeUndefined();
        expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe('fetching');
      } else {
        expect(queryClient.getQueryData(queryKey)).toEqual(currentPerson);
      }
    });

    const listQueryKey = ['people', 1, ''];
    queryClient.setQueryData(listQueryKey, [currentPerson]);
    expect(queryClient.getQueryState(listQueryKey).isInvalidated).toBe(false);

    Api.people.get.mockClear();

    await act(async () => {
      save.resolve({ status: 200, data: updated });
    });

    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    expect(Api.people.get).not.toHaveBeenCalled();
    if (pendingRead) expect(currentReadSignal.aborted).toBe(false);
    expect(queryClient.getQueryData(queryKey)).toEqual(pendingRead ? undefined : currentPerson);
    expect(queryClient.getQueryState(queryKey).isInvalidated).toBe(false);
    expect(queryClient.getQueryState(listQueryKey).isInvalidated).toBe(false);

    if (pendingRead) {
      await act(async () => {
        currentRead.resolve({ status: 200, data: currentPerson });
        await currentRead.promise;
      });

      await waitFor(() => {
        expect(queryClient.getQueryData(queryKey)).toEqual(currentPerson);
        expect(queryClient.getQueryState(queryKey).fetchStatus).toBe('idle');
      });
      expect(queryClient.getQueryState(queryKey).isInvalidated).toBe(false);
    }

    expect(screen.queryByText('Person detail destination')).toBeNull();
    expect(screen.getByTestId('location').textContent).toBe(editPath);
  });

  it('ignores an old Person save if the account switches while canceling queries', async () => {
    const current = { ...profile, id: 'current', isAdmin: true };
    const save = Promise.withResolvers();
    const cancel = Promise.withResolvers();
    const queryKey = personQueryOptions(person.id).queryKey;
    const listQueryKey = ['people', 1, ''];
    const updated = { ...person, email: 'john.updated@example.com' };
    const currentPerson = { ...person, email: 'john.current@example.com' };

    Api.people.update.mockReturnValueOnce(save.promise);

    const { user, queryClient } = renderPersonEditor();
    const email = await screen.findByLabelText('Email');

    const cancelQueries = vi.spyOn(queryClient, 'cancelQueries').mockReturnValueOnce(cancel.promise);

    await user.clear(email);
    await user.type(email, updated.email);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(Api.people.update).toHaveBeenCalledTimes(1));

    await act(async () => {
      save.resolve({ status: 200, data: updated });
    });

    await waitFor(() => expect(cancelQueries).toHaveBeenCalledWith({ queryKey: ['people'] }));

    Api.people.get.mockResolvedValue({
      status: 200,
      data: currentPerson,
    });

    await act(async () => {
      setSession(current);
    });

    await waitFor(() => {
      expect(queryClient.getQueryData(queryKey)).toEqual(currentPerson);
    });

    queryClient.setQueryData(listQueryKey, [currentPerson]);
    expect(queryClient.getQueryState(listQueryKey).isInvalidated).toBe(false);

    Api.people.get.mockClear();

    await act(async () => {
      cancel.resolve();
      await cancel.promise;
    });

    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    expect(Api.people.get).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(queryKey)).toEqual(currentPerson);
    expect(queryClient.getQueryState(queryKey).isInvalidated).toBe(false);
    expect(queryClient.getQueryState(listQueryKey).isInvalidated).toBe(false);
    expect(screen.queryByText('Person detail destination')).toBeNull();
    expect(screen.getByTestId('location').textContent).toBe(editPath);
  });

  for (const switchAccount of [false, true]) {
    it(`ignores an old Person save after ${switchAccount ? 'switching accounts' : 'logging out'}`, async () => {
      const current = { ...profile, id: 'current', isAdmin: false };
      const queryKey = personQueryOptions(person.id).queryKey;

      const save = Promise.withResolvers();
      Api.people.update.mockReturnValueOnce(save.promise);

      const { user, queryClient } = renderPersonEditor();
      const email = await screen.findByLabelText('Email');

      await user.clear(email);
      await user.type(email, 'john.updated@example.com');
      await user.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => expect(Api.people.update).toHaveBeenCalled());

      await act(async () => {
        setSession(switchAccount ? current : null);
      });

      await screen.findByText(switchAccount ? 'Home destination' : 'Login destination');

      await waitFor(() => {
        expect(queryClient.getQueryData(queryKey)).toBeUndefined();
      });

      await act(async () => {
        save.resolve({
          status: 200,
          data: { ...person, email: 'john.updated@example.com' },
        });
        await save.promise;
      });

      await waitFor(() => expect(queryClient.isMutating()).toBe(0));

      expect(queryClient.getQueryData(queryKey)).toBeUndefined();
      expect(screen.queryByText('Person detail destination')).toBeNull();
    });
  }
});
