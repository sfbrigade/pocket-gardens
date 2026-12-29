import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Alert, Anchor, Box, Button, Container, Fieldset, Group, Modal, NumberInput, Paper, Select, SimpleGrid, Stack, Text, Textarea, TextInput, Title, useMantineTheme } from '@mantine/core';
import { useDisclosure, useMediaQuery, useMounted, useSessionStorage } from '@mantine/hooks';
import { useForm } from '@mantine/form';
import { modals } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import Api from 'src/Api';
import { accountSignal } from 'src/auth-session';
import actionButtonClasses from 'src/GardenFormButton.module.css';
import forms from 'src/GardenForms.module.css';
import classes from 'src/Plots/PlotForm.module.css';
import { useAuthContext } from 'src/AuthContext';
import { canAdministerPlots, plotCapabilitiesOptions, plotQueryOptions, publicPlotPath } from 'src/plots';
import { exploreLinkOptions, exploreOrigin, returnToExplore } from 'src/explore';
import { isMapPosition } from 'src/map-location';
import DraftRefreshGuard from 'components/DraftRefreshGuard';
import GardenMap from 'components/GardenMap';
import PageLoader from 'components/PageLoader';
import PhotoInput from 'components/PhotoInput';
import PlantPicker from 'src/Plots/PlantPicker';
import CarerPicker from 'src/Plots/CarerPicker';
import usePlotSuggestions from 'src/Plots/usePlotSuggestions';
import { changePlotPhoto, matchingPlotSubmission, preparePlotSubmission } from 'src/Plots/plot-submission';
import { beds, createPlotDraft, hasDraftContent, maxPlantQuantity, permissions, plotDraftErrors, plotDraftKey, plotFormErrors, soils, stages, sunLevels } from 'src/Plots/plot-form';

function FormSection ({ tinted = false, ...props }) {
  return (
    <Fieldset
      radius='lg'
      p={14}
      miw={0}
      bd='1px solid var(--garden-line)'
      bg={tinted ? 'var(--garden-tint)' : 'var(--garden-surface)'}
      className={tinted ? `${classes.section} ${forms.wrap}` : classes.section}
      {...props}
    />
  );
}

export default function PlotForm () {
  useHead({ title: 'Create a garden' });
  const mounted = useMounted();
  const navigate = useNavigate();
  const location = useLocation();
  const origin = exploreOrigin(location.state);
  const backLabel = origin ? 'Back to results' : 'Back to map';
  const goBack = () => returnToExplore(navigate, origin);
  const { user, isPending: authPending, profileError, refetchProfile } = useAuthContext();
  const profileUnavailable = !user && !!profileError && !authPending;
  const capability = useQuery({ ...plotCapabilitiesOptions(), enabled: mounted && !authPending && !profileUnavailable });
  if (profileUnavailable) return <Container py='xl'><Alert color='red' title='Unable to load your account'><Button variant='subtle' onClick={() => refetchProfile()}>Try again</Button></Alert></Container>;
  if (authPending || capability.isPending) return <PageLoader label='Checking garden creation access' />;
  if (!capability.data) return <Container py='xl'><Alert color='red' title='Unable to check access'><Button variant='subtle' onClick={() => capability.refetch()}>Try again</Button></Alert></Container>;
  if (!capability.data.canCreatePlot || (!user && !capability.data.allowAnonymous)) return <Container py='xl'><Alert title='A verified account is needed'>Please sign in with a verified account to create a garden.</Alert><Group mt='md'><Button onClick={() => navigate('/login', { state: { from: '/plots/new' } })}>Sign in</Button><Button variant='subtle' onClick={goBack}>{backLabel}</Button></Group></Container>;
  const storageKey = plotDraftKey(user?.id);
  return <PlotComposer key={storageKey} storageKey={storageKey} user={user} capability={capability} origin={origin} backLabel={backLabel} goBack={goBack} />;
}

