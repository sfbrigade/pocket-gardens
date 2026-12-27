import { useCallback, useEffect, useId, useState } from 'react';
import { Alert, Button, Checkbox, Container, Group, Loader, Paper, Radio, SegmentedControl, Stack, Text, Textarea, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMounted } from '@mantine/hooks';
import { modals } from '@mantine/modals';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { ChevronLeft } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import DraftRefreshGuard from 'components/DraftRefreshGuard';
import { GardenId } from 'components/GardenIdentity';
import Api from 'src/Api';
import { accountSignal } from 'src/auth-session';
import { gardenReturnOptions } from 'src/explore';
import { ChoiceCard } from 'src/Maintenance/MaintenanceForm';
import { selectObservations } from 'src/Maintenance/maintenance-draft';
import { useMaintenanceCapabilities } from 'src/Maintenance/maintenance-queries';
import { plantDisplayTitle } from 'src/plants';
import { clearUnavailableGarden, gardenCredentials, isReservedPlotId, plotAddress, plotDisplayName, plotQueryOptions, publicPlotPath } from 'src/plots';
import { UnavailableGarden } from 'src/Plots/PlotLoadStatus';
import { formatVisitDate, todayInPacific } from 'src/visit-date';
import {
  clearVisitorReportDraft,
  dateChoiceFor,
  hasVisitorReportDraftContent,
  MAX_VISITOR_REPORT_CONTACT,
  MAX_VISITOR_REPORT_NOTES,
  newVisitorReportDraft,
  OBSERVATION_ELIGIBLE_STAGES,
  readVisitorReportDraft,
  shouldUnlockVisitorAttempt,
  visitorReportDraftKey,
  visitorReportError,
  visitorReportPayload,
  yesterdayFrom,
} from './visitor-report-draft';
import actionButtonClasses from 'src/GardenFormButton.module.css';
import forms from 'src/GardenForms.module.css';

const actionButtonClassNames = { root: actionButtonClasses.root, label: actionButtonClasses.label };

function ReportGarden ({ garden }) {
  return (
    <Paper p={14} radius='lg' bd='1px solid var(--garden-line)' bg='var(--garden-tint)' miw={0} className={forms.wrap}>
      <Text fw={700}>{plotDisplayName(garden)}</Text>
      <GardenId>{garden.displayId}</GardenId>
      {plotAddress(garden) && <Text size='sm' c='dimmed'>{plotAddress(garden)}</Text>}
    </Paper>
  );
}

function SavedVisitorReport ({ garden, submitted, plantName, gardenLink, onReportAnother }) {
  const showPlant = Boolean(submitted.plantId && plantName);
  const backLink = showPlant ? gardenLink : { ...gardenLink, to: publicPlotPath(garden.id) };
  return (
    <Container size='sm' py='md'>
      <Stack>
        <Title order={1} size='h2'>Observation sent</Title>
        <Text>Thank you — your observation was sent to Pocket Gardens staff.</Text>
        <ReportGarden garden={garden} />
        {submitted.plotUncertain && (
          <Text size='sm' c='dimmed'>Not sure which exact garden — staff will check near this location.</Text>
        )}
        <Stack gap='xs' className={forms.wrap}>
          <Text size='sm' c='dimmed'>Seen {formatVisitDate(submitted.observedDate)}</Text>
          {showPlant && <Text size='sm'>About plant: {plantName}</Text>}
          {!!submitted.observations.length && <Text>{submitted.observations.join(', ')}</Text>}
          {submitted.notes && <Text className={forms.notes}>{submitted.notes}</Text>}
          {submitted.reporterContact && (
            <Text size='sm'>Follow-up contact: {submitted.reporterContact}</Text>
          )}
        </Stack>
        <Text size='sm' c='dimmed'>
          Only Pocket Gardens staff can see your report. Staff review incoming reports when they can.
        </Text>
        <Group className={forms.actions}>
          <Button classNames={actionButtonClassNames} component={Link} {...backLink}>
            {showPlant ? 'Back to plant' : 'Back to garden'}
          </Button>
          <Button classNames={actionButtonClassNames} variant='light' onClick={onReportAnother}>Report another observation</Button>
        </Group>
      </Stack>
    </Container>
  );
}

