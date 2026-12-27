import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';

import Api from 'src/Api';
import { ApiError } from 'src/api-error';
import { AuthContext } from 'src/AuthContext';
import AdminCareOffersList from 'src/Admin/CareOffers/AdminCareOffersList';
import { createQueryClient } from 'src/query-client';

afterEach(() => vi.restoreAllMocks());

const PLOT_ID = '11111111-1111-4111-8111-111111111111';
const OFFER_ID = '22222222-2222-4222-8222-222222222222';
const PERSON_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN = { id: 'admin-1', firstName: 'Alex', lastName: 'Admin', emailVerified: true, banned: false, isAdmin: true };

const sampleOffer = {
  id: OFFER_ID,
  status: 'pending',
  createdAt: '2026-12-26T01:00:00.000Z',
  reviewedAt: null,
  withdrawnAt: null,
  plot: { id: PLOT_ID, displayId: 'PG-0001', name: 'Corner Garden', stage: 'active' },
  member: { id: 'member-1', displayName: 'Maya Lin', email: 'maya@example.com', linkedPersonId: PERSON_ID },
  canConfirm: true,
  confirmationBlockReason: null,
};

const modalTheme = {
  components: {
    Modal: { defaultProps: { transitionProps: { duration: 0 } } },
  },
};

function renderQueue ({ initialEntry = '/admin/care-offers', refetchProfile = vi.fn(), queryClient = createQueryClient({ queries: { retry: false } }) } = {}) {
  const user = userEvent.setup();
  const rendered = render(
    <UnheadProvider head={createHead()}>
      <QueryClientProvider client={queryClient}>
        <MantineProvider theme={modalTheme}>
          <AuthContext value={{ user: ADMIN, isPending: false, refetchProfile }}>
            <MemoryRouter initialEntries={[initialEntry]}>
              <Routes>
                <Route path='/admin/care-offers' element={<AdminCareOffersList />} />
              </Routes>
            </MemoryRouter>
          </AuthContext>
        </MantineProvider>
      </QueryClientProvider>
    </UnheadProvider>
  );
  return { ...rendered, user, refetchProfile, queryClient };
}

