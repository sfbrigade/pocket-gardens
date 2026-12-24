import { createQueryClient } from '../src/query-client.js';
import { expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from '../src/Api';
import AdminPeopleRoutes from '../src/Admin/People/AdminPeopleRoutes';

function renderPeople (initialEntry) {
  const queryClient = createQueryClient({ queries: { retry: false } });
  const user = userEvent.setup();
  let location;
  let navigate;

  window.scrollTo = vi.fn();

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
            <TrackNavigation />
            <Routes>
              <Route path='/admin/people/*' element={<AdminPeopleRoutes />} />
            </Routes>
          </MantineProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </UnheadProvider>
  );

  return {
    queryClient,
    user,
    get path () { return location.pathname + location.search; },
    navigate: (to) => act(async () => { navigate(to); }),
  };
}

const alice = { id: 'alice', firstName: 'Alice', lastName: 'Smith', assignedPlots: [] };
const bob = { id: 'bob', firstName: 'Bob', lastName: 'Smith', assignedPlots: [] };

it('keeps pagination with the displayed People results when an earlier search finishes last', async () => {
  const earlierSearch = Promise.withResolvers();
  const index = vi.spyOn(Api.people, 'index')
    .mockReturnValueOnce(earlierSearch.promise)
    .mockResolvedValueOnce({ data: [alice] });
  const { queryClient, user } = renderPeople('/admin/people?search=Smith&page=1');

  expect(index).toHaveBeenCalledWith(1, 'Smith', expect.any(AbortSignal));
  const search = screen.getByRole('textbox', { name: 'Search people' });
  await user.clear(search);
  await user.type(search, 'Alice Smith');
  await user.click(screen.getByRole('button', { name: 'Search', exact: true }));
  await screen.findByRole('cell', { name: 'Alice Smith' });

  await act(async () => {
    earlierSearch.resolve({
      data: [bob],
      headers: { link: '</api/people?search=Smith&page=4>; rel="last"' },
    });
  });

  expect(index.mock.calls[0][2].aborted).toBe(true);
  expect(queryClient.getQueryData(['people', 1, 'Smith'])).toBeUndefined();
  expect(screen.getByRole('cell', { name: 'Alice Smith' })).toBeTruthy();
  expect(screen.queryByRole('cell', { name: 'Bob Smith' })).toBeNull();
  expect(screen.getByRole('link', { name: '1' }).getAttribute('href')).toBe('/admin/people?search=Alice+Smith&page=1');
  expect(screen.queryByRole('link', { name: '4' })).toBeNull();
});

it('restores the submitted search and results on browser Back and Forward', async () => {
  const initialPath = '/admin/people?page=2';
  const peopleBySearch = { '': [alice, bob], Alice: [alice], Bob: [bob] };
  const index = vi.spyOn(Api.people, 'index').mockImplementation(async (_page, search) => ({
    data: peopleBySearch[search],
  }));
  const view = renderPeople(initialPath);
  const search = screen.getByRole('textbox', { name: 'Search people' });
  const submit = screen.getByRole('button', { name: 'Search', exact: true });

  function expectSearch (term) {
    return waitFor(() => {
      expect(view.path).toBe(term ? `/admin/people?search=${term}&page=1` : initialPath);
      expect(search.value).toBe(term);
      const visiblePeople = [alice, bob].filter(({ firstName, lastName }) =>
        screen.queryByRole('cell', { name: `${firstName} ${lastName}` })
      );
      expect(visiblePeople).toEqual(peopleBySearch[term]);
    });
  }

  await expectSearch('');

  await view.user.type(search, 'Alice');
  expect(view.path).toBe(initialPath);
  expect(index).toHaveBeenCalledTimes(1);
  await view.user.click(submit);
  await expectSearch('Alice');

  await view.user.clear(search);
  await view.user.type(search, 'Bob');
  await view.user.click(submit);
  await expectSearch('Bob');

  await view.navigate(-1);
  await expectSearch('Alice');
  await view.navigate(-1);
  await expectSearch('');
  await view.navigate(1);
  await expectSearch('Alice');
  await view.navigate(1);
  await expectSearch('Bob');
});