export default function VisitorReportForm () {
  const { plotId } = useParams();
  useHead({ title: 'Report an observation' });
  const mounted = useMounted();
  const { state } = useLocation();
  const [searchParams] = useSearchParams();
  const reserved = isReservedPlotId(plotId) || plotId?.toLowerCase() === 'new';
  const { account, authPending, capabilities } = useMaintenanceCapabilities(mounted && !reserved);
  const garden = useQuery({
    ...plotQueryOptions(plotId, account),
    enabled: mounted && !authPending && !reserved,
  });

  if (!mounted || authPending || (!reserved && (garden.isPending || capabilities.isPending))) {
    return (
      <Container py='md'>
        {garden.isPaused || capabilities.isPaused
          ? <Text role='status'>Waiting for a connection…</Text>
          : <Loader aria-label='Loading report form' />}
      </Container>
    );
  }
  if (reserved || garden.data === null) {
    return <Container py='md'><UnavailableGarden>This garden link is unavailable.</UnavailableGarden></Container>;
  }
  if (!garden.data) {
    return (
      <Container py='md'>
        <Alert color='red' role='alert'>
          Unable to load this garden. <Button variant='subtle' onClick={() => garden.refetch()}>Try again</Button>
        </Alert>
      </Container>
    );
  }
  if (!capabilities.data) {
    return (
      <Container py='md'>
        <Alert color='red' role='alert'>
          Unable to load observation options. <Button variant='subtle' onClick={() => capabilities.refetch()}>Try again</Button>
        </Alert>
      </Container>
    );
  }

  const gardenId = garden.data.id;
  const requestedPlantId = searchParams.get('plantId')?.toLowerCase();
  const matchedPlant = requestedPlantId
    ? (garden.data.plants ?? []).find((plant) => plant.plantId.toLowerCase() === requestedPlantId) ?? null
    : null;
  if (requestedPlantId != null && !matchedPlant) {
    return (
      <Container py='md'>
        <Alert color='yellow' role='alert'>
          This plant isn’t listed at this garden.
          <Button component={Link} to={publicPlotPath(gardenId) + '/report'} state={state} replace variant='subtle'>
            Report about the whole garden instead
          </Button>
        </Alert>
      </Container>
    );
  }
  const activePlantId = matchedPlant?.plantId ?? null;
  const plantName = matchedPlant ? plantDisplayTitle(matchedPlant, 'Plant name not recorded') : null;
  const storageKey = visitorReportDraftKey(account, gardenId, activePlantId);
  const gardenLink = {
    to: activePlantId ? `${publicPlotPath(gardenId)}/plants/${encodeURIComponent(activePlantId)}` : publicPlotPath(gardenId),
    ...gardenReturnOptions(state),
  };

  return (
    <VisitorReportComposer
      key={storageKey}
      account={account}
      plotId={gardenId}
      garden={garden}
      capabilities={capabilities}
      plantId={activePlantId}
      plantName={plantName}
      gardenLink={gardenLink}
      storageKey={storageKey}
    />
  );
}

