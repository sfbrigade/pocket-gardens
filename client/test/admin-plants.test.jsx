import { afterEach, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, StaticRouter, useLocation, useNavigate } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from '../src/Api';
import AdminPlantsRoutes from '../src/Admin/Plants/AdminPlantsRoutes';

afterEach(() => vi.restoreAllMocks());

const POPPY_ID = 'a1111111-1111-4111-8111-111111111111';
const LAVENDER_ID = 'a2222222-2222-4222-8222-222222222222';
const SPARSE_ID = 'a3333333-3333-4333-8333-333333333333';
const ALPHA_PLOT_ID = '11111111-1111-4111-8111-111111111111';
const BETA_PLOT_ID = '22222222-2222-4222-8222-222222222222';

function renderPlants (initialEntry = '/admin/plants') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

it('keeps current browse page when clearing an unsubmitted draft and server-renders detail safely', async () => {
  vi.spyOn(Api.adminPlants, 'index').mockResolvedValue({ data: [lavender], headers: {} });
  const view = renderPlants('/admin/plants?page=2');
  await screen.findByRole('link', { name: 'English Lavender' });

  const search = screen.getByRole('textbox', { name: 'Search plants' });
  await view.user.type(search, 'Draft');
  await view.user.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(search.value).toBe('');
  expect(view.path).toBe('/admin/plants?page=2');

  const queryClient = new QueryClient();
  const html = renderToString(
    <UnheadProvider head={createHead()}>
      <StaticRouter location={`/admin/plants/${POPPY_ID}`}>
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
  expect(html).toContain('Back to Plant Library');
  expect(html).toContain('Loading plant');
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

  const alphaLink = screen.getByRole('link', { name: 'Alpha Garden' });
  expect(alphaLink.getAttribute('href')).toBe(`/plots/${ALPHA_PLOT_ID}?tab=plants`);
  expect(screen.getByText('Active')).toBeTruthy();
  expect(screen.getByText('Current')).toBeTruthy();

  const betaLink = screen.getByRole('link', { name: 'Pocket garden' });
  expect(betaLink.getAttribute('href')).toBe(`/plots/${BETA_PLOT_ID}?tab=plants`);
  expect(screen.getByText('Preparing')).toBeTruthy();
  expect(screen.getByText('Planned')).toBeTruthy();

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

  get.mockRejectedValueOnce({ response: { status: 404 } });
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