it('keeps a draft on pagination clicks and restores the submitted search on Back and Forward', async () => {
  vi.spyOn(Api.people, 'index').mockResolvedValue({
    data: [alice],
    headers: { link: '</api/people?page=3>; rel="last"' },
  });
  const view = renderPeople('/admin/people?search=Smith&page=2');
  const search = screen.getByRole('textbox', { name: 'Search people' });
  await screen.findByRole('link', { name: '2', current: 'page' });

  await view.user.clear(search);
  await view.user.type(search, 'Unsubmitted');
  const page3 = screen.getByRole('link', { name: '3' });
  expect(screen.getByRole('table').closest('.mantine-TableScrollContainer-scrollContainer')).toBeTruthy();
  expect(page3.closest('.mantine-TableScrollContainer-scrollContainer')).toBeNull();
  await view.user.click(page3);
  await screen.findByRole('link', { name: '3', current: 'page' });
  expect(view.path).toBe('/admin/people?search=Smith&page=3');
  expect(search.value).toBe('Unsubmitted');

  await view.navigate(-1);
  await screen.findByRole('link', { name: '2', current: 'page' });
  expect(search.value).toBe('Smith');

  await view.user.type(search, ' draft');
  await view.navigate(1);
  await screen.findByRole('link', { name: '3', current: 'page' });
  expect(search.value).toBe('Smith');

  await view.user.type(search, ' draft');
  await view.navigate('/admin/people');
  expect(search.value).toBe('');
});

it('returns to the original People search and page after paging through participation history', async () => {
  const term = 'Smith & Jones';
  const listPath = '/admin/people?page=3&search=Smith%20%26%20Jones';
  const index = vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [alice] });
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: alice });
  const history = vi.spyOn(Api.maintenance, 'index').mockImplementation(async ({ offset }) => ({
    data: [{ id: String(offset), activity: [], notes: offset === 0 ? 'Recent visit' : 'Older visit' }],
    headers: offset === 0 ? { 'x-next-offset': '25' } : {},
  }));
  const view = renderPeople(listPath);
  const viewPerson = await screen.findByRole('link', { name: 'View Person' });
  const search = screen.getByRole('textbox', { name: 'Search people' });
  await view.user.clear(search);
  await view.user.type(search, 'Unsubmitted');
  await view.user.click(viewPerson);
  await screen.findByRole('cell', { name: 'Recent visit' });
  expect(view.path).toBe('/admin/people/alice');
  expect(history).toHaveBeenCalledWith({ volunteerId: 'alice', offset: 0, pageSize: 25 }, expect.anything());

  await view.user.click(screen.getByRole('link', { name: 'Next' }));
  await screen.findByRole('cell', { name: 'Older visit' });
  expect(view.path).toBe('/admin/people/alice?page=2');
  expect(history).toHaveBeenCalledWith({ volunteerId: 'alice', offset: 25, pageSize: 25 }, expect.anything());
  expect(screen.getByRole('link', { name: 'Back to People' }).getAttribute('href')).toBe(listPath);

  await view.user.click(screen.getByRole('link', { name: 'Previous' }));
  await screen.findByRole('cell', { name: 'Recent visit' });
  expect(view.path).toBe('/admin/people/alice?page=1');
  await view.user.click(screen.getByRole('link', { name: 'Back to People' }));
  await screen.findByRole('link', { name: '3', current: 'page' });
  expect(view.path).toBe(listPath);
  expect(screen.getByRole('textbox', { name: 'Search people' }).value).toBe(term);
  expect(index).toHaveBeenCalledWith(3, term, expect.any(AbortSignal));
});

it('returns to the original People search and page after editing a Person', async () => {
  const term = 'Smith';
  const listPath = '/admin/people?search=Smith&page=3';
  const person = { ...alice, email: 'alice@example.com' };
  const updated = { ...person, email: 'alice.updated@example.com' };

  const index = vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [person] });
  const get = vi.spyOn(Api.people, 'get').mockResolvedValue({ data: person });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });
  const update = vi.spyOn(Api.people, 'update').mockImplementation(async () => {
    get.mockResolvedValue({ data: updated });
    index.mockResolvedValue({ data: [updated] });
    return { data: updated };
  });

  const view = renderPeople(listPath);

  await view.user.click(await screen.findByRole('link', { name: 'View Person' }));
  await view.user.click(await screen.findByRole('link', { name: 'Edit Person' }));
  expect(view.path).toBe('/admin/people/alice/edit');

  const email = await screen.findByLabelText('Email');
  await view.user.clear(email);
  await view.user.type(email, updated.email);
  await view.user.click(screen.getByRole('button', { name: 'Save changes' }));

  await screen.findByText(`Email: ${updated.email}`);
  expect(update).toHaveBeenCalledWith(person.id, { email: updated.email });
  expect(view.path).toBe('/admin/people/alice');
  expect(screen.getByRole('link', { name: 'Back to People' }).getAttribute('href')).toBe(listPath);

  await view.user.click(screen.getByRole('link', { name: 'Back to People' }));
  await screen.findByRole('link', { name: '3', current: 'page' });
  expect(view.path).toBe(listPath);
  expect(screen.getByRole('textbox', { name: 'Search people' }).value).toBe(term);
  expect(index).toHaveBeenCalledWith(3, term, expect.any(AbortSignal));
});

