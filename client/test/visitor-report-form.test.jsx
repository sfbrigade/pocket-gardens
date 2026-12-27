import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { onlineManager } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import { setSession } from './mock-auth-client';
import App from 'src/App';
import Api from 'src/Api';
import { ApiError } from 'src/api-error';
import { plotQueryOptions } from 'src/plots';
import { StaticContext } from 'src/StaticContext';
import { newVisitorReportDraft, visitorReportDraftKey } from 'src/VisitorReports/visitor-report-draft';
import * as queryClient from 'src/query-client';

vi.mock('components/GardenMap', () => ({ default: () => null }));

const plotId = '11111111-1111-4111-8111-111111111111';
const plantAId = 'a1111111-1111-4111-8111-111111111111';
const plantBId = 'a2222222-2222-4222-8222-222222222222';

const basePlot = {
  id: plotId,
  displayId: 'PG-0042',
  stage: 'active',
  'Pocket Garden Name': 'Valencia Street Garden',
  'Street Address': '400 Valencia St',
  plants: [
    { plantId: plantAId, plantName: 'Lavender', state: 'current', quantity: 2, notes: null },
    { plantId: plantBId, plantName: 'Rosemary', state: 'current', quantity: 1, notes: null },
  ],
};

const anonCapabilities = {
  canCreate: false,
  canManage: false,
  canManageSensitive: false,
  allowAnonymous: false,
  activities: ['Watered'],
  observations: ['Nothing stood out', 'Plants look dry', 'Gaps, or plants missing', 'Vandalism'],
  sensitiveObservations: ['Vandalism'],
  today: '2026-12-26',
};

