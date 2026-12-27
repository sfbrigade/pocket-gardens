import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import { setSession } from './mock-auth-client';
import App from 'src/App';
import Api from 'src/Api';
import { ApiError } from 'src/api-error';
import { clearAccountQueries } from 'src/auth-session';
import { StaticContext } from 'src/StaticContext';
import * as queryClient from 'src/query-client';
import { exploreQueryOptions, maintenanceHistoryKey, plotPlantQueryOptions, plotQueryOptions, plotsQueryOptions } from 'src/plots';

vi.mock('components/GardenMap', () => ({ default: () => null }));

const plotId = '11111111-1111-4111-8111-111111111111';
const displayId = 'PG-0001';
const poppyId = 'a1111111-1111-4111-8111-111111111111';
const lavenderId = 'a2222222-2222-4222-8222-222222222222';
const sageId = 'a3333333-3333-4333-8333-333333333333';

const adminUser = { id: 'admin-1', firstName: 'Sam', lastName: 'Staff', email: 'staff@example.test', isAdmin: true, emailVerified: true, banned: false };
const regularUser = { id: 'user-1', firstName: 'Pat', lastName: 'Member', email: 'member@example.test', isAdmin: false, emailVerified: true, banned: false };

const basePlot = {
  id: plotId,
  displayId,
  stage: 'active',
  'Pocket Garden Name': 'Oak Garden',
  'Street Address': '100 Oak St',
  plants: [
    { plantId: poppyId, plantName: 'California Poppy', commonName: 'Poppy', latinName: 'Eschscholzia californica', quantity: null, notes: null, state: 'current' },
    { plantId: lavenderId, plantName: 'Lavender', commonName: 'English Lavender', latinName: 'Lavandula angustifolia', quantity: null, notes: 'Dry edge', state: 'current' },
  ],
};

const basePlantDetail = {
  today: '2026-10-01',
  garden: { id: plotId, displayId, name: 'Oak Garden', address: '100 Oak St', stage: 'active', gardenCareNote: 'Water weekly' },
  planting: { plantId: lavenderId, state: 'current', quantity: null, notes: 'Dry edge' },
  plant: {
    id: lavenderId,
    plantName: 'Lavender',
    commonName: 'English Lavender',
    latinName: 'Lavandula angustifolia',
    characteristics: 'Fragrant',
    careInstructions: 'Full sun',
    photo: null,
  },
  lastRecordedPlantingDate: '2026-07-01',
  otherGardens: [],
};

let client;
let rendered;