function PlotComposer ({ storageKey, user, capability, origin, backLabel, goBack }) {
  const theme = useMantineTheme();
  const desktop = useMediaQuery(`(min-width: ${theme.breakpoints.md})`, false);
  const navigate = useNavigate();
  const location = useLocation();
  const savedGardenOptions = exploreLinkOptions(origin, { replace: true });
  const queryClient = useQueryClient();
  const isStaff = canAdministerPlots(user);
  // Staff notes must never enter the persisted form or its retry payload.
  const [staffNote, setStaffNote] = useState('');
  const staffNoteText = isStaff ? staffNote.trim() : '';
  const [saved, setSaved, removeSaved] = useSessionStorage({ key: storageKey, defaultValue: null, getInitialValueInEffect: false });
  const [initial] = useState(() => {
    const base = createPlotDraft();
    if (saved && typeof saved === 'object' && typeof saved.submissionId === 'string' && Array.isArray(saved.plants)) {
      return { ...base, ...saved, nameEdited: saved.nameEdited ?? !!saved.name, addressEdited: saved.addressEdited ?? !!saved.address };
    }
    return base;
  });
  const persist = useRef(true);
  const [restored, setRestored] = useState(() => hasDraftContent(initial));
  const [pendingPosition, setPendingPosition] = useState(null);
  const handledLocation = useRef(null);
  const [photoStatus, setPhotoStatus] = useState(null);
  const submitting = useRef(false);
  const [photoReset, setPhotoReset] = useState(0);
  const [mapOpened, { open: openMap, close: closeMap }] = useDisclosure();
  const form = useForm({
    name: 'plot-submission',
    mode: 'controlled',
    initialValues: initial,
    onValuesChange: (values) => { if (persist.current) setSaved(values); },
    validate: plotDraftErrors,
  });

  function clearIncomingPosition () {
    navigate(location.pathname, { replace: true, state: { ...location.state, mapPosition: undefined } });
    setPendingPosition(null);
  }

  useEffect(() => {
    const incoming = location.state?.mapPosition;
    if (!isMapPosition(incoming) || handledLocation.current === location.key) return;
    handledLocation.current = location.key;
    const draft = form.getValues();
    const samePosition = draft.position?.latitude === incoming.latitude && draft.position?.longitude === incoming.longitude;
    if (hasDraftContent(draft) && !samePosition) {
      // Leave the route state intact until a choice is made, including across refresh.
      setPendingPosition(incoming);
    } else {
      if (!samePosition) form.setFieldValue('position', incoming);
      clearIncomingPosition();
    }
  }, [location.key]);

  const mutation = useMutation({
    onMutate: () => accountSignal(queryClient),
    mutationFn: ({ draft, attempt, staffPermissionNotes, checkSavedGarden }) => {
      if (checkSavedGarden) return Api.plots.getSubmission(draft.submissionId);
      const { payload } = attempt;
      return Api.plots.create(staffPermissionNotes ? { ...payload, staffPermissionNotes } : payload);
    },
    onSettled: () => { submitting.current = false; },
    onSuccess: async ({ data }, variables, signal) => {
      if (signal.aborted) return;
      queryClient.setQueryData(plotQueryOptions(data.id, user?.id).queryKey, data);
      queryClient.invalidateQueries({ queryKey: ['plots'] });
      const plantQueries = (data.plants ?? [])
        .filter(plant => plant.state === 'current' && plant.quantity !== 0)
        .map(({ plantId }) => ({ queryKey: ['plot-plant', plantId] }));
      await Promise.all(plantQueries.map(query => queryClient.cancelQueries(query)));
      for (const query of plantQueries) queryClient.invalidateQueries(query);
    },
  });
  const previousAttempt = matchingPlotSubmission(form.values);
  const missingStaffNote = !staffNoteText && !!form.values.submissionAttempt?.hadStaffNote;
  const checkSavedGarden = missingStaffNote && !!previousAttempt;
  const suggestions = usePlotSuggestions(form.values, mutation.isPending || !!previousAttempt);
  const attemptedPayload = mutation.isPending ? mutation.variables?.attempt.payload : previousAttempt?.payload;
  const values = {
    ...form.values,
    ...(attemptedPayload
      ? { address: attemptedPayload['Street Address'] ?? '', name: attemptedPayload['Pocket Garden Name'] ?? '' }
      : suggestions.identification),
  };
  const uploadingPhoto = photoStatus === 'uploading';
  const photoFailed = photoStatus === 'error';
  const needsPhoto = values.photoWasSelected && !values.photo && !photoStatus;
  const carersNeedStaff = values.carers.length > 0 && !capability.data.canAssignCarers;
  const submissionBlocked = capability.isRefetchError || !!pendingPosition || uploadingPhoto || photoFailed || (!checkSavedGarden && (missingStaffNote || needsPhoto || carersNeedStaff));
  const dirty = !mutation.isSuccess && (hasDraftContent(values) || !!staffNoteText);

  function discard () {
    const finish = () => { persist.current = false; removeSaved(); goBack(); };
    if (!dirty) finish();
    else modals.openConfirmModal({ title: 'Discard this garden draft?', children: <Text>Your unfinished garden will be removed.</Text>, labels: { confirm: 'Discard draft', cancel: 'Keep editing' }, onConfirm: finish });
  }

  function continueWithoutStaffNote () {
    form.setFieldValue('submissionAttempt', { ...form.getValues().submissionAttempt, hadStaffNote: false });
    form.clearFieldError('_form');
  }

  function addPlant (plant) {
    const existing = values.plants.findIndex((entry) => plant.plantId ? entry.plantId === plant.plantId : entry.newPlant && JSON.stringify(entry.newPlant) === JSON.stringify(plant.newPlant));
    if (existing >= 0) { form.getInputNode(`plants.${existing}.quantity`)?.focus(); return; }
    form.insertListItem('plants', { ...plant, key: crypto.randomUUID(), quantity: '', notes: '' });
  }

  function photoQueued () {
    if (form.getValues().submissionId !== values.submissionId) return;
    setPhotoStatus('uploading');
    form.setFieldValue('photoWasSelected', true);
    form.clearFieldError('photo');
  }

  function changePhoto (filename) {
    const draft = form.getValues();
    if (draft.submissionId !== values.submissionId) return;
    form.setValues({ ...changePlotPhoto(draft, filename), photoWasSelected: !!filename });
    form.clearFieldError('photo');
  }

  const map = <GardenMap mode='pick' disabled={mutation.isPending || !!pendingPosition} position={values.position} onPositionChange={(position) => { if (!mutation.isPending && !pendingPosition) form.setFieldValue('position', position); }} />;
  const stageLabel = stages.find(({ value }) => value === values.stage)?.label;

  return (
    <Container size='xl' py='md' data-garden-form className={forms.form}>
      {dirty && <DraftRefreshGuard />}
      <Group justify='space-between' mb='lg'><div><Title order={1}>Create a new garden</Title><Text c='dimmed'>Add a garden to Pocket Gardens. You can fill the rest in later.</Text></div><Button variant='subtle' onClick={goBack}>{backLabel}</Button></Group>
      {capability.isRefetchError && (
        <Alert color='yellow' mb='lg'>
          Check your access again before saving. Your edits are still here.
          <Button variant='subtle' loading={capability.isFetching} onClick={() => capability.refetch()}>Retry access check</Button>
        </Alert>
      )}
      {pendingPosition && (
        <Alert color='yellow' title='You have an unfinished garden' role='alert' mb='lg'>
          <Text>The map location ({pendingPosition.latitude.toFixed(5)}, {pendingPosition.longitude.toFixed(5)}) is for a different garden. Keep your existing draft, or discard it and start a new garden at this pin.</Text>
          <Group mt='sm'>
            <Button disabled={mutation.isPending} onClick={clearIncomingPosition}>Keep existing draft</Button>
            <Button
              disabled={mutation.isPending} color='red' variant='outline' onClick={() => {
                if (submitting.current) return;
                form.setValues({ ...createPlotDraft(), position: pendingPosition });
                form.clearErrors();
                setPhotoStatus(null);
                setStaffNote('');
                setRestored(false);
                clearIncomingPosition();
              }}
            >Discard draft and start here
            </Button>
          </Group>
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing='xl'>
        <form onSubmit={form.onSubmit((draft) => {
          if (submitting.current || mutation.isPending || submissionBlocked) return;
          submitting.current = true;
          const attempt = checkSavedGarden ? previousAttempt : { ...preparePlotSubmission(draft, suggestions.result), hadStaffNote: !!staffNoteText };
          if (!checkSavedGarden) form.setFieldValue('submissionAttempt', attempt);
          // Per-call callbacks belong to this mounted form. A save that outlives
          // navigation still updates the cache without clearing a newer draft.
          mutation.mutate({ draft, attempt, staffPermissionNotes: staffNoteText, checkSavedGarden }, {
            onSuccess: ({ data }) => {
              if (form.getValues().submissionId !== draft.submissionId) return;
              persist.current = false;
              removeSaved();
              form.resetDirty();
              navigate(publicPlotPath(data.id), { ...savedGardenOptions, state: { ...savedGardenOptions.state, created: true } });
            },
            onError: (errors) => {
              if (form.getValues().submissionId !== draft.submissionId || errors.name === 'AbortError') return;
              const fields = plotFormErrors(errors);
              if (fields.photo) {
                // A structured photo error means this attempt did not save.
                // Keep draft identity and all other fields, but release the
                // stale uploader and require reattachment or explicit opt-out.
                form.setValues({ ...changePlotPhoto(form.getValues(), ''), photoWasSelected: true });
                setPhotoStatus(null);
                setPhotoReset((current) => current + 1);
              }
              form.setErrors(fields);
            },
          });
        })}
        >
          <Fieldset disabled={mutation.isPending || !!pendingPosition} variant='unstyled'>
            <Stack gap='lg'>
              {restored && <Alert color='leaf' title='Draft restored'>Your unfinished garden is ready to continue.</Alert>}
              {form.errors._form && <Alert color='red' role='alert'>{form.errors._form}{mutation.error?.plotId && <Button variant='subtle' onClick={() => navigate(publicPlotPath(mutation.error.plotId), origin ? savedGardenOptions : undefined)}>View saved garden</Button>}</Alert>}
              <FormSection legend='Location'>
                <Stack>
                  <Button onClick={openMap} variant='default' classNames={actionButtonClasses}>Choose or adjust the map location</Button>
                  {values.position ? <Paper withBorder p='sm'><Text fw={600}>Location set</Text><Text size='sm'>{values.position.latitude.toFixed(5)}, {values.position.longitude.toFixed(5)}{values.position.accuracy != null && ` · ±${Math.round(values.position.accuracy)} m`}</Text></Paper> : <Text c='dimmed'>A map pin is required. Use your location or tap the map.</Text>}
                  {form.errors.position && <Text c='red' role='alert'>{form.errors.position}</Text>}
                  <TextInput label='Address or cross street' description={previousAttempt && !values.addressEdited ? 'Retained from your last save attempt. You can edit it.' : suggestions.addressNote} {...form.getInputProps('address')} value={values.address} onChange={(event) => { form.setFieldValue('addressEdited', true); form.setFieldValue('address', event.currentTarget.value); }} />
                  <Text size='xs' c='dimmed'>Address suggestions use Photon and <Anchor href='https://www.openstreetmap.org/copyright' target='_blank' rel='noopener'>OpenStreetMap data</Anchor>. Confirm the address before saving.</Text>
                  <Textarea label='Where exactly is it?' description='Street side, plot order, or a fixed landmark, such as the second tree well north of the blue gate.' required autosize minRows={2} {...form.getInputProps('locator')} />
                </Stack>
              </FormSection>
              <FormSection legend='Garden identity'>
                <Stack>
                  <TextInput label='Garden title' description={values.nameEdited ? 'Custom title. Other changes will keep it.' : 'Suggested from the address and exact location. You can edit it.'} {...form.getInputProps('name')} value={values.name} onChange={(event) => { form.setFieldValue('nameEdited', true); form.setFieldValue('name', event.currentTarget.value); }} />
                  {values.nameEdited && suggestions.title && <Button variant='subtle' size='compact-sm' onClick={() => form.setFieldValue('nameEdited', false)}>Reset to suggested title</Button>}
                  <Select
                    label='What stage is this garden in?'
                    description='Potential sites are being considered. Preparing gardens have planned plants. Active gardens are already established.'
                    data={stages} allowDeselect={false} {...form.getInputProps('stage')}
                  />
                  <PhotoInput
                    key={`${values.submissionId}:${photoReset}`}
                    label='Reference photo'
                    description='Optional. Your photo uploads as soon as you select it. You can keep editing while it uploads.'
                    disabled={mutation.isPending || !!pendingPosition}
                    {...form.getInputProps('photo')}
                    onQueued={photoQueued}
                    onStatusChange={setPhotoStatus}
                    onChange={changePhoto}
                  />
                  {needsPhoto && <Alert color='yellow' title='Reattach your photo'>Your other fields are restored. Choose the photo again or continue without it.<Button variant='subtle' onClick={() => { form.setFieldValue('photoWasSelected', false); form.clearFieldError('photo'); }}>Continue without photo</Button></Alert>}
                </Stack>
              </FormSection>
              <FormSection legend='Permission and carers'>
                <Stack><Select label='Permission' data={permissions} allowDeselect={false} {...form.getInputProps('permissionStatus')} />
                  {values.stage !== 'potential' && !['confirmed', 'not_required'].includes(values.permissionStatus) && <Alert color='yellow'>Permission has not been confirmed. You can still record this garden’s current stage.</Alert>}
                  <Textarea label='Additional permission note' description='Visible on the public garden page.' autosize minRows={2} {...form.getInputProps('permissionAdditionalNote')} />
                  {isStaff && <Textarea label='Staff-only permission notes' description='Visible to verified administrators. Unsaved text stays in this form.' autosize minRows={2} value={staffNote} onChange={(event) => setStaffNote(event.currentTarget.value)} error={form.errors.staffPermissionNotes} />}
                  <Textarea label='Garden care note' description='Care guidance for the whole garden. Visible on the public garden page.' autosize minRows={2} {...form.getInputProps('gardenCareNote')} />
                  {capability.data.canAssignCarers || values.carers.length > 0
                    ? <CarerPicker value={values.carers} onChange={(carers) => form.setFieldValue('carers', carers)} error={form.errors.carers} disabled={mutation.isPending || !!pendingPosition} canAssign={capability.data.canAssignCarers} />
                    : <Text c='dimmed' size='sm'>Sign in with a staff account to assign registered carers.</Text>}
                  {values.stage === 'active' && <TextInput type='date' label='First planted' description='Optional. An approximate date is fine.' {...form.getInputProps('firstPlanted')} />}
                </Stack>
              </FormSection>
              <FormSection legend='Growing conditions'>
                <Stack>
                  <Select label='Bed type' clearable data={beds} value={values.bedType || null} onChange={(value) => form.setFieldValue('bedType', value || '')} />
                  <NumberInput label='Approximate area (sq ft)' min={0} {...form.getInputProps('area')} />
                  <Select label='Sun' clearable data={sunLevels} value={values.sunExposure || null} onChange={(value) => form.setFieldValue('sunExposure', value || '')} />
                  <Select label='Soil' clearable data={soils} value={values.soilType || null} onChange={(value) => form.setFieldValue('soilType', value || '')} />
                  <Textarea label='Environmental notes' autosize minRows={2} {...form.getInputProps('environmentalNotes')} />
                </Stack>
              </FormSection>
              {values.stage !== 'potential' && (
                <FormSection legend={values.stage === 'active' ? 'Plants growing here' : 'Planned plants'}>
                  <Stack>
                    <Text size='sm' c='dimmed'>Optional. Select a directory plant, or explicitly add a new one after searching.</Text>
                    <PlantPicker onSelect={addPlant} disabled={mutation.isPending} />
                    {typeof form.errors.plants === 'string' && <Alert color='red'>{form.errors.plants}</Alert>}
                    {values.plants.map((plant, index) => (
                      <Paper key={plant.key} withBorder p='sm'>
                        <Stack gap='xs'>
                          <Group justify='space-between'><Text fw={600}>{plant.label}{plant.newPlant && ' · new directory entry'}</Text><Button variant='subtle' color='red' size='compact-sm' onClick={() => form.removeListItem('plants', index)}>Remove plant</Button></Group>
                          <NumberInput label={`Quantity for ${plant.label}`} min={0} max={maxPlantQuantity} allowDecimal={false} {...form.getInputProps(`plants.${index}.quantity`)} />
                          <TextInput label={`Notes for ${plant.label}`} {...form.getInputProps(`plants.${index}.notes`)} />
                        </Stack>
                      </Paper>
                    ))}
                  </Stack>
                </FormSection>
              )}
              <FormSection tinted legend='Review'>
                <Stack gap='xs'>
                  <Text fw={600}>{values.name || values.address || 'Garden ID assigned on save'}</Text>
                  <Text>Stage: {stageLabel}</Text><Text>Look for: {values.locator || 'Required'}</Text>
                  <Text>Permission: {permissions.find(({ value }) => value === values.permissionStatus)?.label}</Text>
                  {values.stage !== 'potential' && <Text>Plants: {values.plants.map(({ label }) => label).join(', ') || 'Not recorded'}</Text>}
                </Stack>
              </FormSection>
              {missingStaffNote && (
                <Alert color='yellow' title='Staff note from a previous save attempt'>
                  {checkSavedGarden ? 'Check whether the garden was saved with its staff note.' : 'This draft has changed since the previous save attempt.'}
                  {isStaff && ' You can re-enter the note to include it when saving.'}
                  <Button type='button' variant='subtle' onClick={continueWithoutStaffNote}>Continue without the staff note</Button>
                </Alert>
              )}
              {uploadingPhoto && <Text size='sm'>Wait for the photo to finish uploading before saving.</Text>}
              {photoFailed && <Text size='sm' c='red'>Retry or remove the reference photo before saving.</Text>}
              <Group className={forms.actions} gap='xs'>
                <Button classNames={actionButtonClasses} type='submit' loading={mutation.isPending} disabled={submissionBlocked}>{checkSavedGarden ? 'Check for saved garden' : 'Create garden'}</Button>
                <Button classNames={actionButtonClasses} variant='subtle' onClick={discard}>Cancel and discard draft</Button>
              </Group>
            </Stack>
          </Fieldset>
        </form>
        {desktop && !mapOpened && <Box className={classes.mapFrame}>{map}</Box>}
      </SimpleGrid>
      <Modal opened={mapOpened} onClose={closeMap} fullScreen title='Where is the garden?' keepMounted={false}>
        <Box h='calc(100dvh - 150px)'>{mapOpened && map}</Box><Button fullWidth mt='md' disabled={!values.position} onClick={closeMap}>Use this location</Button>
      </Modal>
    </Container>
  );
}
