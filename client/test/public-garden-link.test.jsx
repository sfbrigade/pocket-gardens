import { ApiError } from '../src/api-error.js';
import { setSession } from './mock-auth-client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QRCodeSVG } from 'qrcode.react';
import { hydrateRoot } from 'react-dom/client';
import { BrowserRouter, MemoryRouter } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import App from '../src/App';
import { render as renderPage } from 'src/entry-server';
import Api from '../src/Api';
import { StaticContext } from '../src/StaticContext';

vi.mock('../src/Api', async (importOriginal) => ({
  default: {
    assets: (await importOriginal()).default.assets,
    plots: { get: vi.fn(), stage: vi.fn(), history: vi.fn(), editAccess: vi.fn(), photos: vi.fn(), capabilities: vi.fn(), index: vi.fn() },
    maintenance: { capabilities: vi.fn() },
  },
}));
vi.mock('../src/Components/GardenMap', () => ({ default: () => <div>Explore map</div> }));

const plot = {
  id: '11111111-1111-4111-8111-111111111111',
  displayId: 'PG-0001',
  stage: 'active',
  'Pocket Garden Name': 'Oak Street Garden',
  'Street Address': '100 Oak Street',
  'Location Description': 'The tree well by the corner',
  gardenCareNote: 'Water on Mondays',
  permissionAdditionalNote: 'Permission confirmed with the neighborhood group',
};
const gardenUrl = `${window.location.origin}/plots/${plot.id}`;

function openGarden (path = '/plots/PG-0001', resolved = false) {
  render(
    <StaticContext value={{ authContext: { session: null, resolved }, env: {} }}>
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
  Api.plots.stage.mockResolvedValue({ data: { stage: 'active', allowedTransitions: ['paused', 'archived'] } });
  Api.plots.editAccess.mockResolvedValue({ data: { canEdit: false } });
  Api.plots.capabilities.mockResolvedValue({ data: { canCreatePlot: false } });
  Api.plots.index.mockResolvedValue({ data: [plot], headers: {} });
  Api.plots.history.mockReset().mockResolvedValue({ data: [], headers: {} });
  Api.maintenance.capabilities.mockResolvedValue({ data: {} });
});

afterEach(() => { delete navigator.share; });