describe('AdminCareOffersList', () => {
  it('renders pending offers with Display ID, member links, and handles decline + empty state', async () => {
    vi.spyOn(Api.adminCareOffers, 'index')
      .mockResolvedValueOnce({ data: [sampleOffer], headers: {} })
      .mockResolvedValue({ data: [], headers: {} });
    const reviewSpy = vi.spyOn(Api.adminCareOffers, 'review').mockResolvedValue({
      data: { ...sampleOffer, status: 'declined', reviewedAt: '2026-12-25T19:00:00.000Z', canConfirm: false },
    });

    const { user, queryClient } = renderQueue();

    expect(await screen.findByText('PG-0001')).toBeTruthy();
    expect(screen.getByText('Dec 25, 2026')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Corner Garden' }).getAttribute('href')).toBe(`/plots/${PLOT_ID}`);
    expect(screen.getByRole('link', { name: 'Maya Lin' }).getAttribute('href')).toBe(`/admin/people/${PERSON_ID}`);

    await user.click(screen.getByRole('button', { name: 'Decline' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Decline offer' }));

    expect(reviewSpy).toHaveBeenCalledWith(OFFER_ID, 'decline', expect.any(AbortSignal));
    expect(await screen.findByText('Care offer from Maya Lin was declined.')).toBeTruthy();
    expect(await screen.findByText('You’re all caught up.')).toBeTruthy();

    Api.adminCareOffers.index.mockRejectedValueOnce(new ApiError('Forbidden', { status: 403 }));
    await act(() => queryClient.refetchQueries());
    await screen.findByText('You no longer have access to review care offers.');
    expect(screen.queryByText(/Maya Lin/)).toBeNull();
  });

  it('verifies a lost confirmation response via single-offer GET and recovers cleanly', async () => {
    vi.spyOn(Api.adminCareOffers, 'index')
      .mockResolvedValueOnce({ data: [sampleOffer], headers: {} })
      .mockResolvedValue({ data: [], headers: {} });
    vi.spyOn(Api.adminCareOffers, 'review').mockRejectedValueOnce(new ApiError('Unable to connect.', { code: 'NETWORK_ERROR' }));
    const getSpy = vi.spyOn(Api.adminCareOffers, 'get')
      .mockRejectedValueOnce(new ApiError('Unable to connect.', { code: 'NETWORK_ERROR' }))
      .mockResolvedValueOnce({
        data: { ...sampleOffer, status: 'confirmed', reviewedAt: '2026-12-25T19:00:00.000Z', canConfirm: false },
      });

    const { user, queryClient } = renderQueue();
    await user.click(await screen.findByRole('button', { name: 'Confirm carer' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm carer' }));

    await screen.findByRole('button', { name: 'Check status' });
    await act(() => queryClient.refetchQueries());
    await waitFor(() => expect(screen.queryByText('Maya Lin')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Check status' }));

    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Maya Lin confirmed as a carer.')).toBeTruthy();
  });

  it.each([409, 422])('reconciles a %i response against the current queue', async status => {
    const blocked = { ...sampleOffer, canConfirm: false, confirmationBlockReason: 'This account is no longer active.' };
    const index = vi.spyOn(Api.adminCareOffers, 'index')
      .mockResolvedValueOnce({ data: [sampleOffer], headers: {} })
      .mockResolvedValueOnce({ data: status === 409 ? [] : [blocked], headers: {} });
    vi.spyOn(Api.adminCareOffers, 'review').mockRejectedValueOnce(new ApiError('Decision unavailable', { status }));
    const { user } = renderQueue();
    await user.click(await screen.findByRole('button', { name: 'Confirm carer' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm carer' }));

    await screen.findByText('Decision unavailable');
    if (status === 409) {
      await screen.findByText('You’re all caught up.');
      expect(screen.queryByText('Maya Lin')).toBeNull();
    } else {
      await screen.findByText(blocked.confirmationBlockReason);
      expect(screen.getByRole('button', { name: 'Confirm carer' }).disabled).toBe(true);
      expect(screen.getByRole('button', { name: 'Decline' }).disabled).toBe(false);
    }
    expect(index).toHaveBeenCalledTimes(2);
  });

  it('withdraws applicant data if a review is forbidden after leaving and reopening the queue', async () => {
    vi.spyOn(Api.adminCareOffers, 'index').mockResolvedValue({ data: [sampleOffer], headers: {} });
    const response = Promise.withResolvers();
    vi.spyOn(Api.adminCareOffers, 'review').mockReturnValue(response.promise);
    const first = renderQueue();
    await first.user.click(await screen.findByRole('button', { name: 'Decline' }));
    await first.user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Decline offer' }));
    first.unmount();
    const second = renderQueue({ queryClient: first.queryClient });
    await screen.findByText('maya@example.com');
    response.reject(new ApiError('Forbidden', { status: 403 }));
    await screen.findByText('You no longer have access to review care offers.');
    expect(screen.queryByText('maya@example.com')).toBeNull();
    expect(second.refetchProfile).toHaveBeenCalled();
  });

  it('supports pagination and empty page > 1 recovery', async () => {
    const index = vi.spyOn(Api.adminCareOffers, 'index').mockResolvedValueOnce({ data: [], headers: {} });
    renderQueue({ initialEntry: '/admin/care-offers?page=2' });
    expect(await screen.findByText('No pending care offers on this page.')).toBeTruthy();
    expect(index).toHaveBeenCalledWith(expect.objectContaining({ offset: 25, pageSize: 25 }), expect.any(AbortSignal));
    expect(screen.getByRole('link', { name: 'Go to page 1' }).getAttribute('href')).toBe('/admin/care-offers?page=1');
  });

  it('does not report an empty inbox before an offline read completes', async () => {
    onlineManager.setOnline(false);
    try {
      const view = renderQueue();
      expect(await screen.findByText('Waiting for a connection…')).toBeTruthy();
      expect(screen.queryByText('You’re all caught up.')).toBeNull();
      view.unmount();
    } finally {
      onlineManager.setOnline(true);
    }
  });
});
