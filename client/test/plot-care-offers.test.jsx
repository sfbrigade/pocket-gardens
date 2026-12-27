import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';

import Api from 'src/Api';
import { ApiError } from 'src/api-error';
import { AuthContext } from 'src/AuthContext';
import { clearAccountQueries } from 'src/auth-session';
import PlotDetails from 'src/Plots/PlotDetails';
import { plotQueryOptions } from 'src/plots';
import { createQueryClient } from 'src/query-client';

afterEach(() => vi.restoreAllMocks());

const PLOT_ID = '11111111-1111-4111-8111-111111111111';
const OFFER_ID = '22222222-2222-4222-8222-222222222222';
const MEMBER = { id: 'member-1', firstName: 'Maya', lastName: 'Lin', emailVerified: true, banned: false, isAdmin: false };
const OTHER_MEMBER = { id: 'member-2', firstName: 'Sam', lastName: 'Lee', emailVerified: true, banned: false, isAdmin: false };
const ADMIN = { id: 'admin-1', firstName: 'Alex', lastName: 'Admin', emailVerified: true, banned: false, isAdmin: true };

const basePlot = {
  id: PLOT_ID,
  displayId: 'PG-0001',
  stage: 'active',
  'Pocket Garden Name': 'Clement Tree Well',
  permissionStatus: 'confirmed',
  assignedVolunteers: [{ id: 'person-existing', displayName: 'Existing Carer' }],
  plants: [],
};

const modalTheme = {
  components: {
    Modal: { defaultProps: { transitionProps: { duration: 0 } } },
  },
};

function renderPlotDetails ({
  plot = basePlot,
  user = MEMBER,
  initialEntry = `/plots/${plot.id}`,
  refetchProfile = vi.fn(),
  queryClient = createQueryClient({ queries: { retry: false } }),
} = {}) {
  const userAgent = userEvent.setup();
  if (user?.isAdmin) {
    vi.spyOn(Api.plots, 'stage').mockResolvedValue({ data: { stage: plot.stage, allowedTransitions: [] } });
  }

  const ui = (u, p) => (
    <QueryClientProvider client={queryClient}>
      <MantineProvider theme={modalTheme}>
        <AuthContext value={{ user: u, isPending: false, refetchProfile }}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route
                path='/plots/:plotId'
                element={<PlotDetails plot={p} editAccess={{ staffAccountId: u?.isAdmin && p.stage !== 'archived' ? u.id : undefined, canEditCareNote: false }} formLink={{}} />}
              />
            </Routes>
          </MemoryRouter>
        </AuthContext>
      </MantineProvider>
    </QueryClientProvider>
  );

  const rendered = render(ui(user, plot));

  return {
    ...rendered,
    user: userAgent,
    queryClient,
    refetchProfile,
    setUser (nextUser) {
      clearAccountQueries(queryClient);
      rendered.rerender(ui(nextUser, plot));
    },
  };
}