function open (entry, user = adminUser) {
  rendered?.unmount();
  const session = user ? { user, session: { id: `sess-${user.id}`, userId: user.id } } : null;
  setSession(user);
  rendered = render(
    <StaticContext value={{ authContext: { session, resolved: true }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[entry]}><App /></MemoryRouter>
      </UnheadProvider>
    </StaticContext>
  );
  return userEvent.setup();
}

beforeEach(() => {
  client = queryClient.createQueryClient({ queries: { retryDelay: 0 } });
  vi.spyOn(queryClient, 'createQueryClient').mockReturnValue(client);
  vi.spyOn(Api.plots, 'get').mockResolvedValue({ data: basePlot });
  vi.spyOn(Api.plots, 'getPlant').mockResolvedValue({ data: basePlantDetail });
  vi.spyOn(Api.plots, 'photos').mockResolvedValue({ data: { visits: [] } });
  vi.spyOn(Api.plots, 'capabilities').mockResolvedValue({ data: {} });
  vi.spyOn(Api.plots, 'editAccess').mockResolvedValue({ data: { canEdit: false, canEditCareNote: false } });
  vi.spyOn(Api.plots, 'index').mockResolvedValue({ data: [], headers: {} });
  vi.spyOn(Api.maintenance, 'capabilities').mockResolvedValue({ data: { canCreate: true } });
  vi.spyOn(Api.plants, 'index').mockResolvedValue({
    data: [
      { id: poppyId, plantName: 'California Poppy', latinName: 'Eschscholzia californica' },
      { id: sageId, plantName: 'Sage', latinName: 'Salvia officinalis' },
    ],
    headers: {},
  });
});

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  onlineManager.setOnline(true);
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

it('hides staff inventory edit entry points for non-staff and archived gardens, and guards direct access', async () => {
  open(`/plots/${plotId}?tab=plants`, regularUser);
  await screen.findByText('California Poppy');
  expect(screen.queryByRole('link', { name: /Edit plants/i })).toBeNull();

  open(`/plots/${plotId}/plants/edit`, regularUser);
  await screen.findByText(/Only staff can edit a garden’s plant inventory/);
  expect(screen.queryByRole('button', { name: 'Save plant inventory' })).toBeNull();

  const archivedPlot = { ...basePlot, stage: 'archived' };
  Api.plots.get.mockResolvedValue({ data: archivedPlot });
  Api.plots.getPlant.mockResolvedValue({
    data: { ...basePlantDetail, garden: { ...basePlantDetail.garden, stage: 'archived' } },
  });
  open(`/plots/${plotId}?tab=plants`, adminUser);
  await screen.findByText('California Poppy');
  expect(screen.queryByRole('link', { name: /Edit plants/i })).toBeNull();

  open(`/plots/${plotId}/plants/${lavenderId}`, adminUser);
  await screen.findByRole('heading', { name: 'Lavender' });
  expect(screen.queryByRole('link', { name: /Edit planting/i })).toBeNull();

  open(`/plots/${plotId}/plants/edit`, adminUser);
  await screen.findByText('Archived gardens are read-only and cannot be edited.');
  expect(screen.queryByRole('button', { name: 'Save plant inventory' })).toBeNull();
});

it('edits multiple entries and adds a Plant Library entry from Display ID Plants tab with consistent caches', async () => {
  const savedPlot = {
    ...basePlot,
    plants: [
      { ...basePlot.plants[0], quantity: 1 },
      { ...basePlot.plants[1], quantity: 0 },
      { plantId: sageId, plantName: 'Sage', commonName: null, latinName: 'Salvia officinalis', quantity: null, notes: null, state: 'current' },
    ],
  };
  const updatePlants = vi.spyOn(Api.plots, 'updatePlants').mockImplementation(async () => {
    onlineManager.setOnline(false);
    return { data: savedPlot };
  });

  const related = plotPlantQueryOptions('PG-0002', lavenderId, adminUser.id).queryKey;
  client.setQueryData(related, { garden: { id: 'other-garden' }, otherGardens: [basePlot] });
  const bounds = { north: 10, south: 0, east: 10, west: 0 };
  client.setQueryData(plotQueryOptions(plotId, adminUser.id).queryKey, basePlot);
  client.setQueryData(plotQueryOptions(displayId, adminUser.id).queryKey, basePlot);
  client.setQueryData(exploreQueryOptions({ query: 'Sage', page: 1 }, null, adminUser.id).queryKey, { plots: [], hasNext: false });
  client.setQueryData(plotsQueryOptions(bounds, adminUser.id).queryKey, [basePlot]);
  client.setQueryData([...maintenanceHistoryKey(plotId), `${adminUser.id}:true`], { pages: [{ records: [] }], pageParams: [0] });
  client.setQueryData(['admin-plants', 'list', '', 1], { plants: [], hasMore: false });
  client.setQueryData(['admin-plants', 'detail', sageId], { id: sageId, gardens: [] });

  const user = open(`/plots/${displayId}?tab=plants`, adminUser);
  const editLink = await screen.findByRole('link', { name: /Edit plants/i });
  await user.click(editLink);

  await screen.findByRole('heading', { name: 'Correct plant inventory' });
  expect(screen.getByText(displayId)).toBeTruthy();
  expect(screen.getByRole('link', { name: /Add a garden update/i }).getAttribute('href')).toBe(`/plots/${plotId}/updates/new`);
  expect(screen.getAllByText('Quantity unknown').length).toBe(2);

  expect(screen.getByRole('button', { name: 'Decrease quantity for California Poppy' }).disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Increase quantity for California Poppy' }));
  expect(screen.getByText('Previously unknown → 1')).toBeTruthy();

  await user.type(screen.getByLabelText('Quantity for Lavender'), '0');
  const search = screen.getByLabelText('Find a plant');
  await user.type(search, 'Poppy');
  await user.click(await screen.findByText('California Poppy', { selector: '[role="option"] *' }));
  expect(await screen.findByText(/California Poppy is already in this garden’s inventory/)).toBeTruthy();

  await user.clear(search);
  await user.type(search, 'Sage');
  await user.click(await screen.findByText('Sage', { selector: '[role="option"] *' }));
  await screen.findByText('Adding to garden');

  await user.click(screen.getByRole('button', { name: 'Save plant inventory' }));

  await screen.findByText('Plant inventory saved.');
  expect(updatePlants).toHaveBeenCalledWith(plotId, {
    updates: [
      { plantId: poppyId, expectedValues: { quantity: null }, changes: { quantity: 1 } },
      { plantId: lavenderId, expectedValues: { quantity: null }, changes: { quantity: 0 } },
    ],
    expectedStage: 'active',
    additions: [{ plantId: sageId, quantity: null, state: 'current' }],
  });

  expect(screen.getByText('× 0')).toBeTruthy();
  expect(screen.getByText('Sage')).toBeTruthy();
  expect(client.getQueryData(plotQueryOptions(plotId, adminUser.id).queryKey).plants).toEqual(savedPlot.plants);
  expect(client.getQueryData(plotQueryOptions(displayId, adminUser.id).queryKey).plants).toHaveLength(3);
  expect(client.getQueryState(exploreQueryOptions({ query: 'Sage', page: 1 }, null, adminUser.id).queryKey).isInvalidated).toBe(true);
  expect(client.getQueryState(related).isInvalidated).toBe(true);
  expect(client.getQueryState(['admin-plants', 'list', '', 1]).isInvalidated).toBe(true);
  expect(client.getQueryState(['admin-plants', 'detail', sageId]).isInvalidated).toBe(true);
  expect(client.getQueryState(plotsQueryOptions(bounds, adminUser.id).queryKey).isInvalidated).toBe(false);
  expect(client.getQueryState([...maintenanceHistoryKey(plotId), `${adminUser.id}:true`]).isInvalidated).toBe(false);

  const returned = await screen.findByRole('link', { name: /Edit plants/i });
  await waitFor(() => expect(document.activeElement).toBe(returned));
});

it('edits from PlotPlantDetail and immediately shows corrected values even if connection drops right after save', async () => {
  const savedPlot = {
    ...basePlot,
    plants: [
      basePlot.plants[0],
      { ...basePlot.plants[1], quantity: 7, notes: 'Prune after bloom' },
    ],
  };
  const updatePlants = vi.spyOn(Api.plots, 'updatePlants').mockImplementation(async () => {
    onlineManager.setOnline(false);
    return { data: savedPlot };
  });

  const user = open(`/plots/${displayId}/plants/${lavenderId}`, adminUser);
  const editButton = await screen.findByRole('link', { name: /Edit planting/i });
  await user.click(editButton);

  const noteInput = await screen.findByLabelText('Care note for Lavender');
  expect(noteInput.value).toBe('Dry edge');
  await user.clear(noteInput);
  await user.type(noteInput, 'Prune after bloom');

  const qtyInput = screen.getByLabelText('Quantity for Lavender');
  await user.type(qtyInput, '7');

  await user.click(screen.getByRole('button', { name: 'Save plant inventory' }));

  await screen.findByText('Plant inventory saved.');
  expect(updatePlants).toHaveBeenCalledWith(plotId, {
    updates: [{ plantId: lavenderId, expectedValues: { quantity: null, notes: 'Dry edge' }, changes: { quantity: 7, notes: 'Prune after bloom' } }],
  });
  expect(screen.getByText('7')).toBeTruthy();
  expect(screen.getByText('Prune after bloom')).toBeTruthy();
  expect(client.getQueryData(plotPlantQueryOptions(displayId, lavenderId, adminUser.id).queryKey).planting.quantity).toBe(7);
});

it('requires explicit Current/Planned selection when adding plants to a paused garden', async () => {
  const pausedPlot = { ...basePlot, stage: 'paused', plants: [] };
  Api.plots.get.mockResolvedValue({ data: pausedPlot });
  const updatePlants = vi.spyOn(Api.plots, 'updatePlants').mockResolvedValue({
    data: { ...pausedPlot, plants: [{ plantId: sageId, plantName: 'Sage', quantity: null, notes: null, state: 'planned' }] },
  });

  const user = open(`/plots/${plotId}?tab=plants`);
  await user.click(await screen.findByRole('link', { name: 'Edit plants' }));
  const search = await screen.findByLabelText('Find a plant');
  await user.type(search, 'Sage');
  await user.click(await screen.findByText('Sage', { selector: '[role="option"] *' }));

  await user.click(screen.getByRole('button', { name: 'Save plant inventory' }));
  expect(await screen.findByText('Choose whether this plant is current or planned.')).toBeTruthy();
  expect(updatePlants).not.toHaveBeenCalled();

  await user.click(screen.getByRole('radio', { name: 'Planned' }));
  await user.click(screen.getByRole('button', { name: 'Save plant inventory' }));

  await waitFor(() => expect(updatePlants).toHaveBeenCalledWith(plotId, {
    expectedStage: 'paused',
    additions: [{ plantId: sageId, quantity: null, state: 'planned' }],
  }));
});

it('reloads fresh inventory after a 409 CONFLICT and skips cache writes after sign-out', async () => {
  let serverPlot = basePlot;
  Api.plots.get.mockImplementation(async () => ({ data: serverPlot }));
  vi.spyOn(Api.plots, 'updatePlants').mockRejectedValueOnce(new ApiError('Conflict', { status: 409, code: 'CONFLICT' }));

  const user = open(`/plots/${plotId}/plants/edit`, adminUser);
  await screen.findByText('California Poppy');

  await user.click(screen.getByRole('button', { name: 'Increase quantity for California Poppy' }));

  serverPlot = {
    ...basePlot,
    plants: [
      { ...basePlot.plants[0], quantity: 9 },
      basePlot.plants[1],
    ],
  };

  await user.click(screen.getByRole('button', { name: 'Save plant inventory' }));
  await screen.findByText('Inventory changed on the server');
  Api.plots.get.mockRejectedValueOnce(new ApiError('Offline'));
  await user.click(screen.getByRole('button', { name: 'Reload latest inventory' }));
  await screen.findByText(/Unable to reload/);
  expect(screen.getByLabelText('Quantity for California Poppy').value).toBe('1');
  await user.click(screen.getByRole('button', { name: 'Reload latest inventory' }));

  await waitFor(() => expect(screen.getByLabelText('Quantity for California Poppy').value).toBe('9'));
  expect(screen.getByRole('button', { name: 'Save plant inventory' }).disabled).toBe(true);

  await user.click(screen.getByRole('button', { name: 'Increase quantity for California Poppy' }));
  const deferred = Promise.withResolvers();
  vi.spyOn(Api.plots, 'updatePlants').mockImplementationOnce(() => deferred.promise);
  await user.click(screen.getByRole('button', { name: 'Save plant inventory' }));
  await waitFor(() => expect(client.isMutating()).toBe(1));
  await act(async () => { clearAccountQueries(client); });
  await act(async () => {
    deferred.resolve({ data: { ...serverPlot, plants: [{ ...basePlot.plants[0], quantity: 10 }, basePlot.plants[1]] } });
  });
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(client.getQueryData(plotQueryOptions(plotId, adminUser.id).queryKey)).toBeUndefined();
  expect(screen.getByRole('heading', { name: 'Correct plant inventory' })).toBeTruthy();
});

it('does not open a collection endpoint as a garden', async () => {
  open('/plots/capabilities/plants/edit');
  await screen.findByText('Garden not found.');
  expect(Api.plots.get).not.toHaveBeenCalled();
});

it('keeps unknown quantities blank on ArrowDown and rejects invalid pasted counts without changing them', async () => {
  const save = vi.spyOn(Api.plots, 'updatePlants');
  const user = open(`/plots/${plotId}/plants/edit`);
  const input = await screen.findByLabelText('Quantity for California Poppy');
  expect(Api.maintenance.capabilities).not.toHaveBeenCalled();
  await user.click(input);
  await user.keyboard('{ArrowDown}');
  expect(input.value).toBe('');
  await user.paste('2.5');
  await user.click(screen.getByRole('button', { name: 'Save plant inventory' }));
  expect(screen.getByText(/Enter a whole number between/)).toBeTruthy();
  expect(input.value).toBe('2.5');
  expect(save).not.toHaveBeenCalled();
});

it('confirms before discarding unsaved inventory changes when opening Add a garden update', async () => {
  Api.maintenance.capabilities.mockResolvedValue({
    data: { canCreate: true, today: '2026-12-26', observations: [], sensitiveObservations: [], activities: [] },
  });
  const user = open(`/plots/${plotId}/plants/edit`);
  const input = await screen.findByLabelText('Quantity for California Poppy');
  await user.type(input, '7');

  await user.click(screen.getByRole('link', { name: /Add a garden update/ }));
  await screen.findByText('Discard your plant inventory changes?');
  await user.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByLabelText('Quantity for California Poppy').value).toBe('7');

  await user.click(screen.getByRole('link', { name: /Add a garden update/ }));
  await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
  await screen.findByRole('heading', { name: 'Add an update' });
});