function open (entry) {
  const rendered = render(
    <StaticContext value={{ authContext: { session: null }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[entry]}><App /></MemoryRouter>
      </UnheadProvider>
    </StaticContext>
  );
  return { user: userEvent.setup(), unmount: rendered.unmount };
}

beforeEach(() => {
  const client = queryClient.createQueryClient({ queries: { retry: false } });
  vi.spyOn(queryClient, 'createQueryClient').mockReturnValue(client);
  setSession(null);
  vi.spyOn(Api.plots, 'get').mockResolvedValue({ data: basePlot });
  vi.spyOn(Api.plots, 'photos').mockResolvedValue({ data: { visits: [] } });
  vi.spyOn(Api.plots, 'capabilities').mockResolvedValue({ data: { canCreatePlot: false } });
  vi.spyOn(Api.plots, 'index').mockResolvedValue({ data: [], headers: {} });
  vi.spyOn(Api.plots, 'getPlant').mockResolvedValue({
    data: {
      garden: { id: plotId, displayId: 'PG-0042', name: 'Valencia Street Garden', address: '400 Valencia St', stage: 'active', gardenCareNote: null },
      planting: { plantId: plantAId, quantity: 2, state: 'current', notes: null },
      plant: { id: plantAId, plantName: 'Lavender', commonName: null, latinName: null, characteristics: null, careInstructions: null, photo: null },
      today: '2026-12-26',
      lastRecordedPlantingDate: null,
      otherGardens: [],
    },
  });
  vi.spyOn(Api.maintenance, 'capabilities').mockResolvedValue({ data: anonCapabilities });
  vi.spyOn(Api.visitorReports, 'create').mockResolvedValue({ data: { received: true }, status: 201 });
});

afterEach(() => {
  onlineManager.setOnline(true);
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

it('submits an anonymous observation with Today/Yesterday/Earlier choices and renders local confirmation', async () => {
  const { user } = open(`/plots/${plotId}/report`);

  expect(await screen.findByRole('heading', { name: 'Report an observation' })).toBeTruthy();
  expect(screen.getByText('PG-0042')).toBeTruthy();
  expect(screen.getByText(/Only Pocket Gardens staff can see your report/)).toBeTruthy();
  expect(screen.queryByLabelText(/Date observed/)).toBeNull();

  await user.click(screen.getByText('Earlier'));
  expect(screen.getByLabelText(/Date observed/).value).toBe('');
  await user.click(screen.getByText('Yesterday'));
  expect(screen.queryByLabelText(/Date observed/)).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Send report' }));
  expect(await screen.findByText(/Select at least one observation or add a note/)).toBeTruthy();
  expect(Api.visitorReports.create).not.toHaveBeenCalled();

  await user.click(screen.getByText('Plants look dry'));
  await user.type(screen.getByLabelText(/Anything to add/), 'Wilting near the sign');
  await user.type(screen.getByLabelText(/Email or phone/), 'neighbor@example.com');
  await user.click(screen.getByRole('button', { name: 'Send report' }));

  expect(await screen.findByRole('heading', { name: 'Observation sent' })).toBeTruthy();
  expect(screen.getByText('Wilting near the sign')).toBeTruthy();
  expect(screen.getByText(/neighbor@example.com/)).toBeTruthy();
  expect(Api.visitorReports.create).toHaveBeenCalledTimes(1);
  const [payload, , credentials] = Api.visitorReports.create.mock.calls[0];
  expect(payload).toMatchObject({
    plotId,
    plotUncertain: false,
    observedDate: '2026-12-25',
    observations: ['Plants look dry'],
    notes: 'Wilting near the sign',
    reporterContact: 'neighbor@example.com',
  });
  expect(credentials).toBe('omit');
});

it('supports the "I am not sure which one" garden toggle and omits plantId when uncertain', async () => {
  const { user } = open(`/plots/${plotId}/report?plantId=${plantAId}`);
  expect(await screen.findByText(/Reporting an observation about/)).toBeTruthy();

  await user.click(screen.getByLabelText('I am not sure which one'));
  expect(screen.queryByText(/Reporting an observation about/)).toBeNull();
  expect(screen.getByText(/Staff will check near 400 Valencia St/)).toBeTruthy();

  await user.click(screen.getByText('Plants look dry'));
  await user.click(screen.getByRole('button', { name: 'Send report' }));

  expect(await screen.findByRole('heading', { name: 'Observation sent' })).toBeTruthy();
  expect(screen.getByText(/Not sure which exact garden/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Back to garden' }).getAttribute('href')).toBe(`/plots/${plotId}`);
  const [payload] = Api.visitorReports.create.mock.calls[0];
  expect(payload.plotUncertain).toBe(true);
  expect('plantId' in payload).toBe(false);
});

it('preserves the original attempt across a network timeout followed by 429 and replays the same submissionId', async () => {
  Api.visitorReports.create
    .mockRejectedValueOnce(new ApiError('Unable to connect.', { code: 'NETWORK_ERROR' }))
    .mockRejectedValueOnce(new ApiError('Rate limited', { status: 429 }))
    .mockResolvedValueOnce({ data: { received: true }, status: 200 });

  const { user } = open(`/plots/${plotId}/report`);
  await screen.findByRole('heading', { name: 'Report an observation' });
  await user.click(screen.getByText('Plants look dry'));
  await user.click(screen.getByRole('button', { name: 'Send report' }));

  expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
  const first = Api.visitorReports.create.mock.calls[0][0];
  expect(first.submissionId).toBeTruthy();
  expect(screen.getByLabelText(/Anything to add/).disabled).toBe(true);

  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/Too many reports sent recently/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('heading', { name: 'Observation sent' })).toBeTruthy();
  expect(Api.visitorReports.create.mock.calls.map(([payload]) => payload)).toEqual([first, first, first]);
  expect(window.sessionStorage.getItem(visitorReportDraftKey('anonymous', plotId))).toBeNull();
});

it('isolates drafts between plants at the same garden and between anonymous and signed-in accounts', async () => {
  const first = open(`/plots/${plotId}/report?plantId=${plantAId}`);
  expect(await screen.findByText(/Reporting an observation about/)).toBeTruthy();
  expect(screen.getByText('Lavender')).toBeTruthy();
  await first.user.type(screen.getByLabelText(/Anything to add/), 'Lavender stem snapped');
  await waitFor(() => {
    expect(window.sessionStorage.getItem(visitorReportDraftKey('anonymous', plotId, plantAId))).toContain('Lavender stem snapped');
  });
  first.unmount();

  const second = open(`/plots/${plotId}/report?plantId=${plantBId}`);
  expect((await screen.findByLabelText(/Anything to add/)).value).toBe('');
  second.unmount();

  setSession({ id: 'member-1', firstName: 'Sam', lastName: 'Member', email: 'sam@example.com', isAdmin: false, emailVerified: true });
  Api.maintenance.capabilities.mockResolvedValue({ data: { ...anonCapabilities, canCreate: true } });
  open(`/plots/${plotId}/report?plantId=${plantAId}`);
  expect((await screen.findByLabelText(/Anything to add/)).value).toBe('');
  expect(screen.getByRole('link', { name: 'add an update instead' })).toBeTruthy();
});

it('derives Earlier and shows the date input when restoring an older draft on a later day', async () => {
  window.sessionStorage.setItem(visitorReportDraftKey('anonymous', plotId), JSON.stringify({
    ...newVisitorReportDraft('2026-12-24'), notes: 'Saved two days ago',
  }));

  open(`/plots/${plotId}/report`);
  const dateInput = await screen.findByLabelText(/Date observed/);
  expect(dateInput.value).toBe('2026-12-24');
  expect(screen.getByLabelText(/Anything to add/).value).toBe('Saved two days ago');
});

it('shows Report an observation entry points on Garden Detail and Plant Detail for anonymous visitors and UnavailableGarden for archived/missing plots', async () => {
  const first = open(`/plots/${plotId}`);
  const gardenBtn = await screen.findByRole('link', { name: 'Report an observation' });
  expect(gardenBtn.getAttribute('href')).toBe(`/plots/${plotId}/report`);
  first.unmount();

  const second = open(`/plots/${plotId}/plants/${plantAId}`);
  const plantBtn = await screen.findByRole('link', { name: 'Report an observation' });
  expect(plantBtn.getAttribute('href')).toBe(`/plots/${plotId}/report?plantId=${plantAId}`);
  second.unmount();

  Api.plots.get.mockRejectedValue(new ApiError('Not found', { status: 404 }));
  open(`/plots/${plotId}/report`);
  expect(await screen.findByText(/This garden link is unavailable/)).toBeTruthy();
  expect(screen.getByText(/Archived gardens require an account/)).toBeTruthy();
});

it('explains a paused first load and opens the form on reconnect', async () => {
  onlineManager.setOnline(false);
  open(`/plots/${plotId}/report`);
  expect(await screen.findByText(/Waiting for a connection/)).toBeTruthy();
  expect(Api.plots.get).not.toHaveBeenCalled();

  await act(() => onlineManager.setOnline(true));
  expect(await screen.findByRole('button', { name: 'Send report' })).toBeTruthy();
});

it('withdraws cached garden details for the current viewer when submission returns 404', async () => {
  const client = queryClient.createQueryClient();
  const byId = plotQueryOptions(plotId).queryKey;
  const staff = plotQueryOptions(plotId, 'staff').queryKey;
  client.setQueryData(byId, basePlot);
  client.setQueryData(staff, basePlot);
  Api.visitorReports.create.mockRejectedValueOnce(new ApiError('Not found', { status: 404 }));

  const { user } = open('/plots/PG-0042/report');
  await user.click(await screen.findByText('Plants look dry'));
  await user.click(screen.getByRole('button', { name: 'Send report' }));

  expect(await screen.findByText(/This garden link is unavailable/)).toBeTruthy();
  expect(screen.queryByText('Valencia Street Garden')).toBeNull();
  expect(client.getQueryData(byId)).toBeNull();
  expect(client.getQueryData(staff)).toEqual(basePlot);
});

it('keeps a cleared date editable on reload and clears server validation errors on edit', async () => {
  window.sessionStorage.setItem(visitorReportDraftKey('anonymous', plotId), JSON.stringify({
    ...newVisitorReportDraft(''), notes: 'Needs water',
  }));
  Api.visitorReports.create.mockRejectedValueOnce(new ApiError('Invalid character', { status: 422 }));
  const { user } = open(`/plots/${plotId}/report`);
  await screen.findByLabelText(/Anything to add/);
  expect(screen.getByLabelText(/Date observed/).value).toBe('');
  await user.click(screen.getByText('Today'));
  await user.click(screen.getByRole('button', { name: 'Send report' }));
  await screen.findByText('Invalid character');
  await user.type(screen.getByLabelText(/Anything to add/), '!');
  expect(screen.queryByText('Invalid character')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Send report' }));
  await screen.findByRole('heading', { name: 'Observation sent' });
  expect(Api.visitorReports.create.mock.lastCall[0].notes).toBe('Needs water!');
});

it('allows submission and an identical retry when the browser blocks draft storage', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage blocked'); });
  Api.visitorReports.create.mockRejectedValueOnce(new ApiError('Timeout', { code: 'NETWORK_ERROR' }));
  const { user } = open(`/plots/${plotId}/report?plantId=${plantAId}`);
  await user.click(await screen.findByText('Plants look dry'));
  await screen.findByText(/could not store your draft/);
  await user.click(screen.getByRole('button', { name: 'Send report' }));
  expect(Api.visitorReports.create).toHaveBeenCalledTimes(1);
  await user.click(await screen.findByRole('button', { name: 'Try again' }));
  await screen.findByRole('heading', { name: 'Observation sent' });
  const [first, retry] = Api.visitorReports.create.mock.calls;
  expect(first[0].plantId).toBe(plantAId);
  expect(retry[0]).toEqual(first[0]);
});

it('does not silently open a whole-garden draft for an unavailable plant', async () => {
  window.sessionStorage.setItem(visitorReportDraftKey('anonymous', plotId), JSON.stringify({
    ...newVisitorReportDraft(anonCapabilities.today), notes: 'Garden draft',
  }));
  const { user } = open(`/plots/${plotId}/report?plantId=missing`);
  await screen.findByRole('alert');
  expect(screen.queryByLabelText(/Anything to add/)).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Report about the whole garden instead' }));
  expect((await screen.findByLabelText(/Anything to add/)).value).toBe('Garden draft');
});
