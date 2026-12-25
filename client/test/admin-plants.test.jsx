import { createQueryClient } from '../src/query-client.js';
import { ApiError } from '../src/api-error.js';
import { afterEach, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, StaticRouter, useLocation, useNavigate } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import { exploreQueryOptions, plotPlantQueryOptions } from 'src/plots';
import Api from '../src/Api';
import { clearAccountQueries } from '../src/auth-session';
import AdminPlantsRoutes from '../src/Admin/Plants/AdminPlantsRoutes';
import detailClasses from '../src/Admin/Plants/AdminPlantDetail.module.css';

afterEach(() => vi.restoreAllMocks());

const POPPY_ID = 'a1111111-1111-4111-8111-111111111111';
const LAVENDER_ID = 'a2222222-2222-4222-8222-222222222222';
const SPARSE_ID = 'a3333333-3333-4333-8333-333333333333';
const ALPHA_PLOT_ID = '11111111-1111-4111-8111-111111111111';
const BETA_PLOT_ID = '22222222-2222-4222-8222-222222222222';
const OAK_PLOT_ID = '33333333-3333-4333-8333-333333333333';

function renderPlants (initialEntry = '/admin/plants') {
  const queryClient = createQueryClient({ queries: { retry: false } });
  const user = userEvent.setup();
  let location;
  let navigate;

  function TrackNavigation () {
    location = useLocation();
    navigate = useNavigate();
    return null;
  }

  const { unmount } = render(
    <UnheadProvider head={createHead()}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <QueryClientProvider client={queryClient}>
          <MantineProvider>
            <TrackNavigation />
            <Routes>
              <Route path='/admin/plants/*' element={<AdminPlantsRoutes />} />
            </Routes>
          </MantineProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </UnheadProvider>
  );

  return {
    queryClient,
    unmount,
    user,
    get path () { return location.pathname + location.search; },
    navigate: (to) => act(async () => { navigate(to); }),
  };
}

const poppy = {
  id: POPPY_ID,
  createdAt: '2025-01-01T00:00:00Z',
  plantName: 'California Poppy',
  commonName: 'Poppy',
  latinName: 'Eschscholzia californica',
  photos: [{ id: 'p1', url: '/api/assets/plant_photos/p1/file/poppy.jpg' }],
  gardenCount: 2,
};

const lavender = {
  id: LAVENDER_ID,
  createdAt: '2025-01-02T00:00:00Z',
  plantName: null,
  commonName: 'English Lavender',
  latinName: 'Lavandula angustifolia',
  photos: [],
  gardenCount: 1,
};

const sparse = {
  id: SPARSE_ID,
  createdAt: '2025-01-03T00:00:00Z',
  plantName: '   ',
  commonName: null,
  latinName: '',
  photos: [],
  gardenCount: 0,
};

