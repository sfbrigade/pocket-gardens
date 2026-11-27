import { setSession } from './mock-auth-client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import App from '../src/App';
import Api from '../src/Api';
import StaticContextProvider from '../src/StaticContextProvider';

vi.mock('../src/Api', () => ({
  default: {
    plots: { get: vi.fn(), capabilities: vi.fn() },
    maintenance: { index: vi.fn(), capabilities: vi.fn() },
  },
}));
vi.mock('../src/Components/GardenMap', () => ({ default: () => <div>Explore map</div> }));

const plot = {
  id: 'recGarden',
  stage: 'active',
  'Pocket Garden Name': 'Oak Street Garden',
  'Street Address': '100 Oak Street',
  'Location Description': 'The tree well by the corner',
  gardenCareNote: 'Water on Mondays',
  permissionAdditionalNote: 'Permission confirmed with the neighborhood group',
};
const publicOrigin = 'https://gardens.example.test';
const gardenUrl = `${publicOrigin}/plots/${plot.id}`;

function openGarden (path = '/plots/recGarden', origin = publicOrigin) {
  render(
    <StaticContextProvider value={{ authContext: { user: null }, env: {}, publicOrigin: origin }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[path]}><App /></MemoryRouter>
      </UnheadProvider>
    </StaticContextProvider>
  );
  return userEvent.setup();
}

beforeEach(() => {
  Object.defineProperty(navigator, 'share', { value: undefined, writable: true, configurable: true });
  setSession(null);
  Api.plots.get.mockReset().mockResolvedValue({ data: plot });
  Api.plots.capabilities.mockResolvedValue({ data: { canCreatePlot: false } });
  Api.maintenance.index.mockResolvedValue({ data: [], headers: {} });
  Api.maintenance.capabilities.mockResolvedValue({ data: {} });
});

afterEach(() => { delete navigator.share; });

it('opens a signed-out garden deep link in the mobile details drawer', async () => {
  const matchMedia = window.matchMedia.getMockImplementation();
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
    ...matchMedia(query),
    matches: query === '(max-width: 48em)',
  }));
  openGarden();
  const garden = within(await screen.findByRole('dialog', { name: 'Garden details' }));

  expect(await garden.findByRole('heading', { name: plot['Pocket Garden Name'] })).toBeTruthy();
  expect(garden.getByText(plot['Street Address'])).toBeTruthy();
  expect(garden.getByText(plot['Location Description'])).toBeTruthy();
  expect(garden.getByText(plot.gardenCareNote)).toBeTruthy();
  expect(garden.getByText(plot.permissionAdditionalNote)).toBeTruthy();
  expect(garden.getByRole('link', { name: 'About Pocket Gardens' }).getAttribute('href')).toBe('https://refuserefusesf.org/pocket-gardens');
  expect(garden.getByRole('link', { name: 'Volunteer' }).getAttribute('href')).toBe('https://refuserefusesf.org/volunteer');
  expect(garden.queryByRole('link', { name: 'Edit garden details' })).toBeNull();
});

it('keeps an archived garden accessible from a direct link to its updates', async () => {
  Api.plots.get.mockResolvedValue({ data: { ...plot, stage: 'archived' } });
  openGarden('/plots/recGarden?tab=updates');

  expect(await screen.findByText('Archived')).toBeTruthy();
  expect(await screen.findByText('No updates recorded yet.')).toBeTruthy();
  await waitFor(() => expect(Api.maintenance.capabilities).toHaveBeenCalled());
  expect(screen.queryByRole('link', { name: 'Add an update' })).toBeNull();
});

it('offers a way back to the map when a garden link is unavailable', async () => {
  Api.plots.get.mockRejectedValue({ response: { status: 404 } });
  const user = openGarden('/plots/missing');

  expect((await screen.findByRole('alert')).textContent).toContain('This garden link is unavailable.');
  expect(Api.plots.get).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Back to map' }));
  expect(screen.getByText('Explore map')).toBeTruthy();
  expect(screen.queryByText('This garden link is unavailable.')).toBeNull();
});

it('allows a visitor to retry a temporary garden load failure', async () => {
  Api.plots.get.mockRejectedValueOnce(new Error('Network error'))
    .mockRejectedValueOnce({ response: { status: 503 } });
  const user = openGarden();

  const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 2500 });
  await user.click(retry);
  expect(await screen.findByRole('heading', { name: plot['Pocket Garden Name'] })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('shares the public garden URL when opened from a UUID alias with a tab and a fragment', async () => {
  const alias = '11111111-1111-4111-8111-111111111111';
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

it('keeps the link selectable when native sharing and clipboard access fail', async () => {
  navigator.share = vi.fn().mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
    .mockRejectedValueOnce(new DOMException('Unavailable', 'NotAllowedError'));
  const user = openGarden(undefined, null);
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Unavailable', 'NotAllowedError'));
  const share = await screen.findByRole('button', { name: 'Share' });
  await user.click(share);
  expect(screen.queryByRole('textbox', { name: 'Garden link' })).toBeNull();

  await user.click(share);
  await user.click(await screen.findByRole('button', { name: 'Copy link' }));
  expect((await screen.findByRole('status')).textContent).toBe('Select and copy the garden link.');
  const input = screen.getByRole('textbox', { name: 'Garden link' });
  expect(input.value).toBe(`${window.location.origin}/plots/${plot.id}`);
  input.focus();
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(input.value.length);
});
