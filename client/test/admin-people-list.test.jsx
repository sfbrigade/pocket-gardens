import { createQueryClient } from 'src/query-client.js';
import { expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from 'src/Api';
import AdminPeopleRoutes from 'src/Admin/People/AdminPeopleRoutes';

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

it('restores the submitted search and results on browser Back and Forward', async () => {
  const initialPath = '/admin/people?page=2';
  const peopleBySearch = { '': [alice, bob], Alice: [alice], Bob: [bob] };
  const index = vi.spyOn(Api.people, 'index').mockImplementation(async ({ search = '' } = {}) => ({
    data: peopleBySearch[search],
    headers: { 'x-total-count': search ? '1' : '27' },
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
  const index = vi.spyOn(Api.people, 'index').mockResolvedValue({
    data: [alice],
    headers: { 'x-total-count': '76' },
  });
  const view = renderPeople('/admin/people?search=Smith&page=2');
  const search = screen.getByRole('textbox', { name: 'Search people' });
  await screen.findByRole('link', { name: '2', current: 'page' });

  await view.user.clear(search);
  await view.user.type(search, 'Unsubmitted');
  const lastPage = screen.getByRole('link', { name: '4' });
  expect(screen.getByRole('table').closest('.mantine-TableScrollContainer-scrollContainer')).toBeTruthy();
  expect(lastPage.closest('.mantine-TableScrollContainer-scrollContainer')).toBeNull();
  await view.user.click(lastPage);
  await screen.findByRole('link', { name: '4', current: 'page' });
  expect(view.path).toBe('/admin/people?search=Smith&page=4');
  expect(index).toHaveBeenLastCalledWith({ offset: 75, pageSize: 25, search: 'Smith' }, expect.any(AbortSignal));
  expect(search.value).toBe('Unsubmitted');

  await view.navigate(-1);
  await screen.findByRole('link', { name: '2', current: 'page' });
  expect(search.value).toBe('Smith');

  await view.user.type(search, ' draft');
  await view.navigate(1);
  await screen.findByRole('link', { name: '4', current: 'page' });
  expect(search.value).toBe('Smith');

  await view.user.type(search, ' draft');
  await view.navigate('/admin/people');
  expect(search.value).toBe('');
});

it('returns to the original People search and page after paging through participation history', async () => {
  const term = 'Smith & Jones';
  const listPath = '/admin/people?page=3&search=Smith%20%26%20Jones';
  const index = vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [alice], headers: { 'x-total-count': '51' } });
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
  expect(index).toHaveBeenCalledWith({ offset: 50, pageSize: 25, search: term }, expect.any(AbortSignal));
});

it('preserves list context in the return link when the person fails to load', async () => {
  vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [alice], headers: { 'x-total-count': '51' } });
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

it('saves a phone-only Person and preserves the filtered People link', async () => {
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
  vi.spyOn(Api.people, 'index').mockResolvedValue({ data: [], headers: { 'x-total-count': '0' } });
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: person });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({ data: [], headers: {} });

  const { user } = renderPeople('/admin/people?search=Ren&page=2');
  await user.click(await screen.findByRole('link', { name: 'Add Person' }));
  const create = vi.spyOn(Api.people, 'create').mockResolvedValue({ data: person });
  await user.type(screen.getByRole('textbox', { name: 'First name' }), 'Ren');
  await user.click(screen.getByRole('button', { name: 'Save Person' }));
  expect(screen.getByText('Enter an email address or phone number.')).toBeTruthy();
  expect(create).not.toHaveBeenCalled();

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

it('displays Garden Display IDs in Assigned Plots and Participation History', async () => {
  const person = {
    id: 'person-1',
    firstName: 'Alex',
    lastName: 'Gardener',
    assignedPlots: [{ id: '11111111-1111-4111-8111-111111111111', displayId: 'PG-0001', name: 'Alpha Garden', streetAddress: '100 Test St', stage: 'active' }],
  };
  vi.spyOn(Api.people, 'get').mockResolvedValue({ data: person });
  vi.spyOn(Api.maintenance, 'index').mockResolvedValue({
    data: [{ id: 'rec-1', date: '2026-08-20', plotId: '22222222-2222-4222-8222-222222222222', plotDisplayId: 'PG-0042', plotName: 'Beta Garden', plotStreetAddress: '200 Test St', activity: ['Watered'], notes: null }],
    headers: {},
  });
  renderPeople('/admin/people/person-1');

  expect(await screen.findByText('PG-0001')).toBeTruthy();
  expect(await screen.findByText('PG-0042')).toBeTruthy();
  expect(screen.queryByText('11111111-1111-4111-8111-111111111111')).toBeNull();
  expect(screen.queryByText('22222222-2222-4222-8222-222222222222')).toBeNull();
});