function VisitorReportComposer ({ account, plotId, garden, capabilities, plantId, plantName, gardenLink, storageKey }) {
  const today = capabilities.data.today || todayInPacific();
  const yesterday = yesterdayFrom(today);
  const draftModalId = useId();
  const whenLabelId = useId();
  const navigate = useNavigate();
  const location = useLocation();
  const client = useQueryClient();
  const { to: backPath, ...backLinkOptions } = gardenLink;

  const [initialDraft] = useState(() => readVisitorReportDraft(storageKey) ?? newVisitorReportDraft(today, plantId));
  const [formError, setFormError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const form = useForm({
    initialValues: initialDraft,
    onValuesChange: () => setFormError(''),
  });
  const { values: draft, setFieldValue } = form;
  const dateChoice = dateChoiceFor(draft.observedDate, today);

  function startOver () {
    form.setInitialValues(newVisitorReportDraft(today, plantId));
    form.reset();
    setFormError('');
    setStorageError(false);
  }

  const persistDraft = useCallback((value) => {
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(value));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [storageKey]);

  const mutationKey = ['visitor-report-save', storageKey];
  const saveFilter = { mutationKey, exact: true };
  const mutation = useMutation({
    mutationKey,
    mutationFn: payload => Api.visitorReports.create(payload, undefined, gardenCredentials(account)),
    onMutate: () => accountSignal(client),
    onError: (error, _payload, signal) => {
      if (!signal.aborted && error.status === 404) clearUnavailableGarden(client, plotId, account);
    },
    onSuccess: (_response, { submissionId }) => {
      clearVisitorReportDraft(storageKey, submissionId);
    },
  });

  const saves = useMutationState({ filters: saveFilter });
  const latestSave = saves.findLast(({ variables }) => variables?.submissionId === draft.submissionId);
  const saved = latestSave?.status === 'success' ? latestSave.variables : null;
  const saving = latestSave?.status === 'pending';
  const failure = latestSave?.error;
  const status = failure?.status;
  const conflicted = status === 409;
  const unavailable = status === 404;
  const hasDraftContent = hasVisitorReportDraftContent(draft, today);
  const error = formError || (failure && draft.attempt ? visitorReportError(failure) : '');

  useEffect(() => () => modals.close(draftModalId), [draftModalId]);
  useEffect(() => {
    if (saved || saving) return;
    if (draft.attempt && shouldUnlockVisitorAttempt(status)) {
      setFieldValue('attempt', null);
      setFormError(visitorReportError(failure));
      return;
    }
    if (!hasDraftContent) {
      clearVisitorReportDraft(storageKey, draft.submissionId);
      return;
    }
    persistDraft(draft);
  }, [draft, failure, hasDraftContent, persistDraft, saved, saving, setFieldValue, status, storageKey]);

  const eligible = OBSERVATION_ELIGIBLE_STAGES.includes(garden.data.stage);
  const locked = !eligible || saving || !!draft.attempt || conflicted || unavailable;
  const canSubmit = !saving && !conflicted && !unavailable && (!!draft.attempt || eligible);

  function submit (values) {
    if (!canSubmit || client.isMutating(saveFilter)) return;
    if (!values.attempt && !values.observations.length && !values.notes.trim()) {
      setFormError('Select at least one observation or add a note.');
      return;
    }
    if (!values.attempt && (!values.observedDate || values.observedDate > today)) {
      setFormError('Choose a date no later than today.');
      return;
    }
    const payload = values.attempt || visitorReportPayload(values, plotId);
    persistDraft({ ...values, attempt: payload });
    setFieldValue('attempt', payload);
    setFormError('');
    mutation.mutate(payload);
  }

  function discard () {
    if (saving) return;
    modals.openConfirmModal({
      modalId: draftModalId,
      title: 'Discard this draft?',
      children: draft.attempt && (
        <Text>A previous send attempt may have succeeded. Discarding lets you start a new report.</Text>
      ),
      labels: { confirm: 'Discard draft', cancel: 'Keep draft' },
      confirmProps: { color: 'red' },
      onConfirm: () => {
        clearVisitorReportDraft(storageKey, draft.submissionId);
        startOver();
      },
    });
  }

  function cancel () {
    if (saving) return;
    const goBack = () => navigate(backPath, backLinkOptions);
    if (!hasDraftContent) { goBack(); return; }
    modals.openConfirmModal({
      modalId: draftModalId,
      title: 'Leave this report?',
      children: (
        <Text>
          {draft.attempt && 'Your send attempt may have succeeded. '}
          {storageError ? 'Leaving will lose this draft.' : 'Your draft will be kept in this tab.'}
        </Text>
      ),
      labels: { confirm: 'Leave page', cancel: 'Stay here' },
      onConfirm: goBack,
    });
  }

  if (saved) {
    return (
      <SavedVisitorReport
        garden={garden.data}
        submitted={saved}
        plantName={plantName}
        gardenLink={gardenLink}
        onReportAnother={startOver}
      />
    );
  }

  return (
    <Container size='sm' py='md' data-garden-form className={forms.form}>
      {hasDraftContent && <DraftRefreshGuard />}
      <Button
        component={Link}
        to={backPath}
        {...backLinkOptions}
        variant='subtle'
        color='leaf'
        px='xs'
        ml='-xs'
        mb='xs'
        leftSection={<ChevronLeft size={18} aria-hidden='true' />}
      >
        {plantId ? 'Back to plant' : 'Back to garden'}
      </Button>
      <form onSubmit={form.onSubmit(submit)}>
        <Stack>
          <Title order={1} size='h2'>Report an observation</Title>
          <Text size='sm' c='dimmed'>
            What you saw is enough. You don’t need to know what caused it or what should be done.
          </Text>
          <ReportGarden garden={garden.data} />
          <Radio.Group
            label='Which garden?'
            value={draft.plotUncertain ? 'unsure' : 'this'}
            onChange={value => setFieldValue('plotUncertain', value === 'unsure')}
          >
            <Stack gap='xs' mt='xs'>
              <Radio
                value='this'
                disabled={locked}
                label={plotAddress(garden.data) ? `${plotDisplayName(garden.data)} — ${plotAddress(garden.data)}` : plotDisplayName(garden.data)}
              />
              <Radio
                value='unsure'
                disabled={locked}
                label='I am not sure which one'
              />
            </Stack>
          </Radio.Group>
          {draft.plotUncertain && (
            <Text size='sm' c='dimmed'>
              That’s fine. Staff will check near {plotAddress(garden.data) || plotDisplayName(garden.data)} to work out which garden you meant.
              {plantName && ' Because you’re not sure which garden, this won’t be tied to a specific plant.'}
            </Text>
          )}
          {plantName && !draft.plotUncertain && (
            <Alert color='leaf'>
              <Stack gap='xs'>
                <Text size='sm'>
                  Reporting an observation about <strong>{plantName}</strong>. This does not change the garden’s current plant list.
                </Text>
                <Group>
                  <Button
                    type='button'
                    variant='subtle'
                    size='compact-sm'
                    disabled={locked}
                    onClick={() => navigate(`${publicPlotPath(plotId)}/report`, { replace: true, state: location.state })}
                  >
                    Report about the whole garden instead
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {account !== 'anonymous' && capabilities.data.canCreate && eligible && (
            <Alert>
              <Text size='sm'>
                You’re signed in. To add photos or record gardening work in garden history,{' '}
                <Button component={Link} to={`${publicPlotPath(plotId)}/updates/new`} {...backLinkOptions} variant='subtle' size='compact-sm' px={4}>
                  add an update instead
                </Button>
                . You can also send a private observation report here without attaching your account.
              </Text>
            </Alert>
          )}
          {!eligible && (
            <Alert>
              {garden.data.stage === 'archived'
                ? 'Archived gardens are read-only and are not accepting new observations.'
                : 'This garden is not accepting new observations.'}
            </Alert>
          )}
          {storageError && (
            <Alert color='yellow'>
              This browser could not store your draft. You can still send it, but leaving this page may lose it.
            </Alert>
          )}
          {(garden.isRefetchError || capabilities.isRefetchError) && (
            <Alert color='yellow'>
              Unable to refresh garden details.{' '}
              <Button variant='subtle' size='compact-sm' onClick={() => { if (garden.isRefetchError) garden.refetch(); if (capabilities.isRefetchError) capabilities.refetch(); }}>
                Retry refresh
              </Button>
            </Alert>
          )}
          <Checkbox.Group
            label='What did you notice?'
            value={draft.observations}
            disabled={locked}
            onChange={next => setFieldValue('observations', previous => selectObservations(previous, next))}
          >
            <div className={forms.choiceGrid}>
              {capabilities.data.observations.map((observation) => (
                <ChoiceCard key={observation} value={observation} disabled={locked} />
              ))}
            </div>
          </Checkbox.Group>
          <Textarea
            label='Anything to add? (optional)'
            maxLength={MAX_VISITOR_REPORT_NOTES}
            disabled={locked}
            autosize
            minRows={3}
            {...form.getInputProps('notes')}
          />
          <Stack gap='xs'>
            <Text id={whenLabelId} fw={500} size='sm'>When did you see it?</Text>
            <SegmentedControl
              aria-labelledby={whenLabelId}
              disabled={locked}
              value={dateChoice}
              onChange={choice => setFieldValue('observedDate', choice === 'today' ? today : choice === 'yesterday' ? yesterday : '')}
              data={[
                { label: 'Today', value: 'today' },
                { label: 'Yesterday', value: 'yesterday' },
                { label: 'Earlier', value: 'earlier' },
              ]}
            />
            {dateChoice === 'earlier' && (
              <TextInput
                type='date'
                label='Date observed'
                required
                max={today}
                disabled={locked}
                {...form.getInputProps('observedDate')}
              />
            )}
          </Stack>
          <TextInput
            label='Email or phone (optional)'
            placeholder='you@example.com or (415) 555-0199'
            description='Only so staff can ask a follow-up question — like which garden you meant, or whether it’s still like that. Never shown publicly, and never used for anything else. Leave it blank and your report still counts.'
            maxLength={MAX_VISITOR_REPORT_CONTACT}
            disabled={locked}
            {...form.getInputProps('reporterContact')}
          />
          <Text size='sm' c='dimmed'>
            Only Pocket Gardens staff can see your report. Please avoid naming other people.
            For emergencies, call 911. For city street issues outside the garden, contact SF 311.
          </Text>
          {error && (
            <Alert color='red' role='alert'>
              {error}
              {draft.attempt && !conflicted && !unavailable && (
                <Text size='sm'>Try again sends the same attempted report without creating a duplicate.</Text>
              )}
            </Alert>
          )}
          <Group className={forms.actions}>
            <Button classNames={actionButtonClassNames} type='submit' loading={saving} disabled={!canSubmit}>
              {draft.attempt ? 'Try again' : 'Send report'}
            </Button>
            <Button classNames={actionButtonClassNames} variant='subtle' disabled={saving} onClick={cancel}>
              Cancel
            </Button>
            <Button classNames={actionButtonClassNames} variant='subtle' color='red' disabled={saving || !hasDraftContent} onClick={discard}>
              Discard draft
            </Button>
          </Group>
        </Stack>
      </form>
    </Container>
  );
}