it('returns to the unfiltered list from a direct participation history link', async () => {
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: alice });
  const history = vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });
  const index = vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [alice] });
  const view = renderPeople('/admin/people/alice?page=2');

  await screen.findByText('Page 2');
  expect(history).toHaveBeenCalledWith({ volunteerId: 'alice', offset: 25, pageSize: 25 }, expect.anything());
  await view.user.click(screen.getByRole('link', { name: 'Back to People' }));
  await screen.findByRole('cell', { name: 'Alice Smith' });
  expect(view.path).toBe('/admin/people');
  expect(screen.getByRole('textbox', { name: 'Search people' }).value).toBe('');
  expect(index).toHaveBeenCalledWith(1, '', expect.any(AbortSignal));
});

it('preserves list context in the return link when the person fails to load', async () => {
  vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [alice] });
  vi.spyOn(Api.people, 'get').mockRejectedValue(new Error('Person unavailable'));
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });
  const listPath = '/admin/people?search=Smith&page=3';
  const view = renderPeople(listPath);

  await view.user.click(await screen.findByRole('link', { name: 'View Person' }));
  await screen.findByText('Unable to load person.');
  await view.user.click(screen.getByRole('link', { name: 'Back to People' }));
  await screen.findByRole('cell', { name: 'Alice Smith' });
  expect(view.path).toBe(listPath);
});

it('shows account status alongside joined, single and missing names', async () => {
  vi.spyOn(Api.people, 'index').mockResolvedValue({
    data: [
      { id: 'p1', firstName: 'Community', lastName: 'Volunteer', email: null, phone: null, hasAccount: true },
      { id: 'p2', firstName: 'Madonna', lastName: null, email: null, phone: null, hasAccount: false },
      { id: 'p3', firstName: '   ', lastName: null, email: 'mystery@example.com', phone: null, hasAccount: false },
    ],
  });

  renderPeople('/admin/people');

  expect(await screen.findByRole('row', { name: /Community Volunteer.*Linked/ })).toBeTruthy();
  expect(screen.getByRole('row', { name: /Madonna.*None/ })).toBeTruthy();
  expect(screen.getByRole('cell', { name: 'Unnamed Person' })).toBeTruthy();
});

it('retains rows only while paging the same People search', async () => {
  const page = Promise.withResolvers();
  const search = Promise.withResolvers();
  vi.spyOn(Api.people, 'index')
    .mockResolvedValueOnce({ data: [alice] })
    .mockReturnValueOnce(page.promise)
    .mockReturnValueOnce(search.promise);
  const view = renderPeople('/admin/people?search=Smith');
  await screen.findByText('Alice Smith');
  await view.navigate('/admin/people?search=Smith&page=2');
  await screen.findByText('Loading page…');
  expect(screen.getByText('Alice Smith')).toBeTruthy();
  await view.navigate('/admin/people?search=Bob');
  expect(screen.queryByText('Alice Smith')).toBeNull();
  await act(async () => search.resolve({ data: [bob] }));
  await screen.findByText('Bob Smith');
});

it('keeps participation history while paging and drops it when switching people', async () => {
  const next = Promise.withResolvers();
  const other = Promise.withResolvers();
  vi.spyOn(Api.people, 'get').mockImplementation(async id => ({ data: id === alice.id ? alice : bob }));
  vi.spyOn(Api.maintenance, 'index')
    .mockResolvedValueOnce({ data: [{ id: 'first', activity: [], notes: 'Alice visit' }], headers: { 'x-next-offset': '25' } })
    .mockReturnValueOnce(next.promise)
    .mockReturnValueOnce(other.promise);
  const view = renderPeople('/admin/people/alice');
  await view.user.click(await screen.findByRole('link', { name: 'Next' }));
  await screen.findByText('Loading page…');
  expect(screen.getByText('Alice visit')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);
  await view.navigate('/admin/people/bob');
  await screen.findByText('Bob Smith');
  expect(screen.queryByText('Alice visit')).toBeNull();
  await act(async () => other.resolve({ data: [], headers: {} }));
  await screen.findByText('No participation history.');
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

  renderPeople(`/admin/people/${seth.id}`);

  expect(await screen.findByText('Linked account: seth@example.com')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'View Account' }).getAttribute('href')).toBe('/admin/users/u-1');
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

  renderPeople(`/admin/people/${unnamed.id}`);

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

  const { user } = renderPeople('/admin/people?search=Ren&page=2');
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
  expect(create).toHaveBeenCalledWith({
    firstName: 'Ren', lastName: '', email: '', phone: '415-555-0140', homeZipCode: '94110', participationAreas: 'Mission',
  });
  expect(screen.getByText('Person saved.')).toBeTruthy();
  expect(screen.getByText('ZIP code: 94110')).toBeTruthy();
  expect(screen.getByText(/Areas usually around: Mission/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Back to People' }).getAttribute('href')).toBe('/admin/people?search=Ren&page=2');
});
