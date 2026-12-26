import { useEffect, useId } from 'react';
import { Alert, Button, Group, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import { queryOptions, useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { v4 as uuid } from 'uuid';
import { accountSignal } from 'src/auth-session';
import Api from 'src/Api';
import { cacheUpdatedPlot } from 'src/plots';
import classes from './PlotDetails.module.css';

function stageVerificationOptions (accountId, plotId) {
  return queryOptions({
    queryKey: ['plot-stage-verification', accountId, plotId],
    queryFn: ({ signal }) => Api.plots.get(plotId, signal).then(({ data }) => data),
    retry: false,
    networkMode: 'always',
    staleTime: 0,
    gcTime: 0,
  });
}

function needsVerification (error) {
  return !!error && error.name !== 'AbortError' && (!error.status || error.status === 409 || error.status >= 500);
}

// Only the latest move and its latest check need to survive a remount.
function discardSettled (client, mutationKey) {
  const cache = client.getMutationCache();
  for (const mutation of cache.findAll({ mutationKey, exact: true })) {
    if (mutation.state.status !== 'pending') cache.remove(mutation);
  }
}

export default function PlotStage ({ plot, accountId }) {
  const { plotId: routeId } = useParams();
  const client = useQueryClient();
  const modalId = useId();
  const moveKey = ['plot-stage', accountId, plot.id];
  const checkKey = ['plot-stage-verify', accountId, plot.id];
  const moves = useMutationState({ filters: { mutationKey: moveKey, exact: true } });
  const checks = useMutationState({ filters: { mutationKey: checkKey, exact: true } });
  const attempt = moves.at(-1);
  const verification = attempt ? checks.findLast(check => check.variables?.attemptId === attempt.variables?.attemptId) : undefined;

  const verify = useMutation({
    mutationKey: checkKey,
    gcTime: Infinity,
    mutationFn: async ({ routeId, account }) => {
      // The operation owns this read so leaving Info does not cancel recovery.
      account.throwIfAborted();
      const data = await client.fetchQuery(stageVerificationOptions(accountId, plot.id));
      account.throwIfAborted();
      await cacheUpdatedPlot(client, data, ['stage'], routeId, accountId, account);
      return data.stage;
    },
  });

  function checkStage (variables) {
    if (variables.account.aborted || client.isMutating({ mutationKey: checkKey, exact: true })) return;
    discardSettled(client, checkKey);
    verify.mutate(variables);
  }

  const move = useMutation({
    mutationKey: moveKey,
    gcTime: Infinity,
    mutationFn: () => Api.plots.update(plot.id, { stage: 'preparing', expectedStage: 'potential' }),
    onSuccess: ({ data }, { routeId, account }) => cacheUpdatedPlot(client, data, ['stage'], routeId, accountId, account),
    onError: (error, variables) => {
      if (needsVerification(error)) checkStage(variables);
    },
  });
  useEffect(() => () => modals.close(modalId), [modalId]);

  if (plot.stage !== 'potential' && !attempt) return null;

  const uncertain = needsVerification(attempt?.error);
  const error = uncertain ? verification?.error : attempt?.error;
  const status = error?.status;
  const blocked = [401, 403, 404].includes(status);
  const saving = attempt?.status === 'pending';
  const checking = verification?.status === 'pending';
  const verified = verification?.status === 'success';
  const needsCheck = uncertain && !verified;
  const errorMessage = {
    401: 'Sign in again to change the garden stage.',
    403: 'You no longer have access to change the garden stage.',
    404: 'This garden is no longer available.',
  }[status] || (needsCheck ? 'Unable to check the current stage. Check again before moving the garden.' : 'Unable to move the garden. Try again.');

  function confirmMove () {
    modals.openConfirmModal({
      modalId,
      title: 'Move this garden to Preparing?',
      children: <Text>The stage for {plot['Pocket Garden Name'] || 'this garden'} will change from Potential site to Preparing.</Text>,
      labels: { confirm: 'Move to Preparing', cancel: 'Cancel' },
      onConfirm: () => {
        if (client.isMutating({ mutationKey: moveKey, exact: true }) || client.isMutating({ mutationKey: checkKey, exact: true })) return;
        discardSettled(client, moveKey);
        discardSettled(client, checkKey);
        move.mutate({ attemptId: uuid(), routeId, account: accountSignal(client) });
      },
    });
  }

  return (
    <Group className={classes.detailSection}>
      {plot.stage === 'potential' && !blocked && !needsCheck && (
        <Button variant='light' loading={saving} onClick={confirmMove}>Move to Preparing</Button>
      )}
      {error && !checking && <Alert color='red' role='alert' w='100%'>{errorMessage}</Alert>}
      {needsCheck && !checking && !blocked && <Button variant='subtle' onClick={() => checkStage(attempt.variables)}>Check garden stage</Button>}
      {checking && <Text size='sm' role='status'>Checking garden stage…</Text>}
      {(attempt?.status === 'success' || verified) && (
        <Alert color={plot.stage === 'preparing' ? 'leaf' : 'blue'} role='status' w='100%'>
          {plot.stage === 'preparing'
            ? (verified ? 'This garden is already Preparing.' : 'Garden moved to Preparing.')
            : (plot.stage === 'potential' ? 'This garden is still a Potential site. Try moving it again.' : 'The garden stage has changed. Review its current stage above.')}
        </Alert>
      )}
    </Group>
  );
}