it.each([
  ['garden', `/plots/${plot.id}`],
  ['unavailable sign', '/plots/carers/sign'],
])('hydrates a refreshed %s before restoring its Explore origin', async (_label, path) => {
  const originalUrl = window.location.href;
  const originalState = window.history.state;
  const context = { context: {} };
  const { html } = await renderPage({ url: path, urlData: () => path }, {}, context);
  const app = (router) => (
    <StaticContext value={context.context}>
      <UnheadProvider head={createHead()}>{router}</UnheadProvider>
    </StaticContext>
  );
  const container = document.createElement('div');
  container.innerHTML = html;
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

it('offers a way back to the map when a garden link is unavailable', async () => {
  Api.plots.get.mockRejectedValue(new ApiError('Request failed', { status: 404 }));
  const user = openGarden('/plots/missing');

  expect((await screen.findByRole('alert')).textContent).toContain('This garden link is unavailable.');
  expect(Api.plots.get).toHaveBeenCalledTimes(1);
  expect(Api.plots.photos).not.toHaveBeenCalled();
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

it('shares the UUID garden URL from a Display ID alias with a tab and fragment', async () => {
  const alias = 'pg-0001';
  navigator.share = vi.fn().mockResolvedValue(undefined);
  const user = openGarden(`/plots/${alias}?tab=updates#details`);

  await user.click(await screen.findByRole('button', { name: 'Share' }));
  expect(Api.plots.get).toHaveBeenCalledWith(alias, expect.any(AbortSignal), 'omit');
  expect(navigator.share).toHaveBeenCalledWith({ title: plot['Pocket Garden Name'], url: gardenUrl });
  expect(screen.getByText(plot.displayId)).toBeTruthy();
  expect(screen.queryByText(plot.id)).toBeNull();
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

it('keeps the link selectable after sharing fails with AbortError and clipboard access fails', async () => {
  navigator.share = vi.fn().mockRejectedValue(new DOMException('Unavailable', 'AbortError'));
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
  const user = openGarden('/plots/PG-0001?tab=updates');
  const sign = await screen.findByRole('link', { name: 'Print sign' });
  expect(sign.getAttribute('href')).toBe(`/plots/${plot.id}/sign`);
  expect(document.head.textContent).not.toMatch(zeroMargins);
  await user.click(sign);
  await waitFor(() => expect(document.head.textContent).toMatch(zeroMargins));

  expect(await screen.findByRole('heading', { level: 1, name: plot['Pocket Garden Name'] })).toBeTruthy();
  expect(screen.getByText(plot.displayId)).toBeTruthy();
  expect(screen.getByText(`Scan or search ${plot.displayId}`)).toBeTruthy();
  expect(screen.queryByText(plot.id)).toBeNull();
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

it('encodes the canonical UUID URL on a sign opened via a Display ID', async () => {
  const data = { ...plot, displayId: 'PG-10000', 'Pocket Garden Name': 'Renamed Garden', 'Street City Address (for Maps)': '101 Oak Street, San Francisco' };
  Api.plots.get.mockResolvedValue({ data });
  openGarden('/plots/pg-10000/sign?source=test');
  const qr = await screen.findByRole('img', { name: 'QR code for this garden' });
  const expected = render(<QRCodeSVG value={gardenUrl} level='M' marginSize={4} title='QR code for this garden' />, {
    container: document.createElement('div'),
  });
  expect(qr.innerHTML).toBe(expected.container.firstChild.innerHTML);
  expect(screen.getByRole('heading', { level: 1, name: 'Renamed Garden' })).toBeTruthy();
  expect(screen.getByText('PG-10000')).toBeTruthy();
  expect(screen.getByText('Scan or search PG-10000')).toBeTruthy();
  expect(screen.getByText('101 Oak Street, San Francisco')).toBeTruthy();
  expect(screen.queryByText(plot['Street Address'])).toBeNull();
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
  const original = '/api/assets/plot_photos/11111111-1111-4111-8111-111111111111/file/cover.jpg';
  Api.plots.get.mockResolvedValue({ data: { ...plot, Photos: [original, '/second.jpg'] } });
  Api.plots.photos.mockResolvedValue({ data: { visits: [photoVisit] } });
  const user = openGarden();
  const hero = await screen.findByRole('button', { name: 'View photos (3)' });
  expect(within(hero).getByRole('img').getAttribute('src')).toBe(`${original}?w=640`);
  expect(Api.plots.photos.mock.calls[0][0]).toBe(plot.id);
  expect(screen.queryByText('More reference photos')).toBeNull();
  await user.click(hero);
  const dialog = within(await screen.findByRole('dialog', { name: 'Garden photos' }));
  const image = () => dialog.getByRole('img').getAttribute('src');
  const close = dialog.getByRole('button', { name: 'Close photo gallery' });
  const next = dialog.getByRole('button', { name: 'Next photo' });
  expect(image()).toBe(original);
  expect(dialog.getByText('1 of 3')).toBeTruthy();
  expect(dialog.getByRole('button', { name: 'Previous photo' }).getAttribute('aria-disabled')).toBe('true');
  await user.click(next);
  expect(image()).toBe('/second.jpg');
  expect(dialog.getByText('Garden reference photo 2')).toBeTruthy();
  fireEvent.error(dialog.getByRole('img'));
  expect(dialog.getByText('Photo unavailable')).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Try again' }));
  expect(image()).toBe('/second.jpg?retry=1');
  await user.keyboard('{ArrowLeft}');
  expect(image()).toBe(original);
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
  expect(Api.plots.history).not.toHaveBeenCalled();
});

it('keeps the visit-only hero as a leaf and opens its only photo without navigation', async () => {
  Api.plots.photos.mockResolvedValue({ data: { visits: [photoVisit] } });
  const user = openGarden();
  const hero = await screen.findByRole('button', { name: 'View photo (1)' });
  expect(within(hero).getByRole('img', { name: 'No reference photo recorded yet' })).toBeTruthy();
  expect(document.querySelector('img[src="/visit.jpg"]')).toBeNull();
  await user.click(hero);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.queryByRole('button', { name: 'Next photo' })).toBeNull();
  expect(dialog.getByRole('img', { name: 'Visit photo 1' }).getAttribute('src')).toBe('/visit.jpg');
  await user.click(dialog.getByRole('button', { name: 'Close photo gallery' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('discards a staff gallery and refreshes its count on a role change', async () => {
  const member = { id: 'member', emailVerified: true, firstName: 'Member', isAdmin: false };
  setSession({ ...member, isAdmin: true });
  Api.plots.photos.mockResolvedValueOnce({ data: { visits: [photoVisit] } });
  const record = { kind: 'visit', ...photoVisit, activity: [], observations: [], plants: [], createdAt: '2026-09-02T12:00:00Z' };
  Api.plots.history.mockResolvedValueOnce({ data: [record] }).mockResolvedValue({ data: [{ ...record, photos: [] }] });
  const user = openGarden('/plots/PG-0001?tab=updates');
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

it('starts a server-confirmed anonymous garden read while session refresh is pending', async () => {
  setSession(null, { isPending: true });
  openGarden('/plots/recGarden', true);
  expect(await screen.findByText('Oak Street Garden')).toBeTruthy();
});

it('drops an archived garden on logout and offers a neutral return link', async () => {
  setSession({ id: 'member', firstName: 'Member', emailVerified: true });
  Api.plots.get.mockResolvedValueOnce({ data: { ...plot, stage: 'archived' } }).mockRejectedValue(new ApiError('Unavailable', { status: 404 }));
  openGarden('/plots/recGarden?tab=updates');
  expect(await screen.findByText(/Archived garden\./)).toBeTruthy();
  await act(() => setSession(null));
  const notice = await screen.findByText(/This garden link is unavailable/);
  expect(within(notice).getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login?from=%2Fplots%2FrecGarden%3Ftab%3Dupdates');
  expect(screen.queryByText('Oak Street Garden')).toBeNull();
});
