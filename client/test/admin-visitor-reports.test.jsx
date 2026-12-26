import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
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
  plotId: '11111111-1111-4111-8111-111111111111',
  plotDisplayId: 'PG-0042',
  plotName: 'Valencia Street Garden',
  plotStreetAddress: '400 Valencia St',
  plotStage: 'active',
  plantId: 'a1111111-1111-4111-8111-111111111111',
  plantName: 'Lavender',
  createdAt: '2026-12-25T18:00:00.000Z',
  handledAt: null,
  handledBy: null,
};

const nullableHandledReport = {
  id: '99999999-9999-4999-8999-999999999992',
  status: 'handled',
  observedDate: '2026-12-20',
  observations: ['Plants look dry'],
  isSensitive: false,
  notes: null,
  plotId: '22222222-2222-4222-8222-222222222222',
  plotDisplayId: 'PG-0007',
  plotName: null,
  plotStreetAddress: null,
  plotStage: 'archived',
  plantId: null,
  plantName: null,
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
    data: status === 'handled' ? [nullableHandledReport] : [pendingReport],
    headers: {},
  }));
  vi.spyOn(Api.adminVisitorReports, 'markHandled');
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('displays pending visitor reports with Sensitive badge and marks them handled', async () => {
  const handled = { ...pendingReport, status: 'handled', handledAt: nullableHandledReport.handledAt, handledBy: nullableHandledReport.handledBy };
  Api.adminVisitorReports.markHandled.mockImplementation(async () => {
    Api.adminVisitorReports.index.mockImplementation(async ({ status }) => ({
      data: status === 'handled' ? [handled, nullableHandledReport] : [],
      headers: {},
    }));
    return { data: handled };
  });

  const user = open();
  expect(await screen.findByRole('heading', { name: 'Visitor reports' })).toBeTruthy();
  expect(await screen.findByText('Valencia Street Garden')).toBeTruthy();
  expect(screen.getByText('PG-0042')).toBeTruthy();
  expect(screen.getByText('Sensitive')).toBeTruthy();
  expect(screen.getByText('Sign knocked over')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Lavender' }).getAttribute('href')).toBe(`/plots/${pendingReport.plotId}/plants/${pendingReport.plantId}`);

  await user.click(screen.getByRole('button', { name: 'Mark as handled' }));
  expect(Api.adminVisitorReports.markHandled).toHaveBeenCalledWith(pendingReport.id, expect.any(AbortSignal));
  expect(await screen.findByText('No visitor reports waiting for review.')).toBeTruthy();

  await user.click(screen.getByText('Handled'));
  expect(await screen.findByText('Pocket garden')).toBeTruthy();
  expect(screen.getByText('PG-0007')).toBeTruthy();
  expect(screen.getByText('Archived')).toBeTruthy();
  expect(screen.getAllByText(/Handled by Dana Staff/).length).toBe(2);
  expect(screen.queryByRole('button', { name: 'Mark as handled' })).toBeNull();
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

it('hides cached reports when Mark as handled fails with 403 after role revocation', async () => {
  const user = open();
  expect(await screen.findByText('Sign knocked over')).toBeTruthy();

  const forbidden = new ApiError('Forbidden', { status: 403 });
  Api.adminVisitorReports.markHandled.mockRejectedValue(forbidden);
  Api.adminVisitorReports.index.mockRejectedValue(forbidden);

  await user.click(screen.getByRole('button', { name: 'Mark as handled' }));
  expect(await screen.findByText('You do not have access to view visitor reports.')).toBeTruthy();
  expect(screen.queryByText('Sign knocked over')).toBeNull();
});
