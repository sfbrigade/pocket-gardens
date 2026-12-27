import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Group, Loader, Modal, Paper, Stack, Text } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { v4 as uuid } from 'uuid';

import Api from 'src/Api';
import { errorMessage } from 'src/api-error';
import { useAuthContext } from 'src/AuthContext';
import LoginLink from 'src/LoginLink';
import { accountSignal } from 'src/auth-session';
import {
  isCareOfferStage,
  isAuthLostError,
  isUncertainCareOfferError,
  memberCareOfferKey,
  memberCareOfferOptions,
  saveOrVerifyCareOffer,
} from 'src/care-offers';
import { canContributeToPlots, plotDetailQueries, publicPlotPath } from 'src/plots';

function MemberCareOffer ({ plot, accountId, refetchProfile }) {
  const { plotId: routeId } = useParams();
  const client = useQueryClient();
  const [dialog, setDialog] = useState(null);
  const [denied, setDenied] = useState(false);
  const retrySubmission = useRef(null);
  const previousAssigned = useRef();

  const key = memberCareOfferKey(plot.id, accountId);
  const attempt = useMutationState({ filters: { mutationKey: key } }).findLast(item => item.variables && !item.variables.account.aborted);
  const blocked = denied || isAuthLostError(attempt?.error);
  const query = useQuery({ ...memberCareOfferOptions(plot.id, accountId), enabled: !blocked });
  const authLost = blocked || isAuthLostError(query.error);
  const data = query.data;
  const offer = data?.offer;
  const canOffer = data?.canOffer && isCareOfferStage(plot);
  const missingCarer = data?.isAssignedCarer && !plot.assignedVolunteers?.some(person => person.id === data.assignedPersonId);

  function refreshDetail (signal) {
    const detail = plotDetailQueries(plot.id, routeId, accountId, plot.displayId);
    client.cancelQueries(detail).then(() => { if (!signal.aborted) client.invalidateQueries(detail); });
  }

  useEffect(() => {
    if (!authLost) return;
    setDenied(true);
    client.removeQueries({ queryKey: memberCareOfferKey(plot.id, accountId) });
    refetchProfile?.();
  }, [authLost, client, plot.id, accountId, refetchProfile]);

  useEffect(() => {
    if (!data || authLost) return;
    const changed = previousAssigned.current !== undefined && previousAssigned.current !== data.isAssignedCarer;
    if (changed || (previousAssigned.current === undefined && missingCarer)) {
      refreshDetail(accountSignal(client));
    }
    previousAssigned.current = data.isAssignedCarer;
  }, [data, missingCarer, authLost, client, plot.id, plot.displayId, routeId, accountId]);

  const { mutate } = useMutation({
    mutationKey: key,
    onMutate: () => client.getQueryState(key)?.dataUpdateCount,
    mutationFn: variables => saveOrVerifyCareOffer(
      variables,
      () => variables.offerId
        ? Api.plots.withdrawCareOffer(plot.id, variables.offerId, variables.account)
        : Api.plots.createCareOffer(plot.id, variables.submission, variables.account),
      () => Api.plots.getCareOffer(plot.id, variables.account)
    ),
    onSuccess: async (status, { account, submission }, updates) => {
      if (account.aborted) return;
      // A focus or reconnect read may have started before the write committed.
      await client.cancelQueries({ queryKey: key });
      if (account.aborted) return;
      retrySubmission.current = submission && status.canOffer && (status.offer?.id ?? null) === submission.previousOfferId
        ? submission
        : null;
      // A completed read may already reflect a decision made after this write.
      if (client.getQueryState(key)?.dataUpdateCount === updates) client.setQueryData(key, status);
      else client.invalidateQueries({ queryKey: key });
      client.resetQueries({ queryKey: ['admin-care-offers', accountId] });
    },
    onError: (error, { account }) => {
      if (account.aborted || error.name === 'AbortError') return;
      if (!isUncertainCareOfferError(error)) retrySubmission.current = null;
      if ([404, 409, 422].includes(error.status)) {
        client.resetQueries({ queryKey: key });
        client.resetQueries({ queryKey: ['admin-care-offers', accountId] });
        refreshDetail(account);
      }
    },
  });

  const busy = attempt?.status === 'pending';
  const uncertain = isUncertainCareOfferError(attempt?.error);
  const isPendingOffer = offer?.status === 'pending';
  const withdrawing = dialog?.type === 'withdraw';
  const currentDialog = dialog && dialog.offerId === offer?.id && (withdrawing ? isPendingOffer : canOffer);

  function confirm () {
    if (!currentDialog || busy || uncertain) return;
    setDialog(null);
    const account = accountSignal(client);
    if (withdrawing) {
      mutate({ account, offerId: offer.id });
      return;
    }
    const previousOfferId = offer?.id ?? null;
    const submission = retrySubmission.current?.previousOfferId === previousOfferId
      ? retrySubmission.current
      : { submissionId: uuid(), previousOfferId };
    mutate({ submission, account });
  }

  if (authLost) {
    return <Alert color='red' role='alert' mt='sm'>Unable to access your care status. Sign in again to continue.</Alert>;
  }

  if (query.isPending && query.isPaused) return <Text role='status' size='sm'>Waiting for a connection to check your care status…</Text>;

  if (query.isPending) {
    return (
      <Group gap='xs' mt='sm' role='status'>
        <Loader size='xs' />
        <Text size='sm' c='dimmed'>Checking your care status…</Text>
      </Group>
    );
  }

  if (query.isError && (!data || query.error.status === 404)) {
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

  const result = attempt?.data;
  const currentResult = result && result.offer?.id === offer?.id && result.offer?.status === offer?.status;
  const withdrawal = attempt?.variables.offerId;
  let message;
  if (currentResult) {
    if (withdrawal && withdrawal === offer?.id && isPendingOffer) message = 'Your offer is still pending. Try withdrawing it again.';
    if (!withdrawal && isPendingOffer) message = 'Your care offer was received and is awaiting staff review.';
    if (!withdrawal && canOffer && (offer?.id ?? null) === attempt.variables.submission.previousOfferId) {
      message = 'Your offer was not received. Try sending it again.';
    }
  }

  return (
    <Stack gap='xs' mt='sm'>
      {(data.isAssignedCarer || isPendingOffer) && (
        <Paper p='sm' radius='md' bd='1px solid var(--garden-line)' bg='var(--garden-tint)'>
          <Stack gap='xs'>
            <Group gap='xs'>
              <Badge variant='light' color={data.isAssignedCarer ? 'leaf' : 'blue'}>
                {data.isAssignedCarer ? 'Carer' : 'Offer pending'}
              </Badge>
              <Text size='sm' fw={600}>
                {data.isAssignedCarer ? 'You are a carer for this garden.' : 'Your offer is awaiting staff review.'}
              </Text>
            </Group>
            {isPendingOffer && (
              <>
                {data.isAssignedCarer && <Text size='sm'>You also have an earlier care offer still pending review.</Text>}
                {plot.stage === 'archived' && <Text size='sm'>This garden is archived and cannot accept new carer assignments.</Text>}
                <Group>
                  <Button
                    variant='default' mih='var(--garden-tap-compact)' disabled={busy || uncertain} loading={busy && Boolean(withdrawal)}
                    onClick={() => setDialog({ type: 'withdraw', offerId: offer.id })}
                  >
                    {data.isAssignedCarer ? 'Withdraw pending offer' : 'Withdraw offer'}
                  </Button>
                </Group>
              </>
            )}
          </Stack>
        </Paper>
      )}

      {!isPendingOffer && (offer || canOffer) && (
        <Text size='sm' c='dimmed' role={offer ? 'status' : undefined}>
          {offer?.status === 'declined' && 'Your previous offer was not confirmed.'}
          {offer?.status === 'withdrawn' && 'You withdrew your previous offer.'}
          {offer?.status === 'confirmed' && 'Your previous offer was confirmed.'}
          {!offer && canOffer && 'Interested in helping care for this garden?'}
        </Text>
      )}
      {canOffer && (
        <Group>
          <Button
            variant='light' mih='var(--garden-tap-compact)' disabled={busy || uncertain} loading={busy && !withdrawal}
            onClick={() => setDialog({ type: 'offer', offerId: offer?.id })}
          >
            {offer ? 'Offer again' : 'Offer to help care'}
          </Button>
        </Group>
      )}

      {message && <Text role='status' size='sm'>{message}</Text>}
      {attempt?.error && (
        <Alert color='red' role='alert'>
          {uncertain
            ? (
              <Stack gap='xs'>
                <Text size='sm'>Unable to confirm your care status. Check before trying again.</Text>
                <Button variant='default' onClick={() => mutate({ ...attempt.variables, verify: true })}>
                  Check status
                </Button>
              </Stack>
              )
            : errorMessage(attempt.error, 'Unable to update your care offer. Please try again.')}
        </Alert>
      )}

      {currentDialog && (
        <Modal opened onClose={() => setDialog(null)} title={withdrawing ? 'Withdraw your care offer?' : 'Offer to become a carer?'} centered>
          <Stack>
            {withdrawing
              ? <Text size='sm'>Your offer will be removed from the team’s pending requests. You can offer again later if this garden is accepting carers.</Text>
              : (
                <>
                  <Text size='sm'>Carers help look after this garden over time. The Pocket Gardens team will review your offer before adding you as a carer.</Text>
                  <Text size='sm' c='dimmed'>If confirmed, your name will appear in this garden’s list of carers.</Text>
                </>
                )}
            <Group justify='flex-end' gap='xs'>
              <Button variant='default' onClick={() => setDialog(null)}>{withdrawing ? 'Keep offer' : 'Cancel'}</Button>
              <Button color={withdrawing ? 'red' : 'leaf'} onClick={confirm}>{withdrawing ? 'Withdraw offer' : 'Send offer'}</Button>
            </Group>
          </Stack>
        </Modal>
      )}
    </Stack>
  );
}

export default function PlotCareOffer ({ plot }) {
  const mounted = useMounted();
  const { user, isPending, refetchProfile } = useAuthContext();

  if (!mounted || isPending) return null;

  if (!user) {
    if (!isCareOfferStage(plot)) return null;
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