describe('PlotDetails care offers (member and per-garden staff review)', () => {
  it('shows login prompt to signed-out visitors on eligible gardens and hides it on archived gardens', () => {
    const first = renderPlotDetails({ user: null });
    const loginLink = screen.getByRole('link', { name: 'Log in' });
    expect(loginLink.getAttribute('href')).toContain('/login?from=');
    expect(loginLink.getAttribute('href')).toContain(PLOT_ID);
    first.unmount();

    renderPlotDetails({ user: null, plot: { ...basePlot, stage: 'archived' } });
    expect(screen.queryByRole('link', { name: 'Log in' })).toBeNull();
  });

  it('lets a signed-in member send an offer, see pending status, and withdraw it', async () => {
    vi.spyOn(Api.plots, 'getCareOffer').mockResolvedValue({
      data: { plotId: PLOT_ID, isAssignedCarer: false, canOffer: true, offer: null },
    });
    const createSpy = vi.spyOn(Api.plots, 'createCareOffer').mockResolvedValue({
      data: {
        plotId: PLOT_ID,
        isAssignedCarer: false,
        canOffer: false,
        offer: { id: OFFER_ID, status: 'pending', createdAt: '2026-12-25T18:00:00.000Z', reviewedAt: null, withdrawnAt: null },
      },
    });
    const withdrawSpy = vi.spyOn(Api.plots, 'withdrawCareOffer').mockResolvedValue({
      data: {
        plotId: PLOT_ID,
        isAssignedCarer: false,
        canOffer: true,
        offer: { id: OFFER_ID, status: 'withdrawn', createdAt: '2026-12-25T18:00:00.000Z', reviewedAt: null, withdrawnAt: '2026-12-25T18:05:00.000Z' },
      },
    });

    const { user, queryClient } = renderPlotDetails();
    await user.click(await screen.findByRole('button', { name: 'Offer to help care' }));
    const stale = Promise.withResolvers();
    Api.plots.getCareOffer.mockReturnValueOnce(stale.promise);
    const background = queryClient.refetchQueries({ queryKey: ['plot-care-offer'] });
    expect(Api.plots.getCareOffer).toHaveBeenCalledTimes(2);
    const offerDialog = await screen.findByRole('dialog');
    expect(offerDialog.textContent).toContain('your name will appear in this garden’s list of carers');
    await user.click(within(offerDialog).getByRole('button', { name: 'Send offer' }));

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy.mock.calls[0][1].submissionId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(await screen.findByText('Your offer is awaiting staff review.')).toBeTruthy();

    await act(async () => {
      stale.resolve({ data: { plotId: PLOT_ID, isAssignedCarer: false, canOffer: true, offer: null } });
      await background;
    });
    expect(Api.plots.getCareOffer.mock.calls[1][1].aborted).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Withdraw offer' }));
    const withdrawDialog = await screen.findByRole('dialog');
    await user.click(within(withdrawDialog).getByRole('button', { name: 'Withdraw offer' }));

    expect(withdrawSpy).toHaveBeenCalledWith(PLOT_ID, OFFER_ID, expect.any(AbortSignal));
    expect(await screen.findByText('You withdrew your previous offer.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Offer again' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send offer' }));
    expect(createSpy.mock.calls[1][1].previousOfferId).toBe(OFFER_ID);
    expect(createSpy.mock.calls[1][1].submissionId).not.toBe(createSpy.mock.calls[0][1].submissionId);
  });

  it('shows declined, assigned, and assigned-with-pending states accurately', async () => {
    const getSpy = vi.spyOn(Api.plots, 'getCareOffer');
    getSpy.mockResolvedValueOnce({
      data: {
        plotId: PLOT_ID,
        isAssignedCarer: false,
        canOffer: true,
        offer: { id: OFFER_ID, status: 'declined', createdAt: '2026-12-25T18:00:00.000Z', reviewedAt: '2026-12-25T19:00:00.000Z', withdrawnAt: null },
      },
    });

    const first = renderPlotDetails();
    expect(await screen.findByText('Your previous offer was not confirmed.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Offer again' })).toBeTruthy();
    first.unmount();

    getSpy.mockResolvedValueOnce({
      data: {
        plotId: PLOT_ID,
        isAssignedCarer: true,
        canOffer: false,
        offer: { id: OFFER_ID, status: 'pending', createdAt: '2026-12-25T18:00:00.000Z', reviewedAt: null, withdrawnAt: null },
      },
    });

    const { user } = renderPlotDetails();
    expect(await screen.findByText('You are a carer for this garden.')).toBeTruthy();
    vi.spyOn(Api.plots, 'withdrawCareOffer').mockResolvedValue({
      data: { plotId: PLOT_ID, isAssignedCarer: true, canOffer: false, offer: { id: OFFER_ID, status: 'withdrawn' } },
    });
    await user.click(screen.getByRole('button', { name: 'Withdraw pending offer' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw offer' }));
    await screen.findByText('You withdrew your previous offer.');
    expect(screen.getByText('You are a carer for this garden.')).toBeTruthy();
  });

  it('clears member status when a withdrawal is forbidden after reopening Info', async () => {
    vi.spyOn(Api.plots, 'getCareOffer').mockResolvedValue({
      data: { plotId: PLOT_ID, canOffer: false, offer: { id: OFFER_ID, status: 'pending' } },
    });
    const response = Promise.withResolvers();
    vi.spyOn(Api.plots, 'withdrawCareOffer').mockReturnValue(response.promise);
    const first = renderPlotDetails();
    await first.user.click(await screen.findByRole('button', { name: 'Withdraw offer' }));
    await first.user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw offer' }));
    first.unmount();
    const second = renderPlotDetails({ queryClient: first.queryClient });
    await screen.findByText('Your offer is awaiting staff review.');
    response.reject(new ApiError('Forbidden', { status: 403 }));
    await screen.findByText(/Unable to access your care status/);
    expect(screen.queryByText('Your offer is awaiting staff review.')).toBeNull();
    expect(second.refetchProfile).toHaveBeenCalled();
    expect(second.queryClient.getQueryData(['plot-care-offer', PLOT_ID, MEMBER.id])).toBeUndefined();
  });

  it('keeps a decision read while the submission response was still in flight', async () => {
    const confirmed = { plotId: PLOT_ID, isAssignedCarer: true, assignedPersonId: 'person-existing', canOffer: false, offer: { id: OFFER_ID, status: 'confirmed' } };
    vi.spyOn(Api.plots, 'getCareOffer')
      .mockResolvedValueOnce({ data: { plotId: PLOT_ID, isAssignedCarer: false, canOffer: true, offer: null } })
      .mockResolvedValue({ data: confirmed });
    const response = Promise.withResolvers();
    vi.spyOn(Api.plots, 'createCareOffer').mockReturnValue(response.promise);
    const { user, queryClient } = renderPlotDetails();
    await user.click(await screen.findByRole('button', { name: 'Offer to help care' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send offer' }));
    await act(() => queryClient.refetchQueries());
    await screen.findByText('You are a carer for this garden.');
    response.resolve({ data: { plotId: PLOT_ID, canOffer: false, offer: { id: OFFER_ID, status: 'pending' } } });
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(queryClient.getQueryData(['plot-care-offer', PLOT_ID, MEMBER.id])).toEqual(confirmed);
  });

  it('restarts the initial staff queue read when a staff member offers care', async () => {
    vi.spyOn(Api.plots, 'getCareOffer').mockResolvedValue({ data: { plotId: PLOT_ID, canOffer: true, offer: null } });
    vi.spyOn(Api.plots, 'createCareOffer').mockResolvedValue({ data: { plotId: PLOT_ID, canOffer: false, offer: { id: OFFER_ID, status: 'pending' } } });
    const stale = Promise.withResolvers();
    const index = vi.spyOn(Api.adminCareOffers, 'index')
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue({ data: [{ id: OFFER_ID, member: { ...ADMIN, displayName: 'Alex Admin', email: 'alex@example.com' }, plot: basePlot, createdAt: '2026-12-25T18:00:00.000Z', canConfirm: true }] });
    const { user } = renderPlotDetails({ user: ADMIN });
    await user.click(await screen.findByRole('button', { name: 'Offer to help care' }));
    expect(index).toHaveBeenCalledWith({ plotId: PLOT_ID, offset: 0, pageSize: 10 }, expect.any(AbortSignal));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send offer' }));
    await screen.findByText('Your offer is awaiting staff review.');
    stale.resolve({ data: [] });
    await screen.findByText('alex@example.com');
  });

  it('closes open offer dialogs and drops private state when switching accounts', async () => {
    const getSpy = vi.spyOn(Api.plots, 'getCareOffer')
      .mockResolvedValueOnce({ data: { plotId: PLOT_ID, isAssignedCarer: false, canOffer: true, offer: null } })
      .mockResolvedValueOnce({
        data: {
          plotId: PLOT_ID,
          isAssignedCarer: true,
          canOffer: false,
          offer: null,
        },
      });

    const { user, setUser } = renderPlotDetails({ user: MEMBER });
    await user.click(await screen.findByRole('button', { name: 'Offer to help care' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();

    act(() => setUser(OTHER_MEMBER));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('You are a carer for this garden.')).toBeTruthy();
    });
    expect(getSpy).toHaveBeenCalledTimes(2);
  });

  it('discards a late submission when a different member signs in', async () => {
    const queryClient = createQueryClient();
    const initial = { plotId: PLOT_ID, isAssignedCarer: false, canOffer: true, offer: null };
    vi.spyOn(Api.plots, 'getCareOffer').mockResolvedValue({ data: initial });
    const pending = Promise.withResolvers();
    const submit = vi.spyOn(Api.plots, 'createCareOffer').mockReturnValue(pending.promise);
    const { user, setUser } = renderPlotDetails({ queryClient });
    await user.click(await screen.findByRole('button', { name: 'Offer to help care' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send offer' }));
    const signal = submit.mock.calls[0][2];
    expect(signal.aborted).toBe(false);
    act(() => setUser(OTHER_MEMBER));
    expect(signal.aborted).toBe(true);
    await act(async () => {
      pending.resolve({ data: { ...initial, canOffer: false, offer: { id: OFFER_ID, status: 'pending' } } });
      await pending.promise;
    });
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(queryClient.getQueryData(['plot-care-offer', PLOT_ID, MEMBER.id])).toBeUndefined();
    expect(queryClient.getQueryData(['plot-care-offer', PLOT_ID, OTHER_MEMBER.id])).toEqual(initial);
  });

  it('recovers from a lost submission response by verifying current status without double-sending', async () => {
    const getSpy = vi.spyOn(Api.plots, 'getCareOffer')
      .mockResolvedValueOnce({ data: { plotId: PLOT_ID, isAssignedCarer: false, canOffer: true, offer: null } })
      .mockRejectedValueOnce(new ApiError('Unable to connect.', { code: 'NETWORK_ERROR' }))
      .mockResolvedValueOnce({
        data: {
          plotId: PLOT_ID,
          isAssignedCarer: false,
          canOffer: false,
          offer: { id: OFFER_ID, status: 'pending', createdAt: '2026-12-25T18:00:00.000Z', reviewedAt: null, withdrawnAt: null },
        },
      });
    const send = vi.spyOn(Api.plots, 'createCareOffer').mockRejectedValueOnce(new ApiError('Unable to connect.', { code: 'NETWORK_ERROR' }));

    const { user } = renderPlotDetails();
    await user.click(await screen.findByRole('button', { name: 'Offer to help care' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Send offer' }));

    const checkBtn = await screen.findByRole('button', { name: 'Check status' });
    expect(screen.getByRole('button', { name: 'Offer to help care' }).disabled).toBe(true);
    await user.click(checkBtn);

    expect(await screen.findByText('Your care offer was received and is awaiting staff review.')).toBeTruthy();
    expect(getSpy).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['member-person', 'person-existing'])('checks initial assignment %s against a populated Carers list', async assignedPersonId => {
    const queryClient = createQueryClient();
    const key = plotQueryOptions(PLOT_ID, MEMBER.id).queryKey;
    queryClient.setQueryData(key, basePlot);
    vi.spyOn(Api.plots, 'getCareOffer').mockResolvedValue({
      data: { plotId: PLOT_ID, isAssignedCarer: true, assignedPersonId, canOffer: false, offer: null },
    });
    renderPlotDetails({ queryClient });
    await screen.findByText('You are a carer for this garden.');
    expect(queryClient.getQueryState(key).isInvalidated).toBe(assignedPersonId !== 'person-existing');
  });

  it('keeps a submission ID for an uncommitted retry and drops it after a verified decline', async () => {
    const initial = { plotId: PLOT_ID, isAssignedCarer: false, canOffer: true, offer: null };
    vi.spyOn(Api.plots, 'getCareOffer')
      .mockResolvedValueOnce({ data: initial })
      .mockResolvedValueOnce({ data: initial })
      .mockResolvedValueOnce({ data: { ...initial, offer: { id: OFFER_ID, status: 'declined' } } });
    const send = vi.spyOn(Api.plots, 'createCareOffer')
      .mockRejectedValueOnce(new ApiError('Network error'))
      .mockRejectedValueOnce(new ApiError('Network error'))
      .mockResolvedValueOnce({ data: { ...initial, offer: { id: 'new-offer', status: 'pending' }, canOffer: false } });
    const { user } = renderPlotDetails();
    async function submit (name) {
      await user.click(await screen.findByRole('button', { name }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send offer' }));
    }
    await submit('Offer to help care');
    await screen.findByText(/Try sending it again/);
    await submit('Offer to help care');
    await screen.findByText('Your previous offer was not confirmed.');
    await submit('Offer again');
    await screen.findByText('Your offer is awaiting staff review.');
    const [first, retry, next] = send.mock.calls.map(([, body]) => body);
    expect(retry).toEqual(first);
    expect(next.previousOfferId).toBe(OFFER_ID);
    expect(next.submissionId).not.toEqual(first.submissionId);
  });

  it('refreshes plot details when a returning member status flips to assigned carer', async () => {
    const queryClient = createQueryClient({ queries: { retry: false } });
    const plotKey = plotQueryOptions(PLOT_ID, MEMBER.id).queryKey;
    queryClient.setQueryData(plotKey, basePlot);

    let call = 0;
    vi.spyOn(Api.plots, 'getCareOffer').mockImplementation(async () => {
      call += 1;
      return {
        data: call === 1
          ? {
              plotId: PLOT_ID,
              isAssignedCarer: false,
              canOffer: false,
              offer: { id: OFFER_ID, status: 'pending', createdAt: '2026-12-25T18:00:00.000Z', reviewedAt: null, withdrawnAt: null },
            }
          : {
              plotId: PLOT_ID,
              isAssignedCarer: true,
              canOffer: false,
              offer: { id: OFFER_ID, status: 'confirmed', createdAt: '2026-12-25T18:00:00.000Z', reviewedAt: '2026-12-25T19:00:00.000Z', withdrawnAt: null },
            },
      };
    });

    renderPlotDetails({ queryClient });
    expect(await screen.findByText('Your offer is awaiting staff review.')).toBeTruthy();
    expect(queryClient.getQueryState(plotKey).isInvalidated).toBe(false);

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['plot-care-offer', PLOT_ID, MEMBER.id] });
    });

    await waitFor(() => {
      expect(screen.getByText('You are a carer for this garden.')).toBeTruthy();
      expect(queryClient.getQueryState(plotKey).isInvalidated).toBe(true);
    });
  });

  it('lets staff confirm active garden offers and restricts archived gardens to decline', async () => {
    vi.spyOn(Api.plots, 'getCareOffer').mockResolvedValue({
      data: { plotId: PLOT_ID, isAssignedCarer: false, canOffer: false, offer: null },
    });
    const pendingOffer = {
      id: OFFER_ID,
      status: 'pending',
      createdAt: '2026-12-25T18:00:00.000Z',
      reviewedAt: null,
      withdrawnAt: null,
      plot: { id: PLOT_ID, displayId: 'PG-0001', name: 'Clement Tree Well', stage: 'active' },
      member: { id: MEMBER.id, displayName: 'Maya Lin', email: 'maya@example.com', linkedPersonId: null },
      canConfirm: true,
      confirmationBlockReason: null,
    };
    const indexSpy = vi.spyOn(Api.adminCareOffers, 'index')
      .mockResolvedValueOnce({ data: [pendingOffer], headers: {} })
      .mockResolvedValue({ data: [], headers: {} });
    const reviewSpy = vi.spyOn(Api.adminCareOffers, 'review').mockResolvedValue({
      data: { ...pendingOffer, status: 'confirmed', reviewedAt: '2026-12-25T19:00:00.000Z', canConfirm: false },
    });

    const queryClient = createQueryClient({ queries: { retry: false } });
    const plotKey = plotQueryOptions(PLOT_ID, ADMIN.id).queryKey;
    queryClient.setQueryData(plotKey, basePlot);

    const first = renderPlotDetails({ user: ADMIN, queryClient });
    expect(await screen.findByText('Pending care offers')).toBeTruthy();
    expect(screen.getByText('Existing Carer')).toBeTruthy();
    await first.user.click(screen.getByRole('button', { name: 'Confirm carer' }));
    const confirmDialog = await screen.findByRole('dialog');
    expect(confirmDialog.textContent).toContain('Any carers already assigned to this garden will remain assigned');
    await first.user.click(within(confirmDialog).getByRole('button', { name: 'Confirm carer' }));

    expect(reviewSpy).toHaveBeenCalledWith(OFFER_ID, 'confirm', expect.any(AbortSignal));
    expect(await screen.findByText('Maya Lin confirmed as a carer.')).toBeTruthy();
    expect(queryClient.getQueryState(plotKey).isInvalidated).toBe(true);
    first.unmount();

    // The garden can refresh before the queue has observed the archive.
    indexSpy.mockResolvedValueOnce({ data: [pendingOffer], headers: {} });
    renderPlotDetails({ user: ADMIN, plot: { ...basePlot, stage: 'archived' } });
    await screen.findByText('maya@example.com');
    expect(screen.getByRole('button', { name: 'Confirm carer' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Decline' }).disabled).toBe(false);
  });

  it('hides cached applicant info and refreshes profile when staff loses administrator access (403)', async () => {
    vi.spyOn(Api.plots, 'getCareOffer').mockResolvedValue({
      data: { plotId: PLOT_ID, isAssignedCarer: false, canOffer: false, offer: null },
    });
    vi.spyOn(Api.adminCareOffers, 'index').mockResolvedValueOnce({
      data: [{
        id: OFFER_ID,
        plot: basePlot,
        member: { id: MEMBER.id, displayName: 'Maya Lin', email: 'maya@example.com' },
        createdAt: '2026-12-25T18:00:00.000Z',
        canConfirm: true,
      }],
    }).mockRejectedValue(new ApiError('Forbidden', { status: 403 }));
    const refetchProfile = vi.fn();

    const { queryClient } = renderPlotDetails({ user: ADMIN, refetchProfile });
    expect(await screen.findByText('maya@example.com')).toBeTruthy();
    await act(() => queryClient.refetchQueries({ queryKey: ['admin-care-offers'] }));

    expect(await screen.findByText('You no longer have access to review care offers.')).toBeTruthy();
    expect(refetchProfile).toHaveBeenCalled();
    expect(screen.queryByText('maya@example.com')).toBeNull();
    expect(queryClient.getQueriesData({ queryKey: ['admin-care-offers'] }).some(([, page]) => page?.offers.length)).toBe(false);
  });
});
