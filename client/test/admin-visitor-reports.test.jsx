import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import { setSession } from './mock-auth-client';
import App from 'src/App';
import Api from 'src/Api';
import { ApiError } from 'src/api-error';
import { StaticContext } from 'src/StaticContext';
import { adminVisitorReportsOptions } from 'src/Admin/VisitorReports/visitor-report-queries';
import * as queryClient from 'src/query-client';

const adminProfile = {
  id: 'admin-1',
  firstName: 'Dana',
  lastName: 'Staff',
  email: 'dana@example.com',
  isAdmin: true,
  emailVerified: true,
};

const pendingReport = {
  id: '99999999-9999-4999-8999-999999999991',
  status: 'pending',
  observedDate: '2026-12-25',
  observations: ['Vandalism'],
  isSensitive: true,
  notes: 'Sign knocked over',
  reporterContact: 'neighbor@example.com',
  plotId: '11111111-1111-4111-8111-111111111111',
  plotUncertain: true,
  plotDisplayId: 'PG-0042',
  plotName: 'Valencia Street Garden',
  plotStreetAddress: '400 Valencia St',
  plotStage: 'active',
  plantId: null,
  plantName: null,
  createdAt: '2026-12-25T18:00:00.000Z',
  handledAt: null,
  handledBy: null,
};

const nullableHandledReport = {
  id: '99999999-9999-4999-8999-999999999992',
  status: 'dismissed',
  observedDate: '2026-12-20',
  observations: ['Plants look dry'],
  isSensitive: false,
  notes: null,
  reporterContact: null,
  plotId: '22222222-2222-4222-8222-222222222222',
  plotUncertain: false,
  plotDisplayId: 'PG-0007',
  plotName: null,
  plotStreetAddress: null,
  plotStage: 'archived',
  plantId: 'a1111111-1111-4111-8111-111111111111',
  plantName: 'Lavender',
  createdAt: '2026-12-20T18:00:00.000Z',
  handledAt: '2026-12-21T19:00:00.000Z',
  handledBy: { id: 'admin-1', displayName: 'Dana Staff' },
};

let client;

function open (entry = '/admin/visitor-reports') {
  render(
    <StaticContext value={{ authContext: { session: null }, env: {} }}>
      <UnheadProvider head={createHead()}>
        <MemoryRouter initialEntries={[entry]}><App /></MemoryRouter>
      </UnheadProvider>
    </StaticContext>
  );
  return userEvent.setup();
}

