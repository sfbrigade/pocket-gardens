import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import { setSession } from './mock-auth-client';
import App from 'src/App';
import Api from 'src/Api';
import { ApiError } from 'src/api-error';
import { StaticContext } from 'src/StaticContext';
import * as queryClient from 'src/query-client';
import { maintenanceCapabilitiesOptions, maintenanceViewerKey } from 'src/Maintenance/maintenance-queries';
import { plotPlantQueryOptions } from 'src/plots';
import { draftKey } from 'src/Maintenance/maintenance-draft';

vi.mock('components/GardenMap', () => ({ default: () => null }));

const id = '11111111-1111-4111-8111-111111111111';
const plantId = 'a2222222-2222-4222-8222-222222222222';
const plannedId = 'a3333333-3333-4333-8333-333333333333';
const garden = { id, name: 'Oak Garden', address: '100 Oak St', stage: 'active', gardenCareNote: 'Water on Mondays' };
const planting = { plantId, quantity: null, state: 'current', notes: 'Water at the base' };
const plant = {
  id: plantId,
  plantName: 'Lavender',
  commonName: 'English lavender',
  latinName: 'Lavandula angustifolia',
  characteristics: 'Fragrant foliage',
  careInstructions: 'Full sun',
  photo: { url: '/plant.jpg' },
};
const detail = { garden, planting, plant, today: '2026-10-01', lastRecordedPlantingDate: '2026-07-01', otherGardens: [] };
const plantsTab = `/plots/${id}?tab=plants`;
const path = `/plots/${id}/plants/${plantId}`;
const contributor = { id: 'user', emailVerified: true, firstName: 'Sam' };

function LocationState () {
  return <output data-testid='state'>{JSON.stringify(useLocation().state)}</output>;
}

