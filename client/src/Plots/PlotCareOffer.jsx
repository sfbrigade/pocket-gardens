import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Group, Loader, Modal, Paper, Stack, Text } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { v4 as uuid } from 'uuid';

import Api from 'src/Api';
import { useAuthContext } from 'src/AuthContext';
import LoginLink from 'src/LoginLink';
import { accountSignal } from 'src/auth-session';
import {
  canGuestSeeCareOfferPrompt,
  isAuthLostError,
  isUncertainCareOfferError,
  memberCareOfferKey,
  memberCareOfferOptions,
  memberCareOfferVerifyOptions,
  refreshPlotDetailsForCareOffer,
} from 'src/care-offers';
import { canContributeToPlots, publicPlotPath } from 'src/plots';

function MemberCareOffer ({ plot, accountId, refetchProfile }) {
  const { plotId: routeId } = useParams();
  const client = useQueryClient();
  const [dialog, setDialog] = useState(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [uncertainAction, setUncertainAction] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const pendingSubmissionId = useRef(null);
  const previousStatus = useRef(null);
  const syncedMissingCarer = useRef(false);

  const query = useQuery(memberCareOfferOptions(plot.id, accountId));
  const authLost = query.isError && isAuthLostError(query.error);

  useEffect(() => {
    if (!authLost) return;
    client.removeQueries({ queryKey: memberCareOfferKey(plot.id, accountId) });
    refetchProfile?.();
  }, [authLost, client, plot.id, accountId, refetchProfile]);

  useEffect(() => {
    const data = query.data;
    if (!data || authLost) return;
    const prev = previousStatus.current;
    const becameCarer = prev && (
      (!prev.isAssignedCarer && data.isAssignedCarer) ||
      (prev.offerStatus === 'pending' && data.offer?.status === 'confirmed')
    );
    const missingFromEmptyList = data.isAssignedCarer && !(plot.assignedVolunteers?.length) && !syncedMissingCarer.current;
    if (becameCarer || missingFromEmptyList) {
      if (missingFromEmptyList) syncedMissingCarer.current = true;
      refreshPlotDetailsForCareOffer(client, { plotId: plot.id, routeId, displayId: plot.displayId, accountId });
    }
    previousStatus.current = {
      isAssignedCarer: data.isAssignedCarer,
      offerStatus: data.offer?.status ?? null,
    };
  }, [query.data, authLost, client, plot.id, plot.displayId, plot.assignedVolunteers?.length, routeId, accountId]);

  async function verifyCurrentStatus (action, account) {
    if (account.aborted) return;
    setVerifying(true);
    setActionError('');
    try {
      const data = await client.fetchQuery(memberCareOfferVerifyOptions(plot.id, accountId));
      if (account.aborted) return;
      client.setQueryData(memberCareOfferKey(plot.id, accountId), data);
      client.invalidateQueries({ queryKey: ['admin-care-offers'] });
      setUncertainAction(null);
      if (action === 'submit') {
        if (data.offer?.status === 'pending') {
          pendingSubmissionId.current = null;
          setStatusMessage('Your care offer was received and is awaiting staff review.');
        } else if (data.isAssignedCarer) {
          pendingSubmissionId.current = null;
          setStatusMessage('You are already a carer for this garden.');
          refreshPlotDetailsForCareOffer(client, { plotId: plot.id, routeId, displayId: plot.displayId, accountId });
        } else {
          setStatusMessage('We checked your current care status. Try sending your offer again if you still want to help.');
        }
      } else if (data.offer?.status === 'withdrawn') {
        setStatusMessage('Your care offer was withdrawn.');
      } else if (data.offer?.status === 'confirmed') {
        setStatusMessage('Your care offer was already confirmed by staff.');
        refreshPlotDetailsForCareOffer(client, { plotId: plot.id, routeId, displayId: plot.displayId, accountId });
      } else if (data.offer?.status === 'declined') {
        setStatusMessage('Your care offer was already reviewed by staff.');
      } else {
        setStatusMessage('Your offer is still pending. Try withdrawing it again.');
      }
    } catch (error) {
      if (account.aborted || error?.name === 'AbortError') return;
      if (isAuthLostError(error)) {
        pendingSubmissionId.current = null;
        setUncertainAction(null);
        client.removeQueries({ queryKey: memberCareOfferKey(plot.id, accountId) });
        refetchProfile?.();
        setActionError('Sign in again to check your care status.');
        return;
      }
      setActionError(
        action === 'submit'
          ? 'Unable to confirm whether your care offer was received. Check status before trying again.'
          : 'Unable to confirm whether your care offer was withdrawn. Check status before trying again.'
      );
    } finally {
      if (!account.aborted) setVerifying(false);
    }
  }

  const submitMutation = useMutation({
    mutationFn: ({ submissionId, account }) => Api.plots.createCareOffer(plot.id, { submissionId }, account),
    onSuccess: ({ data }, { account }) => {
      if (account.aborted) return;
      pendingSubmissionId.current = null;
      setUncertainAction(null);
      setDialog(null);
      setActionError('');
      client.setQueryData(memberCareOfferKey(plot.id, accountId), data);
      client.invalidateQueries({ queryKey: ['admin-care-offers'] });
      if (data.isAssignedCarer) {
        setStatusMessage('You are already a carer for this garden.');
        refreshPlotDetailsForCareOffer(client, { plotId: plot.id, routeId, displayId: plot.displayId, accountId });
      } else if (data.offer?.status === 'pending') {
        setStatusMessage('Care offer sent. The Pocket Gardens team will review it.');
      } else if (data.offer?.status === 'declined') {
        setStatusMessage('Your previous offer was not confirmed.');
      } else if (data.offer?.status === 'withdrawn') {
        setStatusMessage('Your previous offer was withdrawn.');
      } else {
        setStatusMessage('Care status updated.');
      }
    },
    onError: (error, { account }) => {
      if (account.aborted || error?.name === 'AbortError') return;
      setDialog(null);
      if (isAuthLostError(error)) {
        pendingSubmissionId.current = null;
        setUncertainAction(null);
        client.removeQueries({ queryKey: memberCareOfferKey(plot.id, accountId) });
        refetchProfile?.();
        setActionError('Sign in again to offer care for this garden.');
        return;
      }
      if (isUncertainCareOfferError(error)) {
        setUncertainAction('submit');
        verifyCurrentStatus('submit', account);
        return;
      }
      pendingSubmissionId.current = null;
      setUncertainAction(null);
      setActionError(error?.message || 'Unable to send your care offer. Please try again.');
      if (error?.status === 409 || error?.status === 422) {
        client.invalidateQueries({ queryKey: memberCareOfferKey(plot.id, accountId) });
        refreshPlotDetailsForCareOffer(client, { plotId: plot.id, routeId, displayId: plot.displayId, accountId });
      }
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: ({ offerId, account }) => Api.plots.withdrawCareOffer(plot.id, offerId, account),
    onSuccess: ({ data }, { account }) => {
      if (account.aborted) return;
      setUncertainAction(null);
      setDialog(null);
      setActionError('');
      client.setQueryData(memberCareOfferKey(plot.id, accountId), data);
      client.invalidateQueries({ queryKey: ['admin-care-offers'] });
      setStatusMessage('Care offer withdrawn.');
    },
    onError: (error, { account }) => {
      if (account.aborted || error?.name === 'AbortError') return;
      setDialog(null);
      if (isAuthLostError(error)) {
        setUncertainAction(null);
        client.removeQueries({ queryKey: memberCareOfferKey(plot.id, accountId) });
        refetchProfile?.();
        setActionError('Sign in again to withdraw your care offer.');
        return;
      }
      if (isUncertainCareOfferError(error)) {
        setUncertainAction('withdraw');
        verifyCurrentStatus('withdraw', account);
        return;
      }
      setUncertainAction(null);
      setActionError(error?.message || 'Unable to withdraw your care offer. Please try again.');
      if (error?.status === 409 || error?.status === 404) {
        client.invalidateQueries({ queryKey: memberCareOfferKey(plot.id, accountId) });
        client.invalidateQueries({ queryKey: ['admin-care-offers'] });
        refreshPlotDetailsForCareOffer(client, { plotId: plot.id, routeId, displayId: plot.displayId, accountId });
      }
    },
  });

  const busy = submitMutation.isPending || withdrawMutation.isPending || verifying;
  const data = authLost ? undefined : query.data;
  const offer = data?.offer ?? null;
  const isPendingOffer = offer?.status === 'pending';

  function handleSendOffer () {
    if (busy || uncertainAction) return;
    if (!pendingSubmissionId.current) pendingSubmissionId.current = uuid();
    setStatusMessage('');
    setActionError('');
    submitMutation.mutate({ submissionId: pendingSubmissionId.current, account: accountSignal(client) });
  }

  function handleWithdrawOffer () {
    if (busy || uncertainAction || !offer?.id) return;
    setStatusMessage('');
    setActionError('');
    withdrawMutation.mutate({ offerId: offer.id, account: accountSignal(client) });
  }

  if (query.isPending) {
    return (
      <Group gap='xs' mt='sm' role='status'>
        <Loader size='xs' />
        <Text size='sm' c='dimmed'>Checking your care status…</Text>
      </Group>
    );
  }

  if (authLost) {
    return (
      <Alert color='red' role='alert' mt='sm'>
        Unable to access your care status. Sign in again to continue.
      </Alert>
    );
  }

  if (query.isError && !data) {
    return (
      <Alert color='red' role='alert' mt='sm'>
        <Group justify='space-between' gap='xs'>
          <Text size='sm'>Unable to check your care status.</Text>
          <Button variant='subtle' size='compact-sm' loading={query.isFetching} onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }

  if (!data) return null;

  const canOfferAgain = data.canOffer && !uncertainAction;
  const hasPreviousOffer = offer && ['declined', 'withdrawn', 'confirmed'].includes(offer.status);

  return (
    <Stack gap='xs' mt='sm'>
      {data.isAssignedCarer && (
        <Paper p='sm' radius='md' bd='1px solid var(--garden-line)' bg='var(--garden-tint)'>
          <Stack gap='xs'>
            <Group gap='xs'>
              <Badge bg='var(--garden-accent-soft)' c='var(--garden-accent-deep)'>Carer</Badge>
              <Text size='sm' fw={600}>You are a carer for this garden.</Text>
            </Group>
            {isPendingOffer && (
              <>
                <Text size='sm' c='dimmed'>You also have an earlier care offer still pending review.</Text>
                <Group>
                  <Button
                    variant='default'
                    size='sm'
                    mih='var(--garden-tap-compact)'
                    disabled={busy || Boolean(uncertainAction)}
                    loading={withdrawMutation.isPending}
                    onClick={() => setDialog('withdraw')}
                  >
                    Withdraw pending offer
                  </Button>
                </Group>
              </>
            )}
          </Stack>
        </Paper>
      )}

      {!data.isAssignedCarer && isPendingOffer && (
        <Paper p='sm' radius='md' bd='1px solid var(--garden-line)' bg='var(--garden-tint)'>
          <Stack gap='xs'>
            <Group gap='xs'>
              <Badge variant='light' color='blue'>Offer pending</Badge>
              <Text size='sm' fw={600}>Your offer is awaiting staff review.</Text>
            </Group>
            <Text size='sm' c='dimmed'>
              {plot.stage === 'archived'
                ? 'This garden is archived and cannot accept new carer assignments, but you can withdraw your pending offer.'
                : 'The Pocket Gardens team will review your offer before adding you as a carer.'}
            </Text>
            <Group>
              <Button
                variant='default'
                size='sm'
                mih='var(--garden-tap-compact)'
                disabled={busy || Boolean(uncertainAction)}
                loading={withdrawMutation.isPending}
                onClick={() => setDialog('withdraw')}
              >
                Withdraw offer
              </Button>
            </Group>
          </Stack>
        </Paper>
      )}

      {!data.isAssignedCarer && !isPendingOffer && (
        <>
          {offer?.status === 'declined' && (
            <Text size='sm' c='dimmed'>Your previous offer was not confirmed.</Text>
          )}
          {offer?.status === 'withdrawn' && (
            <Text size='sm' c='dimmed'>You withdrew your previous offer.</Text>
          )}
          {offer?.status === 'confirmed' && (
            <Text size='sm' c='dimmed'>Your previous offer was confirmed.</Text>
          )}
          {!offer && data.canOffer && (
            <Text size='sm' c='dimmed'>Interested in helping care for this garden?</Text>
          )}
          {data.canOffer && (
            <Group>
              <Button
                variant='light'
                mih='var(--garden-tap-compact)'
                disabled={!canOfferAgain || busy}
                loading={submitMutation.isPending}
                onClick={() => {
                  setStatusMessage('');
                  setActionError('');
                  setDialog('offer');
                }}
              >
                {hasPreviousOffer ? 'Offer again' : 'Offer to help care'}
              </Button>
            </Group>
          )}
        </>
      )}

      {verifying && <Text size='sm' c='dimmed' role='status'>Checking care status…</Text>}
      {statusMessage && !verifying && <Alert color='leaf' role='status'>{statusMessage}</Alert>}
      {actionError && !verifying && (
        <Alert color='red' role='alert'>
          <Stack gap='xs'>
            <Text size='sm'>{actionError}</Text>
            {uncertainAction && (
              <Group>
                <Button variant='default' size='xs' onClick={() => verifyCurrentStatus(uncertainAction, accountSignal(client))}>
                  Check status
                </Button>
              </Group>
            )}
          </Stack>
        </Alert>
      )}

      <Modal
        opened={dialog === 'offer'}
        onClose={() => !busy && setDialog(null)}
        title='Offer to become a carer?'
        centered
      >
        <Stack>
          <Text size='sm'>
            Carers help look after this garden over time. The Pocket Gardens team will review your offer before adding you as a carer.
          </Text>
          <Text size='sm' c='dimmed'>
            If confirmed, your name will appear in this garden’s list of carers.
          </Text>
          <Group justify='flex-end' gap='xs'>
            <Button variant='default' disabled={busy} onClick={() => setDialog(null)}>Cancel</Button>
            <Button loading={submitMutation.isPending} onClick={handleSendOffer}>Send offer</Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={dialog === 'withdraw'}
        onClose={() => !busy && setDialog(null)}
        title='Withdraw your care offer?'
        centered
      >
        <Stack>
          <Text size='sm'>
            Your offer will be removed from the team’s pending requests. You can offer again later if this garden is accepting carers.
          </Text>
          <Group justify='flex-end' gap='xs'>
            <Button variant='default' disabled={busy} onClick={() => setDialog(null)}>Keep offer</Button>
            <Button color='red' loading={withdrawMutation.isPending} onClick={handleWithdrawOffer}>Withdraw offer</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

export default function PlotCareOffer ({ plot }) {
  const mounted = useMounted();
  const { user, isPending, refetchProfile } = useAuthContext();

  if (!mounted || isPending) return null;

  if (!user) {
    if (!canGuestSeeCareOfferPrompt(plot)) return null;
    return (
      <Text size='sm' c='dimmed' mt='sm'>
        Interested in caring for this garden?{' '}
        <LoginLink from={publicPlotPath(plot.id)}>Log in</LoginLink> to offer ongoing care.
      </Text>
    );
  }

  if (!canContributeToPlots(user)) return null;

  return <MemberCareOffer key={`${user.id}:${plot.id}`} plot={plot} accountId={user.id} refetchProfile={refetchProfile} />;
}
