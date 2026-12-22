import { ApiError } from '../src/api-error.js';
import { setSession } from './mock-auth-client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { BrowserRouter, MemoryRouter, StaticRouter } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import App from '../src/App';
import Api from '../src/Api';
import { StaticContext } from '../src/StaticContext';

vi.mock('../src/Api', () => ({
  default: {
    plots: { get: vi.fn(), editAccess: vi.fn(), photos: vi.fn(), capabilities: vi.fn(), index: vi.fn() },
    maintenance: { index: vi.fn(), capabilities: vi.fn() },
  },
}));
vi.mock('../src/Components/GardenMap', () => ({ default: () => <div>Explore map</div> }));

const plot = {
  id: '11111111-1111-4111-8111-111111111111',
  stage: 'active',
  'Pocket Garden Name': 'Oak Street Garden',
  'Street Address': '100 Oak Street',
  'Location Description': 'The tree well by the corner',
  gardenCareNote: 'Water on Mondays',
  permissionAdditionalNote: 'Permission confirmed with the neighborhood group',
};
const gardenUrl = `${window.location.origin}/plots/${plot.id}`;

function openGarden (path = '/plots/recGarden') {
  render(
    <StaticContext value={{ authContext: { session: null }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[path]}><App /></MemoryRouter>
      </UnheadProvider>
    </StaticContext>
  );
  return userEvent.setup();
}

beforeEach(() => {
  Object.defineProperty(navigator, 'share', { value: undefined, writable: true, configurable: true });
  setSession(null);
  Api.plots.photos.mockReset().mockResolvedValue({ data: { visits: [] } });
  Api.plots.get.mockReset().mockResolvedValue({ data: plot });
  Api.plots.editAccess.mockResolvedValue({ data: { canEdit: false } });
  Api.plots.capabilities.mockResolvedValue({ data: { canCreatePlot: false } });
  Api.plots.index.mockResolvedValue({ data: [plot], headers: {} });
  Api.maintenance.index.mockReset().mockResolvedValue({ data: [], headers: {} });
  Api.maintenance.capabilities.mockResolvedValue({ data: {} });
});

afterEach(() => { delete navigator.share; });

it.each([
  ['garden', `/plots/${plot.id}`],
  ['unavailable sign', '/plots/carers/sign'],
])('hydrates a refreshed %s before restoring its Explore origin', async (_label, path) => {
  const originalUrl = window.location.href;
  const originalState = window.history.state;
  const app = (router) => (
    <StaticContext value={{ authContext: { session: null }, env: {} }}>
      <UnheadProvider head={createHead()}>{router}</UnheadProvider>
    </StaticContext>
  );
  const container = document.createElement('div');
  container.innerHTML = renderToString(app(<StaticRouter location={path}><App /></StaticRouter>));
  expect(Api.plots.photos).not.toHaveBeenCalled();
  document.body.append(container);
  window.history.replaceState({ usr: { exploreReturn: { key: 'list', path: '/?view=list', backSteps: 1 } } }, '', path);
  const onRecoverableError = vi.fn();
  let root;
  try {
    await act(async () => {
      root = hydrateRoot(container, app(<BrowserRouter><App /></BrowserRouter>), { onRecoverableError });
    });
    expect(await within(container).findByRole('link', { name: 'Back to results' })).toBeTruthy();
    expect(onRecoverableError).not.toHaveBeenCalled();
  } finally {
    await act(() => root?.unmount());
    container.remove();
    window.history.replaceState(originalState, '', originalUrl);
  }
});

it('offers program information and volunteering from the map entry point', () => {
  openGarden('/');

  expect(screen.getByRole('link', { name: 'About Pocket Gardens' }).getAttribute('href')).toBe('https://refuserefusesf.org/pocket-gardens');
  expect(screen.getByRole('link', { name: 'Volunteer' }).getAttribute('href')).toBe('https://refuserefusesf.org/volunteer');
});

it('includes the garden ID in the result link name when gardens share a title', async () => {
  const secondId = '22222222-2222-4222-8222-222222222222';
  Api.plots.index.mockResolvedValue({ data: [plot, { ...plot, id: secondId }], headers: {} });
  openGarden('/?view=list');

  const first = await screen.findByRole('link', { name: new RegExp(`Oak Street Garden ${plot.id}`) });
  expect(within(first).getByText(plot['Street Address'])).toBeTruthy();
  expect(within(first).getByText(plot['Location Description'])).toBeTruthy();
  expect(screen.getByRole('link', { name: new RegExp(`Oak Street Garden ${secondId}`) })).toBeTruthy();
});

it('opens a signed-out garden deep link in the full-height details panel', async () => {
  Api.plots.get.mockResolvedValue({ data: { ...plot, Latitude: 37.775, Longitude: -122.49 } });
  const user = openGarden();
  const garden = within(await screen.findByRole('complementary', { name: 'Garden details' }));

  expect(await garden.findByRole('heading', { name: plot['Pocket Garden Name'] })).toBeTruthy();
  expect(garden.getByRole('img', { name: 'No garden photo recorded yet' })).toBeTruthy();
  expect(garden.queryByRole('button', { name: /View photo/ })).toBeNull();
  expect(garden.getByText(plot['Street Address'])).toBeTruthy();
  expect(garden.getByText(plot['Location Description'])).toBeTruthy();
  expect(garden.getByText(plot.gardenCareNote)).toBeTruthy();
  expect(garden.getByText(plot.permissionAdditionalNote)).toBeTruthy();
  const directions = garden.getByRole('button', { name: 'Get directions' });
  await user.click(directions);
  expect(directions.getAttribute('aria-expanded')).toBe('true');
  const directionsLinks = [
    ['Google Maps', 'https://www.google.com/maps/dir/?api=1&destination=37.775%2C-122.49'],
    ['Apple Maps', 'https://maps.apple.com/directions?destination=37.775%2C-122.49'],
  ];
  for (const [name, href] of directionsLinks) {
    const link = (await screen.findByText(name)).closest('a');
    expect(link.getAttribute('href')).toBe(href);
    expect(link.target).toBe('_blank');
    expect(link.relList.contains('noopener')).toBe(true);
  }
  expect(garden.getByRole('link', { name: 'About Pocket Gardens' }).getAttribute('href')).toBe('https://refuserefusesf.org/pocket-gardens');
  expect(garden.getByRole('link', { name: 'Volunteer' }).getAttribute('href')).toBe('https://refuserefusesf.org/volunteer');
  expect(garden.queryByRole('link', { name: 'Edit garden details' })).toBeNull();
});

it('distinguishes a failed garden photo from a missing one', async () => {
  Api.plots.get.mockResolvedValue({ data: { ...plot, Photos: ['/broken.jpg'] } });
  openGarden();
  fireEvent.error(await screen.findByRole('img', { name: 'Reference photo of Oak Street Garden' }));
  expect(screen.getByRole('img', { name: 'Garden photo unavailable' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'View photo (1)' })).toBeTruthy();
});

it.each([
  ['missing', { Longitude: -122.49 }],
  ['out-of-range', { Latitude: 91, Longitude: -122.49 }],
])('omits directions for a garden with %s coordinates', async (_label, coordinates) => {
  Api.plots.get.mockResolvedValue({ data: { ...plot, ...coordinates } });
  openGarden();

  await screen.findByRole('heading', { name: plot['Pocket Garden Name'] });
  expect(screen.queryByRole('button', { name: 'Get directions' })).toBeNull();
});

it('keeps an archived garden accessible from a direct link to its updates', async () => {
  Api.plots.get.mockResolvedValue({ data: { ...plot, stage: 'archived' } });
  openGarden('/plots/recGarden?tab=updates');

  expect(await screen.findByRole('tab', { name: 'History', selected: true })).toBeTruthy();
  expect(within(screen.getByRole('complementary', { name: 'Garden details' })).getByText('Archived')).toBeTruthy();
  expect(await screen.findByText('No updates recorded yet.')).toBeTruthy();
  await waitFor(() => expect(Api.maintenance.capabilities).toHaveBeenCalled());
  expect(screen.queryByRole('link', { name: 'Add an update' })).toBeNull();
});

it('offers a way back to the map when a garden link is unavailable', async () => {
  Api.plots.get.mockRejectedValue(new ApiError('Request failed', { status: 404 }));
  const user = openGarden('/plots/missing');

  expect((await screen.findByRole('alert')).textContent).toContain('This garden link is unavailable.');
  expect(Api.plots.get).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Back to map' }));
  expect(screen.getByText('Explore map')).toBeTruthy();
  expect(screen.queryByText('This garden link is unavailable.')).toBeNull();
});

it.each([
  '/plots/',
  '/plots/recGarden/extra',
  '/plots/capabilities',
  '/plots/carers',
  '/plots/capabilities/sign',
  '/plots/carers/sign',
])('recovers from an invalid garden path %s', async (path) => {
  const user = openGarden(path);

  expect(screen.getByRole('alert').textContent).toContain('This garden link is unavailable.');
  expect(Api.plots.get).not.toHaveBeenCalled();
  expect(Api.plots.photos).not.toHaveBeenCalled();
  await user.click(screen.getByRole('link', { name: 'Back to map' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('allows a visitor to retry a temporary garden load failure', async () => {
  Api.plots.get.mockRejectedValueOnce(new Error('Network error'))
    .mockRejectedValueOnce(new ApiError('Request failed', { status: 503 }));
  const user = openGarden();

  const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 2500 });
  await user.click(retry);
  expect(await screen.findByRole('heading', { name: plot['Pocket Garden Name'] })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('shares the UUID garden URL when opened from a legacy ID with a tab and a fragment', async () => {
  const alias = 'recGarden';
  navigator.share = vi.fn().mockResolvedValue(undefined);
  const user = openGarden(`/plots/${alias}?tab=updates#details`);

  await user.click(await screen.findByRole('button', { name: 'Share' }));
  expect(Api.plots.get).toHaveBeenCalledWith(alias, expect.any(AbortSignal));
  expect(navigator.share).toHaveBeenCalledWith({ title: plot['Pocket Garden Name'], url: gardenUrl });
  expect(screen.queryByRole('textbox', { name: 'Garden link' })).toBeNull();
});

it('offers a selectable link and copies it when native sharing is unavailable', async () => {
  const user = openGarden();
  const writeText = vi.spyOn(navigator.clipboard, 'writeText');
  await user.click(await screen.findByRole('button', { name: 'Share' }));

  const input = screen.getByRole('textbox', { name: 'Garden link' });
  expect(input.value).toBe(gardenUrl);
  expect(input.readOnly).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Copy link' }));
  expect(writeText).toHaveBeenCalledWith(gardenUrl);
  expect((await screen.findByRole('status')).textContent).toBe('Link copied.');
});

it.each(['AbortError', 'NotAllowedError'])('keeps the link selectable after sharing fails with %s and clipboard access fails', async (errorName) => {
  navigator.share = vi.fn().mockRejectedValue(new DOMException('Unavailable', errorName));
  const user = openGarden();
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Unavailable', 'NotAllowedError'));
  const share = await screen.findByRole('button', { name: 'Share' });
  await user.click(share);
  await user.click(await screen.findByRole('button', { name: 'Copy link' }));
  expect((await screen.findByRole('status')).textContent).toBe('Select and copy the garden link.');
  const input = screen.getByRole('textbox', { name: 'Garden link' });
  expect(input.value).toBe(gardenUrl);
  input.focus();
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(input.value.length);
});

it('opens a one-garden sign from the public garden page and prints it on request', async () => {
  const zeroMargins = /@page\s*\{\s*margin:\s*0;?\s*\}/;
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  const user = openGarden('/plots/recGarden?tab=updates');
  const sign = await screen.findByRole('link', { name: 'Print sign' });
  expect(sign.getAttribute('href')).toBe(`/plots/${plot.id}/sign`);
  expect(document.head.textContent).not.toMatch(zeroMargins);
  await user.click(sign);
  await waitFor(() => expect(document.head.textContent).toMatch(zeroMargins));

  expect(await screen.findByRole('heading', { level: 1, name: plot['Pocket Garden Name'] })).toBeTruthy();
  expect(screen.getByText(plot['Street Address'])).toBeTruthy();
  expect(screen.getAllByRole('img', { name: 'QR code for this garden' })).toHaveLength(1);
  expect(screen.getByRole('link', { name: 'Back to garden' }).getAttribute('href')).toBe(`/plots/${plot.id}?tab=updates`);
  expect(print).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Print', exact: true }));
  expect(print).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('link', { name: 'Back to garden' }));
  expect(await screen.findByRole('tab', { name: 'History', selected: true })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Print sign' }));
  await waitFor(() => expect(document.head.textContent).not.toMatch(zeroMargins));
});

it('keeps the QR pattern stable across title, address, and incoming URL changes', async () => {
  openGarden('/plots/recGarden/sign');
  const before = await screen.findByRole('img', { name: 'QR code for this garden' });
  cleanup();

  Api.plots.get.mockResolvedValue({
    data: { ...plot, 'Pocket Garden Name': 'Renamed Garden', 'Street City Address (for Maps)': '101 Oak Street, San Francisco' },
  });
  openGarden(`/plots/${plot.id}/sign?source=test`);
  const after = await screen.findByRole('img', { name: 'QR code for this garden' });
  expect(after.outerHTML).toBe(before.outerHTML);
  expect(screen.getByRole('heading', { level: 1, name: 'Renamed Garden' })).toBeTruthy();
  expect(screen.getByText('101 Oak Street, San Francisco')).toBeTruthy();
  expect(screen.queryByText(plot['Street Address'])).toBeNull();
  cleanup();

  const otherId = '22222222-2222-4222-8222-222222222222';
  Api.plots.get.mockResolvedValue({ data: { ...plot, id: otherId } });
  openGarden(`/plots/${otherId}/sign`);
  const other = await screen.findByRole('img', { name: 'QR code for this garden' });
  expect(other.outerHTML).not.toBe(before.outerHTML);
});

it('shows an unavailable sign without a print action or a QR code', async () => {
  Api.plots.get.mockRejectedValue(new ApiError('Request failed', { status: 404 }));
  openGarden('/plots/missing/sign');

  expect((await screen.findByRole('alert')).textContent).toContain('This garden link is unavailable.');
  expect(screen.getByRole('link', { name: 'Back to map' }).getAttribute('href')).toBe('/');
  expect(screen.queryByRole('button', { name: 'Print', exact: true })).toBeNull();
  expect(screen.queryByRole('img', { name: 'QR code for this garden' })).toBeNull();
});

const photoVisit = { id: 'visit', date: null, credit: 'Community contributor', photos: [{ id: 'one', url: '/visit.jpg' }] };

it('opens all garden photos from the hero and navigates without loading History', async () => {
  Api.plots.get.mockResolvedValue({ data: { ...plot, Photos: ['/cover.jpg', '/second.jpg'] } });
  Api.plots.photos.mockResolvedValue({ data: { visits: [photoVisit] } });
  const user = openGarden();
  const hero = await screen.findByRole('button', { name: 'View photos (3)' });
  expect(Api.plots.photos.mock.calls[0][0]).toBe(plot.id);
  expect(screen.queryByText('More reference photos')).toBeNull();
  await user.click(hero);
  const dialog = within(await screen.findByRole('dialog', { name: 'Garden photos' }));
  const image = () => dialog.getByRole('img').getAttribute('src');
  const close = dialog.getByRole('button', { name: 'Close photo gallery' });
  const next = dialog.getByRole('button', { name: 'Next photo' });
  expect(image()).toBe('/cover.jpg');
  expect(dialog.getByText('1 of 3')).toBeTruthy();
  expect(dialog.getByRole('button', { name: 'Previous photo' }).getAttribute('aria-disabled')).toBe('true');
  await user.click(next);
  expect(image()).toBe('/second.jpg');
  expect(dialog.getByText('Garden reference photo 2')).toBeTruthy();
  fireEvent.error(dialog.getByRole('img'));
  await user.click(dialog.getByRole('button', { name: 'Try again' }));
  expect(image()).toBe('/second.jpg?retry=1');
  await user.keyboard('{ArrowLeft}');
  expect(image()).toBe('/cover.jpg');
  await user.click(next);
  await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
  expect(image()).toBe('/second.jpg');
  await user.keyboard('{ArrowRight}');
  expect(image()).toBe('/visit.jpg');
  expect(dialog.getByText('Date not recorded · Community contributor')).toBeTruthy();
  expect(next.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(next);
  await user.click(next);
  expect(image()).toBe('/visit.jpg');
  close.focus();
  await user.keyboard('{ArrowLeft}');
  expect(image()).toBe('/second.jpg');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(hero));
  expect(Api.maintenance.index).not.toHaveBeenCalled();
});

it('keeps the visit-only hero as a leaf and retries failed images inside the gallery', async () => {
  Api.plots.photos.mockResolvedValue({ data: { visits: [photoVisit] } });
  const user = openGarden();
  const hero = await screen.findByRole('button', { name: 'View photo (1)' });
  expect(hero.querySelector('img')).toBeNull();
  expect(document.querySelector('img[src="/visit.jpg"]')).toBeNull();
  await user.click(hero);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.queryByRole('button', { name: 'Next photo' })).toBeNull();
  fireEvent.error(dialog.getByRole('img', { name: 'Visit photo 1' }));
  expect(dialog.getByText('Photo unavailable')).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Try again' }));
  expect(dialog.getByRole('img').getAttribute('src')).toBe('/visit.jpg?retry=1');
  await user.click(dialog.getByRole('button', { name: 'Close photo gallery' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('discards a staff gallery and refreshes its count on a role change', async () => {
  const member = { id: 'member', emailVerified: true, firstName: 'Member', isAdmin: false };
  setSession({ ...member, isAdmin: true });
  Api.plots.photos.mockResolvedValueOnce({ data: { visits: [photoVisit] } });
  const record = { ...photoVisit, activity: [], observations: [], plants: [], createdAt: '2026-09-02T12:00:00Z' };
  Api.maintenance.index.mockResolvedValueOnce({ data: [record] }).mockResolvedValue({ data: [{ ...record, photos: [] }] });
  const user = openGarden('/plots/recGarden?tab=updates');
  const thumbnail = await screen.findByRole('button', { name: /View visit photo/ });
  expect(await screen.findByRole('button', { name: 'View photo (1)' })).toBeTruthy();
  await user.click(thumbnail);
  expect(await screen.findByRole('dialog')).toBeTruthy();
  await act(() => setSession(member));
  await waitFor(() => expect(Api.plots.photos).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await screen.findByRole('article')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /View (visit )?photo/ })).toBeNull();
});