function open (entry = path) {
  render(
    <StaticContext value={{ authContext: { session: null }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[entry]}><LocationState /><App /></MemoryRouter>
      </UnheadProvider>
    </StaticContext>
  );
  return userEvent.setup();
}

let client;
beforeEach(() => {
  client = queryClient.createQueryClient({ queries: { retryDelay: 0 } });
  vi.spyOn(queryClient, 'createQueryClient').mockReturnValue(client);
  setSession(null);
  vi.spyOn(Api.plots, 'getPlant').mockResolvedValue({ data: detail });
  vi.spyOn(Api.plots, 'photos').mockResolvedValue({ data: { visits: [] } });
  vi.spyOn(Api.plots, 'capabilities').mockResolvedValue({ data: {} });
  vi.spyOn(Api.plots, 'index').mockResolvedValue({ data: [], headers: {} });
  vi.spyOn(Api.plots, 'get').mockResolvedValue({
    data: {
      id,
      stage: 'active',
      'Pocket Garden Name': garden.name,
      plants: [
        { ...planting, plantName: plant.plantName },
        { plantId: plannedId, plantName: '  ', commonName: 'Sage', state: 'planned', quantity: 0 },
      ],
    },
  });
  vi.spyOn(Api.maintenance, 'capabilities').mockResolvedValue({ data: { canCreate: true } });
});

afterEach(() => {
  onlineManager.setOnline(true);
  window.sessionStorage.clear();
});

it('opens either planting by keyboard and restores Explore and row focus on return', async () => {
  const user = open({ pathname: '/plots/recAlias', search: '?tab=plants', state: { exploreReturn: { key: 'results', path: '/?view=list', backSteps: 1 } } });
  const row = await screen.findByRole('link', { name: /Lavender/ });
  expect(row.getAttribute('href')).toBe(path);
  expect(screen.getByRole('link', { name: /Sage/ }).getAttribute('href')).toBe(`/plots/${id}/plants/${plannedId}`);
  row.focus();
  await user.keyboard('{Enter}');
  await screen.findByRole('heading', { name: 'Lavender' });
  expect(Api.plots.getPlant).toHaveBeenCalledWith(id, plantId, expect.any(AbortSignal));
  await user.click(screen.getByRole('link', { name: 'Back to plants' }));
  const returned = await screen.findByRole('link', { name: /Lavender/ });
  await waitFor(() => expect(document.activeElement).toBe(returned));
  expect(screen.getByRole('link', { name: 'Back to results' }).getAttribute('href')).toBe('/?view=list');
  Api.plots.getPlant.mockResolvedValue({ data: { ...detail, plant: { id: plannedId, commonName: 'Sage' }, planting: { plantId: plannedId, state: 'planned', quantity: 0 } } });
  await user.click(screen.getByRole('link', { name: /Sage/ }));
  await screen.findByRole('heading', { name: 'Sage' });
  for (const text of ['Planned', '0', 'Jul 1, 2026 · 3 months ago', 'No care note recorded for this planting.', 'Plant reference information is not available yet.']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
});

it('separates garden care, planting history and the library on a public deep link', async () => {
  client.setQueryData(maintenanceCapabilitiesOptions(maintenanceViewerKey(null)).queryKey, { canCreate: true });
  const user = open(`/plots/recAlias/plants/${plantId}`);
  await screen.findByRole('heading', { name: 'Lavender' });
  expect(document.title).toContain('Lavender · Oak Garden');
  for (const text of ['Current', 'Not recorded', 'Last recorded planting', 'Water at the base', 'English lavender', 'Lavandula angustifolia', 'Fragrant foliage', 'General care reference', 'Full sun']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(screen.getByText(/3 months ago/).getAttribute('datetime')).toBe('2026-07-01');
  const disclosure = screen.getByText('Water on Mondays').closest('details');
  expect(disclosure.open).toBe(false);
  await user.click(screen.getByText('Garden-wide care notes'));
  expect(disclosure.open).toBe(true);
  fireEvent.error(screen.getByAltText('Lavender in the Plant Library'));
  expect(screen.getByText('Photo unavailable')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Back to plants' }).getAttribute('href')).toBe(plantsTab);
  expect(screen.getByRole('link', { name: 'View garden history' }).getAttribute('href')).toBe(`/plots/${id}?tab=updates`);
  expect(screen.queryByText(/Also recorded|Edit in Plant Library|Add an update/)).toBeNull();
});

it('expands other garden links without carrying the original garden focus marker', async () => {
  const otherGardens = Array.from({ length: 9 }, (_, i) => ({ id: 'other-' + i, name: 'Rose Garden' }));
  Api.plots.get.mockResolvedValue({ data: { id: 'other-8', 'Pocket Garden Name': 'Rose Garden', plants: [] } });
  Api.plots.getPlant.mockResolvedValue({ data: { ...detail, otherGardens } });
  const user = open({ pathname: path, state: { gardenReturnKey: 'old', exploreReturn: { key: 'results', path: '/?view=list', backSteps: 2 } } });
  await screen.findByText('Also recorded at 9 other gardens');
  expect(screen.queryByText('other-8')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Show all 9 gardens' }));
  const link = screen.getByRole('link', { name: /Rose Garden other-8/ });
  const collapse = screen.getByRole('button', { name: 'Show fewer' });
  expect(document.activeElement).toBe(link);
  expect(collapse.closest('ul')).toBeNull();
  await user.tab();
  expect(document.activeElement).toBe(collapse);
  link.focus();
  expect(link.getAttribute('href')).toBe('/plots/other-8?tab=plants');
  await user.keyboard('{Enter}');
  await screen.findByText('No planned or current plants recorded.');
  expect(screen.getByText('Rose Garden')).toBeTruthy();
  expect(JSON.parse(screen.getByTestId('state').textContent)).toEqual({ exploreReturn: { key: 'results', path: '/?view=list', backSteps: 3 } });
});

it('keeps planting dates separate from status and supports a single related garden', async () => {
  Api.plots.getPlant.mockResolvedValue({
    data: {
      ...detail,
      plant: { id: plantId, latinName: 'Lavandula angustifolia' },
      lastRecordedPlantingDate: null,
      garden: { ...garden, gardenCareNote: null },
      otherGardens: [{ id: 'one', name: 'Rose Garden' }],
    },
  });
  open();
  await screen.findByText('Planting date not recorded');
  expect(screen.getByText('Current')).toBeTruthy();
  const reference = screen.getByRole('heading', { name: 'About this plant' }).closest('section');
  expect(within(reference).getByText('Lavandula angustifolia')).toBeTruthy();
  expect(screen.getByText('Also recorded at 1 other garden')).toBeTruthy();
  expect(screen.queryByText('Garden-wide care notes')).toBeNull();
});

it.each([
  ['active', true, false, 'Add an update'],
  ['paused', false, true, 'Resume update draft'],
  ['archived', false, false, null],
])('respects update and library permissions for %s gardens', async (stage, isAdmin, resume, label) => {
  const user = { ...contributor, isAdmin };
  setSession(user);
  client.setQueryData(maintenanceCapabilitiesOptions(maintenanceViewerKey(user)).queryKey, { canCreate: true });
  if (resume) window.sessionStorage.setItem(draftKey(contributor.id, id), JSON.stringify({ submissionId: 'draft' }));
  Api.plots.getPlant.mockResolvedValue({ data: { ...detail, garden: { ...garden, stage } } });
  open();
  await screen.findByText('At this garden');
  if (label) {
    expect((await screen.findByRole('link', { name: label })).getAttribute('href')).toBe(`/plots/${id}/updates/new`);
    expect(screen.getByRole('link', { name: 'Photo update' }).getAttribute('href')).toBe(`/plots/${id}/updates/new?quick=photo`);
  } else expect(screen.queryByText(/Add an update|Photo update/)).toBeNull();
  const edit = screen.queryByRole('link', { name: 'Edit in Plant Library' });
  if (isAdmin) expect(edit.getAttribute('href')).toBe(`/admin/plants/${plantId}/edit`);
  else expect(edit).toBeNull();
});

it.each(['/plots/recAlias/plants/nope', `/plots/new/plants/${plantId}`, `/plots/carers/plants/${plantId}`])('skips invalid detail requests at %s', async path => {
  open(path);
  await screen.findByText('This plant record is unavailable.');
  expect(Api.plots.getPlant).not.toHaveBeenCalled();
});

it('hides cached details after a definitive not-found response', async () => {
  const key = plotPlantQueryOptions(id, plantId).queryKey;
  client.setQueryData(key, detail);
  Api.plots.getPlant.mockRejectedValue(new ApiError('Gone', { status: 404 }));
  open();
  await screen.findByText('This plant record is unavailable.');
  expect(screen.queryByText('At this garden')).toBeNull();
  expect(Api.plots.getPlant).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(key)).toBeNull();
});

it('recalculates elapsed time offline after Pacific midnight and refreshes on reconnect', async ({ onTestFinished }) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-02T07:01:00Z') });
  onTestFinished(() => vi.useRealTimers());
  client.setQueryData(plotPlantQueryOptions(id, plantId).queryKey, { ...detail, lastRecordedPlantingDate: detail.today });
  onlineManager.setOnline(false);
  open();
  await screen.findByText(/Waiting for a connection/);
  expect(screen.getByText('Oct 1, 2026 · Yesterday')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  Api.plots.getPlant.mockResolvedValue({ data: { ...detail, planting: { ...planting, quantity: 42 } } });
  await act(() => onlineManager.setOnline(true));
  await screen.findByText('42');
});

it('keeps the last successful details available when refresh fails and lets the visitor retry', async () => {
  client.setQueryData(plotPlantQueryOptions(id, plantId).queryKey, detail);
  Api.plots.getPlant.mockRejectedValue(new ApiError('Unavailable', { status: 503 }));
  const user = open();
  await screen.findByText('Unable to refresh plant details.');
  expect(screen.getByText('Water at the base')).toBeTruthy();
  Api.plots.getPlant.mockResolvedValue({ data: { ...detail, planting: { ...planting, notes: 'Updated instructions' } } });
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('Updated instructions');
  expect(screen.queryByText('Unable to refresh plant details.')).toBeNull();
});