it('renders plants with fallback titles, garden counts, and handles broken thumbnails', async () => {
  const index = vi.spyOn(Api.adminPlants, 'index').mockResolvedValue({
    data: [poppy, lavender, sparse],
    headers: {},
  });

  renderPlants('/admin/plants?page=not-a-number');
  expect(index).toHaveBeenCalledWith({ offset: 0, pageSize: 25 }, expect.any(AbortSignal));

  expect(await screen.findByRole('link', { name: 'California Poppy' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'English Lavender' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Unnamed plant' })).toBeTruthy();
  expect(screen.getByText('2 gardens')).toBeTruthy();
  expect(screen.getByText('1 garden')).toBeTruthy();
  expect(screen.getByText('0 gardens')).toBeTruthy();

  const img = document.querySelector('img[src="/api/assets/plant_photos/p1/file/poppy.jpg"]');
  expect(img).toBeTruthy();
  fireEvent.error(img);
  expect(document.querySelector('img[src="/api/assets/plant_photos/p1/file/poppy.jpg"]')).toBeNull();
});

it('trims search, clears search, ignores stale responses, and restores state on Back and Forward', async () => {
  const earlierSearch = Promise.withResolvers();
  const index = vi.spyOn(Api.adminPlants, 'index')
    .mockReturnValueOnce(earlierSearch.promise)
    .mockResolvedValueOnce({ data: [lavender], headers: {} })
    .mockResolvedValueOnce({ data: [poppy, lavender], headers: {} })
    .mockResolvedValue({ data: [lavender], headers: {} });

  const view = renderPlants('/admin/plants?search=Poppy&page=2');
  expect(index).toHaveBeenCalledWith({ offset: 25, pageSize: 25, search: 'Poppy' }, expect.any(AbortSignal));

  const search = screen.getByRole('textbox', { name: 'Search plants' });
  await view.user.clear(search);
  await view.user.type(search, '  Lavender  ');
  await view.user.click(screen.getByRole('button', { name: 'Search', exact: true }));

  await screen.findByRole('link', { name: 'English Lavender' });
  expect(view.path).toBe('/admin/plants?search=Lavender');
  expect(search.value).toBe('Lavender');

  await act(async () => {
    earlierSearch.resolve({ data: [poppy], headers: { 'x-next-offset': '50' } });
  });
  expect(screen.getByRole('link', { name: 'English Lavender' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'California Poppy' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Next' })).toBeNull();

  await view.user.click(screen.getByRole('button', { name: 'Clear search' }));
  await screen.findByRole('link', { name: 'California Poppy' });
  expect(view.path).toBe('/admin/plants');
  expect(search.value).toBe('');

  await view.navigate(-1);
  await waitFor(() => {
    expect(view.path).toBe('/admin/plants?search=Lavender');
    expect(search.value).toBe('Lavender');
  });
});

it('supports Next/Previous pagination, out-of-range page recovery, empty states, and retryable list errors', async () => {
  const index = vi.spyOn(Api.adminPlants, 'index')
    .mockResolvedValueOnce({ data: [poppy], headers: { 'x-next-offset': '25' } })
    .mockResolvedValueOnce({ data: [lavender], headers: {} });

  const view = renderPlants('/admin/plants');
  await screen.findByRole('link', { name: 'California Poppy' });
  await view.user.click(screen.getByRole('link', { name: 'Next' }));
  await screen.findByRole('link', { name: 'English Lavender' });
  expect(view.path).toBe('/admin/plants?page=2');
  expect(index).toHaveBeenLastCalledWith({ offset: 25, pageSize: 25 }, expect.any(AbortSignal));
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);

  index.mockResolvedValueOnce({ data: [], headers: {} });
  await view.navigate('/admin/plants?search=Sage&page=4');
  await screen.findByText('No plants on this page.');
  expect(screen.getByRole('link', { name: 'Go to page 1' }).getAttribute('href')).toBe('/admin/plants?search=Sage');

  index.mockResolvedValueOnce({ data: [], headers: {} });
  await view.navigate('/admin/plants?search=Unknown');
  await screen.findByText('No plants match your search.');

  index.mockResolvedValueOnce({ data: [], headers: {} });
  await view.navigate('/admin/plants');
  await screen.findByText('No plants in the library yet.');

  index.mockRejectedValueOnce(new Error('Network down')).mockResolvedValueOnce({ data: [poppy], headers: {} });
  await view.navigate('/admin/plants?search=RetryMe');
  await screen.findByText('Unable to load Plant Library.');
  expect(screen.queryByRole('table')).toBeNull();
  await view.user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('link', { name: 'California Poppy' });
});

it('keeps current browse page when clearing an unsubmitted draft', async () => {
  vi.spyOn(Api.adminPlants, 'index').mockResolvedValue({ data: [lavender], headers: {} });
  const view = renderPlants('/admin/plants?page=2');
  await screen.findByRole('link', { name: 'English Lavender' });

  const search = screen.getByRole('textbox', { name: 'Search plants' });
  await view.user.type(search, 'Draft');
  await view.user.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(search.value).toBe('');
  expect(view.path).toBe('/admin/plants?page=2');
});

it('server-renders creation while detail and edit wait for the requested plant', () => {
  const queryClient = createQueryClient();
  const renderRoute = location => renderToString(
    <UnheadProvider head={createHead()}>
      <StaticRouter location={location}>
        <QueryClientProvider client={queryClient}>
          <MantineProvider>
            <Routes>
              <Route path='/admin/plants/*' element={<AdminPlantsRoutes />} />
            </Routes>
          </MantineProvider>
        </QueryClientProvider>
      </StaticRouter>
    </UnheadProvider>
  );
  const html = renderRoute('/admin/plants/' + POPPY_ID);
  expect(html).toContain('Back to Plant Library');
  expect(html).toContain('Loading plant');
  expect(renderRoute('/admin/plants/new')).toContain('Save plant');
  const edit = renderRoute('/admin/plants/' + POPPY_ID + '/edit');
  expect(edit).toContain('Loading plant');
  expect(edit).not.toContain('<form');
  queryClient.clear();
});

it('opens a plant detail record, shows reference fields, photos, derived gardens, and returns to list context', async () => {
  const listPath = '/admin/plants?search=Poppy&page=2';
  vi.spyOn(Api.adminPlants, 'index').mockResolvedValue({ data: [poppy], headers: {} });
  vi.spyOn(Api.adminPlants, 'get').mockResolvedValue({
    data: {
      id: POPPY_ID,
      createdAt: '2025-01-01T00:00:00Z',
      plantName: 'California Poppy',
      commonName: null,
      latinName: 'Eschscholzia californica',
      photos: [
        { id: 'p1', url: '/api/assets/plant_photos/p1/file/first.jpg' },
        { id: 'p2', url: '/api/assets/plant_photos/p2/file/broken.jpg' },
      ],
      gardens: [
        { plotId: ALPHA_PLOT_ID, name: 'Alpha Garden', streetAddress: '100 Test St', stage: 'active', state: 'current' },
        { plotId: BETA_PLOT_ID, name: null, streetAddress: null, stage: 'preparing', state: 'planned' },
        { plotId: OAK_PLOT_ID, name: 'Oak Garden', state: 'current' },
      ],
    },
  });

  const view = renderPlants(listPath);
  await view.user.click(await screen.findByRole('link', { name: 'California Poppy' }));
  expect(view.path).toBe(`/admin/plants/${POPPY_ID}`);
  expect(await screen.findByRole('heading', { name: 'California Poppy', level: 1 })).toBeTruthy();

  const referenceList = document.querySelector('dl');
  expect(within(referenceList).getAllByText('Not recorded')).toHaveLength(3);
  expect(within(referenceList).getByText('Eschscholzia californica')).toBeTruthy();

  const broken = screen.getByAltText('California Poppy photo 2');
  fireEvent.error(broken);
  expect(screen.getByText('Photo unavailable')).toBeTruthy();

  for (const { name, plotId, label, stage, status } of [
    { name: /Alpha Garden/, plotId: ALPHA_PLOT_ID, label: 'Active', stage: 'active', status: 'Current' },
    { name: /Pocket garden/, plotId: BETA_PLOT_ID, label: 'Preparing', stage: 'preparing', status: 'Planned' },
    { name: /Oak Garden/, plotId: OAK_PLOT_ID, label: 'Stage not recorded', status: 'Current' },
  ]) {
    const row = within(screen.getByRole('row', { name }));
    expect(row.getByRole('link', { name }).getAttribute('href')).toBe(`/plots/${plotId}?tab=plants`);
    const stageCell = row.getByRole('cell', { name: label });
    expect(stageCell.querySelector('[data-stage]')?.dataset.stage).toBe(stage);
    expect(row.getByRole('cell', { name: status })).toBeTruthy();
  }

  const back = screen.getByRole('link', { name: 'Back to Plant Library' });
  expect(back.getAttribute('href')).toBe(listPath);
  await view.user.click(back);
  await screen.findByRole('link', { name: 'California Poppy' });
  expect(view.path).toBe(listPath);
});

it('handles sparse records with no photos or gardens, invalid IDs, 404s, and retryable detail failures', async () => {
  const get = vi.spyOn(Api.adminPlants, 'get');
  const view = renderPlants('/admin/plants/not-a-uuid');

  expect(await screen.findByRole('heading', { name: 'Plant not found' })).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: 'Back to Plant Library' }).getAttribute('href')).toBe('/admin/plants');

  get.mockRejectedValueOnce(new ApiError('Request failed', { status: 404 }));
  await view.navigate(`/admin/plants/${LAVENDER_ID}`);
  expect(await screen.findByRole('heading', { name: 'Plant not found' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();

  get
    .mockRejectedValueOnce(new Error('Server error'))
    .mockResolvedValueOnce({
      data: {
        id: SPARSE_ID,
        createdAt: '2025-01-03T00:00:00Z',
        plantName: null,
        commonName: '   ',
        latinName: null,
        photos: [],
        gardens: [],
      },
    });
  await view.navigate(`/admin/plants/${SPARSE_ID}`);
  expect(await screen.findByText('Unable to load plant record.')).toBeTruthy();
  await view.user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('heading', { name: 'Unnamed plant', level: 1 })).toBeTruthy();
  expect(screen.getByText('No photos recorded.')).toBeTruthy();
  expect(screen.getByText('No garden links recorded.')).toBeTruthy();
});

const detail = {
  ...poppy,
  commonName: ' Poppy ',
  characteristics: 'Yellow petals\nFine leaves',
  careInstructions: 'Full sun',
  gardens: [{ plotId: ALPHA_PLOT_ID, name: 'Alpha Garden', state: 'current' }],
};
const editPath = '/admin/plants/' + POPPY_ID + '/edit';
const field = name => screen.getByRole('textbox', { name });
const button = name => screen.getByRole('button', { name });

it('creates a plant with just a name, prevents duplicate submits, and keeps the library context', async () => {
  const pending = Promise.withResolvers();
  const record = { ...sparse, plantName: 'Sage', gardens: [] };
  vi.spyOn(Api.adminPlants, 'index').mockResolvedValue({ data: [], headers: {} });
  vi.spyOn(Api.adminPlants, 'get').mockResolvedValue({ data: record });
  const create = vi.spyOn(Api.adminPlants, 'create').mockReturnValue(pending.promise);
  const view = renderPlants('/admin/plants?search=Sage&page=2');
  view.queryClient.setQueryData(['plant-directory', 'Sage'], { pages: [] });
  await view.user.click(screen.getByRole('link', { name: 'Add plant' }));
  expect(view.path).toBe('/admin/plants/new');
  await view.user.type(field(/Plant name/), '   ');
  await view.user.click(button('Save plant'));
  expect(await screen.findByText('Enter a plant name.')).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(field(/Plant name/));
  await view.user.type(field(/Plant name/), 'Sage ');
  await view.user.dblClick(button('Save plant'));
  expect(button('Save plant').disabled).toBe(true);
  expect(create).toHaveBeenCalledExactlyOnceWith({ plantName: 'Sage' });
  await act(async () => pending.resolve({ data: record }));
  await screen.findByText('Plant added.');
  expect(view.path).toBe('/admin/plants/' + SPARSE_ID);
  expect(screen.getByRole('link', { name: 'Back to Plant Library' }).getAttribute('href')).toBe('/admin/plants?search=Sage&page=2');
  expect(view.queryClient.getQueryState(['plant-directory', 'Sage']).isInvalidated).toBe(true);
  expect(view.queryClient.getQueryState(['admin-plants', 'list', 'Sage', 2]).isInvalidated).toBe(true);
  await view.user.click(screen.getByRole('link', { name: 'Edit plant' }));
  await view.user.click(await screen.findByRole('button', { name: 'Cancel' }));
  expect(screen.queryByText('Plant added.')).toBeNull();
  expect(view.path).toBe('/admin/plants/' + SPARSE_ID);
  await view.navigate(-1);
  expect(screen.queryByText('Plant added.')).toBeNull();
});

it('refreshes the library even when its first read is still pending at save time', async () => {
  const pending = Promise.withResolvers();
  const staleList = Promise.withResolvers();
  vi.spyOn(Api.adminPlants, 'create').mockReturnValue(pending.promise);
  const saved = { ...sparse, plantName: 'A' };
  const index = vi.spyOn(Api.adminPlants, 'index')
    .mockReturnValueOnce(staleList.promise)
    .mockResolvedValue({ data: [saved] });
  const view = renderPlants('/admin/plants/new');
  await view.user.type(field(/Plant name/), 'A');
  await view.user.click(button('Save plant'));
  await view.navigate('/admin/plants');
  expect(index).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve({ data: saved }));
  await act(async () => staleList.resolve({ data: [] }));
  await screen.findByRole('link', { name: 'A' });
  expect(view.path).toBe('/admin/plants');
});

it('hides cached plant details when access is denied on refresh', async () => {
  vi.spyOn(Api.adminPlants, 'get')
    .mockResolvedValueOnce({ data: detail })
    .mockRejectedValueOnce(new ApiError('Request failed', { status: 403 }));
  const { queryClient } = renderPlants('/admin/plants/' + POPPY_ID);
  await screen.findByText('Alpha Garden');
  await act(async () => queryClient.invalidateQueries({ queryKey: ['admin-plants'] }));
  await screen.findByText('Unable to load plant record.');
  expect(screen.queryByText('Alpha Garden')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Edit plant' })).toBeNull();
});

it('shows a retry instead of leaving an offline editor loading indefinitely', async () => {
  vi.spyOn(Api.adminPlants, 'get')
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValue({ data: detail });
  try {
    onlineManager.setOnline(false);
    const { user } = renderPlants(editPath);
    await screen.findByText('Unable to load plant record.');
    await act(async () => onlineManager.setOnline(true));
    await user.click(button('Try again'));
    await screen.findByDisplayValue('California Poppy');
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
});

it('reports offline saves immediately and does not submit on reconnect', async () => {
  const create = vi.spyOn(Api.adminPlants, 'create').mockRejectedValue(new Error('Offline'));
  const { user } = renderPlants('/admin/plants/new');
  await user.type(field(/Plant name/), 'A');
  try {
    onlineManager.setOnline(false);
    await user.click(button('Save plant'));
    await screen.findByText(/could not confirm the save/);
    expect(button('Save plant').disabled).toBe(false);
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
  expect(create).toHaveBeenCalledTimes(1);
});

it('does not restore private plant data when a save completes after logout', async () => {
  const pending = Promise.withResolvers();
  vi.spyOn(Api.adminPlants, 'get').mockResolvedValue({ data: detail });
  vi.spyOn(Api.adminPlants, 'update').mockReturnValue(pending.promise);
  const { user, queryClient, unmount } = renderPlants(editPath);
  await user.clear(await screen.findByLabelText('Characteristics'));
  await user.click(button('Save changes'));
  expect(queryClient.isMutating()).toBe(1);
  const planting = plotPlantQueryOptions(ALPHA_PLOT_ID, POPPY_ID).queryKey;
  queryClient.setQueryData(planting, { plant: poppy });
  unmount();
  clearAccountQueries(queryClient);
  await act(async () => pending.resolve({ data: { ...detail, characteristics: null } }));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(queryClient.getQueriesData({ queryKey: ['admin-plants'] })).toEqual([]);
  expect(queryClient.getQueryState(planting).isInvalidated).toBe(true);
});

it('opens a fresh edit session and reviews only the saved changes even if refresh fails', async () => {
  const fresh = Promise.withResolvers();
  const saved = { ...detail, plantName: 'Golden poppy', commonName: null, careInstructions: 'Full sun\nLittle water' };
  vi.spyOn(Api.adminPlants, 'get')
    .mockResolvedValueOnce({ data: { ...detail, plantName: 'Old name' } })
    .mockReturnValueOnce(fresh.promise)
    .mockRejectedValueOnce(new Error('Offline'));
  const index = vi.spyOn(Api.adminPlants, 'index').mockResolvedValue({ data: [poppy, lavender] });
  const update = vi.spyOn(Api.adminPlants, 'update').mockResolvedValue({ data: saved });
  const view = renderPlants({ pathname: '/admin/plants/' + POPPY_ID, state: { plantListQueryString: '?page=2' } });
  await view.user.click(await screen.findByRole('link', { name: 'Edit plant' }));
  expect(view.path).toBe(editPath);
  expect(screen.queryByRole('textbox')).toBeNull();
  await act(async () => fresh.resolve({ data: detail }));
  await screen.findByDisplayValue('California Poppy');
  await waitFor(() => expect(document.title).toBe('Edit plant'));
  expect(field('Common name').value).toBe('Poppy');
  expect(button('Save changes').disabled).toBe(true);
  expect(index).not.toHaveBeenCalled();
  await view.user.clear(field('Common name'));
  await view.user.type(field('General care instructions'), '{End}{Enter}Little water');
  await view.user.clear(field(/Plant name/));
  const searchKey = exploreQueryOptions({ query: 'poppy', page: 1 }).queryKey;
  view.queryClient.setQueryData(searchKey, { plots: [] });
  await view.user.type(field(/Plant name/), 'Golden poppy');
  await screen.findByText('Similar plants in the library');
  expect(index).toHaveBeenCalledWith({ search: 'Golden poppy', pageSize: 4 }, expect.any(AbortSignal));
  expect(screen.queryByRole('link', { name: 'California Poppy' })).toBeNull();
  expect(screen.getByRole('link', { name: 'English Lavender' })).toBeTruthy();
  const garden = ['plot', 'garden'];
  const planting = plotPlantQueryOptions('garden', POPPY_ID.toUpperCase()).queryKey;
  const unrelated = plotPlantQueryOptions('garden', LAVENDER_ID).queryKey;
  view.queryClient.setQueryData(unrelated, { plant: lavender });
  view.queryClient.setQueryData(garden, {});
  view.queryClient.setQueryData(planting, {});
  await view.user.click(button('Save changes'));
  await screen.findByText('Plant updated.');
  expect(view.queryClient.getQueryState(searchKey).isInvalidated).toBe(true);
  expect(view.queryClient.getQueryState(garden).isInvalidated).toBe(true);
  expect(view.queryClient.getQueryState(planting).isInvalidated).toBe(true);
  expect(view.queryClient.getQueryState(unrelated).isInvalidated).toBe(false);
  expect(update).toHaveBeenCalledExactlyOnceWith(POPPY_ID, {
    plantName: saved.plantName,
    commonName: null,
    careInstructions: saved.careInstructions,
  });
  await screen.findByText(/Unable to refresh plant details/);
  expect(screen.getByText('Plant updated.')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Golden poppy' })).toBeTruthy();
  await waitFor(() => expect(document.title).toBe('Golden poppy'));
  expect(screen.getByText('Full sun Little water').classList.contains(detailClasses.referenceValue)).toBe(true);
  expect(screen.getByRole('link', { name: 'Alpha Garden' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Back to Plant Library' }).getAttribute('href')).toBe('/admin/plants?page=2');
});

it('submits optional fields despite failed duplicate lookup and keeps values through save errors', async () => {
  const index = vi.spyOn(Api.adminPlants, 'index').mockRejectedValue(new Error('Offline'));
  const create = vi.spyOn(Api.adminPlants, 'create')
    .mockRejectedValueOnce(new ApiError('Validation', {
      status: 422,
      issues: [
        { path: 'photos', message: 'Reattach this photo.' },
        { path: 'body', message: 'Review the form.' },
        { path: 'commonName', message: 'Check this name.' },
      ]
    }))
    .mockRejectedValueOnce(new ApiError('Request failed', { status: 403 }))
    .mockRejectedValueOnce(new ApiError('Request failed', { status: 500 }));
  const { user } = renderPlants('/admin/plants/new');
  await user.type(field(/Plant name/), 'Sage');
  await user.type(field('Common name'), 'White sage');
  await user.type(field('Scientific name'), 'Salvia apiana');
  await user.type(field('Characteristics'), 'Silver{Enter}Fragrant');
  await user.type(field('General care instructions'), 'Dry soil');
  await waitFor(() => expect(index).toHaveBeenCalledWith({ search: 'Sage', pageSize: 3 }, expect.any(AbortSignal)));
  await user.click(button('Save plant'));
  expect(create).toHaveBeenCalledWith({
    plantName: 'Sage',
    commonName: 'White sage',
    latinName: 'Salvia apiana',
    characteristics: 'Silver\nFragrant',
    careInstructions: 'Dry soil',
  });
  await screen.findByText('Review the form.');
  expect(screen.getByText('Reattach this photo.')).toBeTruthy();
  expect(screen.getByText('Check this name.')).toBeTruthy();
  await user.click(button('Save plant'));
  await screen.findByText('Only active staff can save plants.');
  await user.click(button('Save plant'));
  await screen.findByText(/could not confirm the save/);
  expect(field('Characteristics').value).toBe('Silver\nFragrant');
  expect(screen.queryByText('Plant added.')).toBeNull();
});

it('requires a real name on sparse edits and handles a missing record during save', async () => {
  const get = vi.spyOn(Api.adminPlants, 'get').mockResolvedValue({ data: { ...sparse, gardens: [] } });
  const update = vi.spyOn(Api.adminPlants, 'update').mockRejectedValue(new ApiError('Request failed', { status: 404 }));
  const view = renderPlants('/admin/plants/invalid/edit');
  expect(await screen.findByText('Plant not found')).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
  await view.navigate('/admin/plants/' + SPARSE_ID + '/edit');
  await view.user.type(await screen.findByLabelText('Characteristics'), 'Small');
  await view.user.click(button('Save changes'));
  await screen.findByText('Enter a plant name.');
  expect(update).not.toHaveBeenCalled();
  await view.user.type(field(/Plant name/), 'Sage');
  await view.user.click(button('Save changes'));
  await screen.findByText(/This plant could not be found/);
  expect(update).toHaveBeenCalledWith(SPARSE_ID, { plantName: 'Sage', characteristics: 'Small' });
});

it('preserves selection order during concurrent uploads and submits the reordered gallery without URLs', async () => {
  vi.spyOn(Api.adminPlants, 'get').mockResolvedValue({ data: detail });
  vi.spyOn(Api.adminPlants, 'index').mockResolvedValue({ data: [] });
  const update = vi.spyOn(Api.adminPlants, 'update').mockResolvedValue({ data: detail });
  const first = Promise.withResolvers();
  vi.spyOn(Api.assets, 'create')
    .mockResolvedValueOnce({ data: { filename: 'one.jpg', url: '/one' } })
    .mockResolvedValueOnce({ data: { filename: 'two.jpg', url: '/two' } });
  vi.spyOn(Api.assets, 'upload').mockImplementation(url => url === '/one' ? first.promise : Promise.resolve());
  const view = renderPlants(editPath);
  await screen.findByText('Choose or drop photos');
  const files = ['one', 'two'].map(name => new File(['data'], name + '.jpg', { type: 'image/jpeg' }));
  await view.user.upload(document.querySelector('input[type=file]'), files);
  await screen.findByText('Ready to save');
  expect(button('Save changes').disabled).toBe(true);
  await act(async () => first.resolve());
  await waitFor(() => expect(screen.getAllByText('Ready to save')).toHaveLength(2));
  await view.user.click(button('Move photo 2 up'));
  await view.user.click(button('Save changes'));
  expect(update).toHaveBeenCalledWith(POPPY_ID, { photos: [{ upload: 'one.jpg' }, { id: 'p1' }, { upload: 'two.jpg' }] });
});

it('reports offline photo failures immediately, allows retry and can remove the entire gallery', async () => {
  vi.spyOn(Api.adminPlants, 'get').mockResolvedValue({ data: detail });
  const update = vi.spyOn(Api.adminPlants, 'update').mockResolvedValue({ data: { ...detail, photos: [] } });
  vi.spyOn(Api.assets, 'create').mockResolvedValue({ data: { filename: 'one.jpg', url: '/one' } });
  vi.spyOn(Api.assets, 'upload').mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({});
  const { user } = renderPlants(editPath);
  await screen.findByText('Choose or drop photos');
  try {
    onlineManager.setOnline(false);
    await user.upload(document.querySelector('input[type=file]'), new File(['data'], 'one.jpg', { type: 'image/jpeg' }));
    await screen.findByText(/Upload failed/);
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
  expect(button('Save changes').disabled).toBe(true);
  await user.click(button('Retry upload'));
  await screen.findByText('Ready to save');
  await user.click(button('Remove photo 2'));
  expect(button('Save changes').disabled).toBe(true);
  await user.click(button('Remove photo 1'));
  await user.click(button('Save changes'));
  expect(update).toHaveBeenCalledWith(POPPY_ID, { photos: [] });
});
