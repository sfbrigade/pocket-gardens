import { useRef, useState } from 'react';
import { Alert, Button, Group, Modal, Stack, Text, Textarea, Title } from '@mantine/core';
import { queryOptions, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { v4 as uuid } from 'uuid';
import { accountSignal } from 'src/auth-session';
import Api from 'src/Api';
import { cacheUpdatedPlot, maintenanceHistoryKey, plotDetailQueries, plotDisplayName, plotStageLabel } from 'src/plots';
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

function actionLabel (from, to) {
  if (to === 'archived') return 'Archive';
  if (from === 'paused') return `Resume as ${plotStageLabel(to)}`;
  if (to === 'preparing') return 'Move to Preparing';
  return to === 'active' ? 'Mark as Active' : 'Pause this garden';
}

function StageDialog ({ plot, to, onCancel, onConfirm }) {
  const [value, setValue] = useState('');
  const pause = to === 'paused';
  const archive = to === 'archived';
  const label = actionLabel(plot.stage, to);
  const text = value.trim();
  return (
    <Modal opened onClose={onCancel} title={archive ? 'Permanently archive this garden?' : `${label}?`} centered>
      <Stack>
        <Text>{plotDisplayName(plot)} will move from {plotStageLabel(plot.stage)} to {plotStageLabel(to)}.</Text>
        {archive && <Alert color='red'>This action is permanent. Only signed-in users will be able to view this garden and its history. No further changes will be allowed.</Alert>}
        <Textarea
          label={pause ? 'Why is it being paused?' : 'A note about this change (optional)'}
          description={pause ? 'Staff only. This reason stays private in History.' : 'Anyone who can view this garden will see this note in History.'}
          required={pause} value={value} onChange={event => setValue(event.currentTarget.value)}
          maxLength={2000} minRows={3} autosize maxRows={6} data-autofocus
        />
        <Group justify='flex-end'>
          <Button variant='default' onClick={onCancel}>Cancel</Button>
          <Button color={archive ? 'red' : undefined} disabled={pause && !text} onClick={() => onConfirm(pause ? { pauseReason: text } : text ? { note: text } : {})}>
            {archive ? 'Archive permanently' : label}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export default function PlotStage ({ plot, accountId }) {
  const { plotId: routeId } = useParams();
  const client = useQueryClient();
  const [dialog, setDialog] = useState(null);
  const payload = useRef(null);
  const stageKey = ['plot-stage-info', plot.id, accountId];
  const info = useQuery({
    queryKey: stageKey,
    queryFn: ({ signal }) => Api.plots.stage(plot.id, signal).then(({ data }) => data),
    gcTime: 0,
    retry: false,
    staleTime: 0,
  });
  const moveKey = ['plot-stage', accountId, plot.id];
  const checkKey = ['plot-stage-verify', accountId, plot.id];
  const moves = useMutationState({ filters: { mutationKey: moveKey, exact: true } });
  const checks = useMutationState({ filters: { mutationKey: checkKey, exact: true } });
  const attempt = moves.at(-1);
  const verification = attempt ? checks.findLast(check => check.variables?.attemptId === attempt.variables?.attemptId) : undefined;

  async function syncStage (data, { account, routeId }) {
    if (account.aborted) return;
    const affected = [stageKey, maintenanceHistoryKey(plot.id), ['plot-edit-access', plot.id], ['plot-care-offer', plot.id], ['admin-care-offers', accountId]];
    await Promise.all(affected.map(queryKey => client.cancelQueries({ queryKey })));
    await cacheUpdatedPlot(client, data, ['stage', 'activeSince'], routeId, accountId, account);
    if (account.aborted) return;
    for (const queryKey of affected) {
      if (queryKey !== stageKey || data.stage !== 'archived') client.invalidateQueries({ queryKey });
    }
    client.invalidateQueries({ queryKey: ['plot-editor', accountId] });
  }

  const verify = useMutation({
    mutationKey: checkKey,
    gcTime: Infinity,
    mutationFn: async ({ routeId, account }) => {
      // The operation owns this read so leaving Info does not cancel recovery.
      account.throwIfAborted();
      const data = await client.fetchQuery(stageVerificationOptions(accountId, plot.id));
      account.throwIfAborted();
      await syncStage(data, { account, routeId });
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
    mutationFn: ({ account }) => {
      // The recovery mutation survives navigation. Never retain the private text in its variables.
      const body = payload.current;
      payload.current = null;
      account.throwIfAborted();
      return Api.plots.update(plot.id, body, undefined, account);
    },
    onSuccess: ({ data }, variables) => syncStage(data, variables),
    onError: (error, variables) => {
      if (needsVerification(error)) checkStage(variables);
    },
  });
  const uncertain = needsVerification(attempt?.error);
  const infoBlocked = info.isError && [401, 403, 404].includes(info.error?.status);
  const error = (uncertain ? verification?.error : attempt?.error) ?? (infoBlocked ? info.error : undefined);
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

  const current = !blocked && !info.isError && info.data?.stage === plot.stage;
  const target = attempt?.variables?.stage;
  let outcome;
  if (!blocked && (attempt?.status === 'success' || verified)) {
    if (plot.stage === target) {
      outcome = verified
        ? `This garden is already ${plotStageLabel(target)}. Check History to confirm the change.`
        : `Garden moved to ${plotStageLabel(target)}.`;
    } else if (verified && plot.stage === attempt.variables.expectedStage) {
      outcome = `This garden is still at ${plotStageLabel(plot.stage)}. Check History before trying again.`;
    } else {
      outcome = 'The garden stage has changed. Review its current stage above.';
    }
  }

  function refreshGarden () {
    info.refetch();
    client.invalidateQueries(plotDetailQueries(plot.id, routeId, accountId, plot.displayId));
  }

  function confirmMove (fields) {
    if (client.isMutating({ mutationKey: moveKey, exact: true }) || client.isMutating({ mutationKey: checkKey, exact: true })) return;
    discardSettled(client, moveKey);
    discardSettled(client, checkKey);
    payload.current = { expectedStage: dialog.from, stage: dialog.to, ...fields };
    move.mutate({ attemptId: uuid(), routeId, account: accountSignal(client), expectedStage: dialog.from, stage: dialog.to });
    setDialog(null);
  }

  return (
    <Stack className={classes.detailSection} gap='sm'>
      <Title order={2} fz='1.125rem'>Manage this garden</Title>
      {current && plot.stage === 'paused' && info.data.pauseReason && (
        <Alert color='orange' title='Why it is paused · Staff only'>
          <Text className={classes.careNote}>{info.data.pauseReason}</Text>
        </Alert>
      )}
      {!needsCheck && current && (
        <Group gap='xs'>
          {info.data.allowedTransitions.map(to => (
            <Button
              key={to} variant={to === 'archived' ? 'subtle' : 'light'} color={to === 'archived' ? 'red' : undefined}
              loading={saving && target === to} disabled={saving} onClick={() => setDialog({ from: plot.stage, to })}
            >
              {actionLabel(plot.stage, to)}
            </Button>
          ))}
        </Group>
      )}
      {!blocked && !needsCheck && !current && !saving && (
        info.isFetching
          ? <Text role='status'>Loading garden actions…</Text>
          : (
            <Alert color='yellow'>
              Unable to confirm the current garden stage.
              <Button variant='subtle' onClick={refreshGarden}>Refresh garden</Button>
            </Alert>
            )
      )}
      {dialog && current && dialog.from === plot.stage && (
        <StageDialog plot={plot} to={dialog.to} onCancel={() => setDialog(null)} onConfirm={confirmMove} />
      )}
      {error && !checking && <Alert color='red' role='alert'>{errorMessage}</Alert>}
      {needsCheck && !checking && !blocked && <Button variant='subtle' onClick={() => checkStage(attempt.variables)}>Check garden stage</Button>}
      {checking && <Text size='sm' role='status'>Checking garden stage…</Text>}
      {outcome && <Alert color={plot.stage === target ? 'leaf' : 'blue'} role='status'>{outcome}</Alert>}
    </Stack>
  );
}
