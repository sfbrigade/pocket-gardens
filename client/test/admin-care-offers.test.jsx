import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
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
  createdAt: '2026-12-25T18:00:00.000Z',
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

    const { user } = renderQueue();

    expect(await screen.findByText('PG-0001')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Corner Garden' }).getAttribute('href')).toBe(`/plots/${PLOT_ID}`);
    expect(screen.getByRole('link', { name: 'Maya Lin' }).getAttribute('href')).toBe(`/admin/people/${PERSON_ID}`);

    await user.click(screen.getByRole('button', { name: 'Decline' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Decline offer' }));

    expect(reviewSpy).toHaveBeenCalledWith(OFFER_ID, 'decline', expect.any(AbortSignal));
    expect(await screen.findByText('Declined care offer from Maya Lin.')).toBeTruthy();
    expect(await screen.findByText('You’re all caught up.')).toBeTruthy();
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

    const { user } = renderQueue();
    await user.click(await screen.findByRole('button', { name: 'Confirm carer' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm carer' }));

    const checkBtn = await screen.findByRole('button', { name: 'Check status' });
    await user.click(checkBtn);

    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Maya Lin was confirmed as a carer.')).toBeTruthy();
  });

  it('reconciles 409/422 errors and hides cached data on 403 admin demotion', async () => {
    const indexSpy = vi.spyOn(Api.adminCareOffers, 'index')
      .mockResolvedValueOnce({ data: [sampleOffer], headers: {} })
      .mockRejectedValueOnce(new ApiError('Forbidden', { status: 403 }));
    vi.spyOn(Api.adminCareOffers, 'review').mockRejectedValueOnce(
      new ApiError('Archived gardens cannot accept new carer assignments. Decline this offer instead.', { status: 422 })
    );
    const refetchProfile = vi.fn();

    const { user } = renderQueue({ refetchProfile });
    await user.click(await screen.findByRole('button', { name: 'Confirm carer' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm carer' }));

    expect(await screen.findByText('You no longer have access to review care offers.')).toBeTruthy();
    expect(screen.queryByText('Maya Lin')).toBeNull();
    expect(refetchProfile).toHaveBeenCalled();
    expect(indexSpy).toHaveBeenCalledTimes(2);
  });

  it('supports pagination and empty page > 1 recovery', async () => {
    vi.spyOn(Api.adminCareOffers, 'index').mockResolvedValueOnce({ data: [], headers: {} });
    renderQueue({ initialEntry: '/admin/care-offers?page=2' });
    expect(await screen.findByText('No pending care offers on this page.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to page 1' })).toBeTruthy();
  });
});