beforeEach(() => {
  client = queryClient.createQueryClient({ queries: { retry: false } });
  vi.spyOn(queryClient, 'createQueryClient').mockReturnValue(client);
  setSession(adminProfile);
  vi.spyOn(Api.adminVisitorReports, 'index').mockImplementation(async ({ status }) => ({
    data: status === 'handled' ? [nullableHandledReport] : status === 'followup' ? [] : [pendingReport],
    headers: {},
  }));
  vi.spyOn(Api.adminVisitorReports, 'updateStatus');
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('displays pending visitor reports with contact and uncertain garden context, supports follow-up, and resolves reports', async () => {
  const followup = { ...pendingReport, status: 'followup', handledAt: nullableHandledReport.handledAt, handledBy: nullableHandledReport.handledBy };
  const done = { ...pendingReport, status: 'done', handledAt: nullableHandledReport.handledAt, handledBy: nullableHandledReport.handledBy };
  Api.adminVisitorReports.updateStatus.mockImplementation(async (_id, status) => {
    if (status === 'followup') {
      Api.adminVisitorReports.index.mockImplementation(async ({ status: tab }) => ({
        data: tab === 'followup' ? [followup] : tab === 'handled' ? [nullableHandledReport] : [],
        headers: {},
      }));
      return { data: followup };
    }
    Api.adminVisitorReports.index.mockImplementation(async ({ status: tab }) => ({
      data: tab === 'handled' ? [done, nullableHandledReport] : [],
      headers: {},
    }));
    return { data: done };
  });

  const user = open();
  expect(await screen.findByRole('heading', { name: 'Visitor reports' })).toBeTruthy();
  expect(await screen.findByText('Valencia Street Garden')).toBeTruthy();
  expect(screen.getByText('PG-0042')).toBeTruthy();
  expect(screen.getByText('Unsure which garden')).toBeTruthy();
  expect(screen.getByText('Sensitive')).toBeTruthy();
  expect(screen.getByText('Sign knocked over')).toBeTruthy();
  expect(screen.getByText(/neighbor@example.com/)).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Needs follow-up' }));
  expect(Api.adminVisitorReports.updateStatus).toHaveBeenCalledWith(pendingReport.id, 'followup', expect.any(AbortSignal));
  expect(await screen.findByText('No visitor reports waiting for review.')).toBeTruthy();
  await waitFor(() => expect(client.getMutationCache().getAll()).toHaveLength(0));

  await user.click(screen.getByText('Follow-up'));
  expect(await screen.findByText('Needs follow-up')).toBeTruthy();
  expect(screen.getByText(/Flagged for follow-up by Dana Staff/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Needs follow-up' })).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Mark as done' }));
  expect(Api.adminVisitorReports.updateStatus).toHaveBeenCalledWith(pendingReport.id, 'done', expect.any(AbortSignal));
  expect(await screen.findByText('No visitor reports marked for follow-up.')).toBeTruthy();

  await user.click(screen.getByText('Handled'));
  expect(await screen.findByText('Pocket garden')).toBeTruthy();
  expect(screen.getByText('PG-0007')).toBeTruthy();
  expect(screen.getByText('Archived')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Lavender' }).getAttribute('href')).toBe(`/plots/${nullableHandledReport.plotId}/plants/${nullableHandledReport.plantId}`);
  expect(screen.getByText('Done')).toBeTruthy();
  expect(screen.getByText('Dismissed')).toBeTruthy();
  expect(screen.getByText(/Marked done by Dana Staff/)).toBeTruthy();
  expect(screen.getByText(/Dismissed by Dana Staff/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Mark as done' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
});

it('refreshes a tab opened while a report is being dismissed', async () => {
  const update = Promise.withResolvers();
  const stalePage = Promise.withResolvers();
  Api.adminVisitorReports.updateStatus.mockReturnValueOnce(update.promise);
  const user = open();
  await user.click(await screen.findByRole('button', { name: 'Dismiss' }));
  expect(Api.adminVisitorReports.updateStatus).toHaveBeenCalledWith(pendingReport.id, 'dismissed', expect.any(AbortSignal));

  const dismissed = { ...pendingReport, status: 'dismissed', handledAt: nullableHandledReport.handledAt, handledBy: nullableHandledReport.handledBy };
  Api.adminVisitorReports.index.mockReturnValueOnce(stalePage.promise).mockResolvedValue({ data: [dismissed], headers: {} });
  await user.click(screen.getByText('Handled'));
  expect(Api.adminVisitorReports.index.mock.lastCall[0].status).toBe('handled');
  await act(() => update.resolve({ data: dismissed }));
  await act(() => stalePage.resolve({ data: [], headers: {} }));
  expect(await screen.findByText('Sign knocked over')).toBeTruthy();
  expect(screen.getByText('Dismissed')).toBeTruthy();
});

it('can return from the second pending page to the first', async () => {
  Api.adminVisitorReports.index.mockResolvedValueOnce({ data: [], headers: {} });
  const user = open('/admin/visitor-reports?page=2');
  await screen.findByText('No visitor reports on this page.');
  await user.click(screen.getByRole('link', { name: 'Previous' }));
  expect(await screen.findByText('Sign knocked over')).toBeTruthy();
  expect(Api.adminVisitorReports.index.mock.calls.map(([params]) => params.offset)).toEqual([25, 0]);
});

it('clears the active report page when a refetch denies access', async () => {
  open();
  await screen.findByText('Sign knocked over');
  const { queryKey } = adminVisitorReportsOptions();
  expect(client.getQueryData(queryKey).reports).toEqual([pendingReport]);

  Api.adminVisitorReports.index.mockRejectedValue(new ApiError('Forbidden', { status: 403 }));
  await act(() => client.invalidateQueries({ queryKey }));
  expect(await screen.findByText('You do not have access to view visitor reports.')).toBeTruthy();
  expect(screen.queryByText('Sign knocked over')).toBeNull();
  expect(client.getQueryData(queryKey)?.reports).toBeUndefined();
});

it('hides cached reports when updating status fails with 403 after role revocation', async () => {
  const user = open();
  expect(await screen.findByText('Sign knocked over')).toBeTruthy();

  const forbidden = new ApiError('Forbidden', { status: 403 });
  Api.adminVisitorReports.updateStatus.mockRejectedValue(forbidden);
  Api.adminVisitorReports.index.mockRejectedValue(forbidden);

  await user.click(screen.getByRole('button', { name: 'Mark as done' }));
  expect(await screen.findByText('You do not have access to view visitor reports.')).toBeTruthy();
  expect(screen.queryByText('Sign knocked over')).toBeNull();
});
