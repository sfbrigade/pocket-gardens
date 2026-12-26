import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Container,
  Fieldset,
  Group,
  List,
  Loader,
  NumberInput,
  Paper,
  Radio,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { modals } from '@mantine/modals';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { v4 as uuid } from 'uuid';

import Api from 'src/Api';
import { useAuthContext } from 'src/AuthContext';
import { accountSignal } from 'src/auth-session';
import { authPath } from 'src/LoginDestination';
import { gardenReturnOptions } from 'src/explore';
import {
  canAdministerPlots,
  plotDisplayName,
  plotPlantsEditorOptions,
  publicPlotPath,
  syncPlotPlantCaches,
} from 'src/plots';
import DraftRefreshGuard from 'components/DraftRefreshGuard';
import { GardenId, GardenStageBadge } from 'components/GardenIdentity';
import PlantPicker from './PlantPicker';
import { UnavailableGarden } from './PlotLoadStatus';
import {
  canAddMaintenanceUpdateForStage,
  canAddPlantsForStage,
  defaultAdditionStateForStage,
  diffInventory,
  inventorySaveError,
  MAX_PLANT_NOTES_LENGTH,
  MAX_PLANT_QUANTITY,
  parseQuantityInput,
  PLANT_STATE_OPTIONS,
  plotPlantsDraftKey,
  quantityStatusLabel,
  reconcileInventoryDraft,
  requiresExplicitAdditionState,
  serializeInventoryDraft,
  stepQuantityInput,
  validateInventory,
} from './plot-plants-edit';
import actionButtonClasses from 'src/GardenFormButton.module.css';
import forms from 'src/GardenForms.module.css';
import classes from './PlotPlantsEditForm.module.css';

function readDraft (key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function parseDraft (snapshot) {
  if (!snapshot) return null;
  try {
    return JSON.parse(snapshot);
  } catch {
    return null;
  }
}

function QuantityControls ({ label, value, disabled, error, inputRef, onChange }) {
  const parsed = parseQuantityInput(value);
  const decreaseDisabled = disabled || !parsed.valid || parsed.value == null || parsed.value <= 0;
  const increaseDisabled = disabled || !parsed.valid || (parsed.value != null && parsed.value >= MAX_PLANT_QUANTITY);

  return (
    <Box>
      <Group gap='xs' wrap='nowrap' align='flex-start'>
        <ActionIcon
          type='button'
          variant='default'
          miw='var(--garden-tap)'
          mih='var(--garden-tap)'
          aria-label={`Decrease quantity for ${label}`}
          disabled={decreaseDisabled}
          onClick={() => onChange(stepQuantityInput(value, -1))}
        >
          <Minus size={18} aria-hidden='true' />
        </ActionIcon>
        <NumberInput
          ref={inputRef}
          className={classes.quantityInput}
          aria-label={`Quantity for ${label}`}
          placeholder='Unknown'
          min={0}
          max={MAX_PLANT_QUANTITY}
          allowDecimal={false}
          hideControls
          clampBehavior='none'
          inputMode='numeric'
          disabled={disabled}
          value={value}
          error={Boolean(error)}
          onChange={next => onChange(next === '' ? '' : String(next))}
        />
        <ActionIcon
          type='button'
          variant='default'
          miw='var(--garden-tap)'
          mih='var(--garden-tap)'
          aria-label={`Increase quantity for ${label}`}
          disabled={increaseDisabled}
          onClick={() => onChange(stepQuantityInput(value, 1))}
        >
          <Plus size={18} aria-hidden='true' />
        </ActionIcon>
      </Group>
      {error && <Text size='xs' c='red' mt={4} role='alert'>{error}</Text>}
    </Box>
  );
}

export default function PlotPlantsEditForm () {
  useHead({ title: 'Correct plant inventory' });
  const mounted = useMounted();
  const { user, isPending, profileError, refetchProfile } = useAuthContext();
  const { plotId } = useParams();
  const location = useLocation();
  const backPath = publicPlotPath(plotId, 'plants');
  const backOptions = gardenReturnOptions(location.state);
  const isStaff = !isPending && canAdministerPlots(user);
  const garden = useQuery({
    ...plotPlantsEditorOptions(plotId, isStaff ? user.id : undefined),
    enabled: mounted && isStaff,
  });

  if (!mounted || isPending || (isStaff && garden.isPending && !garden.isPaused)) {
    return <Container py='md'><Loader aria-label='Loading plant inventory editor' /></Container>;
  }
  if (profileError && !user) {
    return (
      <Container py='md'>
        <Alert color='red'>
          Unable to check plant inventory editing access.{' '}
          <Button variant='subtle' onClick={() => refetchProfile()}>Try again</Button>
        </Alert>
      </Container>
    );
  }
  if (!isStaff) {
    return (
      <Container py='md'>
        <Stack>
          <Alert color={user ? 'red' : undefined}>
            {user ? 'Only staff can edit a garden’s plant inventory.' : 'Sign in with a staff account to edit plant inventory.'}
          </Alert>
          <Group>
            {!user && <Button component={Link} to={authPath('/login', location)}>Sign in</Button>}
            <Button component={Link} to={backPath} {...backOptions} variant='subtle'>Back to plants</Button>
          </Group>
        </Stack>
      </Container>
    );
  }
  if (garden.isError || !garden.data) {
    const status = garden.error?.status;
    return (
      <Container py='md'>
        <Stack>
          {status === 404
            ? <UnavailableGarden>Garden not found.</UnavailableGarden>
            : (
              <Alert color='red' role='alert'>
                {{
                  401: 'Sign in again to edit plant inventory.',
                  403: 'Only staff can edit a garden’s plant inventory.',
                }[status] || 'Unable to load garden plant inventory.'}
              </Alert>
              )}
          <Group>
            {status !== 404 && status !== 401 && status !== 403 && (
              <Button loading={garden.isFetching} onClick={() => garden.refetch()}>Try again</Button>
            )}
            <Button component={Link} to={backPath} {...backOptions} variant='subtle'>Back to plants</Button>
          </Group>
        </Stack>
      </Container>
    );
  }

  const plot = garden.data;
  if (plot.stage === 'archived') {
    return (
      <Container size='sm' py='md'>
        <Stack>
          <Title order={1}>Correct plant inventory</Title>
          <Paper p={14} radius='lg' bd='1px solid var(--garden-line)' bg='var(--garden-tint)' miw={0} className={forms.wrap}>
            <Group justify='space-between' gap='xs'>
              <Box miw={0}>
                <Text fw={700}>{plotDisplayName(plot)}</Text>
                <GardenId>{plot.displayId}</GardenId>
              </Box>
              <GardenStageBadge stage={plot.stage} />
            </Group>
          </Paper>
          <Alert color='yellow' role='status'>Archived gardens are read-only and cannot be edited.</Alert>
          <Group>
            <Button component={Link} to={publicPlotPath(plot.id, 'plants')} {...backOptions} variant='subtle'>Back to plants</Button>
          </Group>
        </Stack>
      </Container>
    );
  }

  const storageKey = plotPlantsDraftKey(user.id, plot.id);
  const baselineVersion = JSON.stringify((plot.plants ?? []).map(p => [p.plantId, p.quantity, p.notes, p.state]));
  return (
    <PlotPlantsDraft
      key={`${user.id}:${plot.id}:${baselineVersion}`}
      plot={plot}
      routeId={plotId}
      accountId={user.id}
      storageKey={storageKey}
      reloading={garden.isFetching}
      onReload={() => garden.refetch()}
    />
  );
}

function PlotPlantsDraft ({ plot, routeId, accountId, storageKey, reloading, onReload }) {
  const mutationKey = ['plot-plants-edit', storageKey];
  const saves = useMutationState({
    filters: { mutationKey, exact: true },
    select: ({ mutationId, state }) => ({
      id: mutationId,
      status: state.status,
      savedPlot: state.data?.data,
    }),
  });
  const latestSave = saves.at(-1);
  const [priorSaveId] = useState(() => latestSave?.status === 'pending' ? latestSave.id : null);
  const priorSave = saves.find(({ id }) => id === priorSaveId);
  if (priorSave?.status === 'pending') {
    return <Container py='md'><Loader aria-label='Finishing plant inventory save' /></Container>;
  }

  const activePlot = priorSave?.status === 'success' && priorSave.savedPlot ? priorSave.savedPlot : plot;
  return (
    <PlotPlantsFields
      plot={activePlot}
      routeId={routeId}
      accountId={accountId}
      storageKey={storageKey}
      mutationKey={mutationKey}
      reloading={reloading}
      onReload={onReload}
    />
  );
}

function PlotPlantsFields ({ plot, routeId, accountId, storageKey, mutationKey, reloading, onReload }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { state: navState } = useLocation();
  const [searchParams] = useSearchParams();
  const focusedPlantId = searchParams.get('plant');
  const modalId = useId();
  const backOptions = gardenReturnOptions(navState, { replace: true });
  const returnToDetail = Boolean(navState?.returnToPlantDetail && focusedPlantId);
  const backPath = returnToDetail
    ? `${publicPlotPath(plot.id)}/plants/${encodeURIComponent(focusedPlantId)}`
    : publicPlotPath(plot.id, 'plants');
  const plantsTabPath = publicPlotPath(plot.id, 'plants');

  const baselinePlants = useMemo(() => plot.plants ?? [], [plot.plants]);
  const baselineById = useMemo(
    () => new Map(baselinePlants.map(plant => [plant.plantId, plant])),
    [baselinePlants]
  );

  const [initialDraft] = useState(() => {
    const snapshot = readDraft(storageKey);
    const reconciled = reconcileInventoryDraft(baselinePlants, parseDraft(snapshot));
    return { snapshot, ...reconciled };
  });

  const [inventory, setInventory] = useState(initialDraft.state);
  const [expandedNotes, setExpandedNotes] = useState(() => {
    const open = new Set();
    for (const row of initialDraft.state.existing) {
      if (row.notes.trim() || row.plantId === focusedPlantId) open.add(`existing:${row.plantId}`);
    }
    for (const entry of initialDraft.state.additions) {
      if (entry.notes.trim()) open.add(`addition:${entry.key}`);
    }
    return open;
  });
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [pickerNotice, setPickerNotice] = useState('');
  const [storageFailed, setStorageFailed] = useState(false);

  const rowRefs = useRef(new Map());
  const quantityInputRefs = useRef(new Map());

  useEffect(() => {
    if (!focusedPlantId) return;
    rowRefs.current.get(`existing:${focusedPlantId}`)?.scrollIntoView?.({ block: 'center' });
  }, [focusedPlantId]);

  const persistDraft = useCallback((nextState) => {
    const serialized = serializeInventoryDraft(nextState, baselinePlants, initialDraft.draftBaselines);
    try {
      if (serialized) {
        window.sessionStorage.setItem(storageKey, JSON.stringify(serialized));
      } else {
        window.sessionStorage.removeItem(storageKey);
      }
      setStorageFailed(false);
    } catch {
      setStorageFailed(true);
    }
  }, [baselinePlants, initialDraft.draftBaselines, storageKey]);

  useEffect(() => {
    if (initialDraft.snapshot !== null && readDraft(storageKey) === initialDraft.snapshot) {
      persistDraft(initialDraft.state);
    }
  }, [initialDraft, persistDraft, storageKey]);

  const mutation = useMutation({
    mutationKey,
    onMutate: () => ({ signal: accountSignal(client), accountId }),
    mutationFn: ({ payload }) => Api.plots.updatePlants(plot.id, payload),
    onSuccess: async ({ data }, { snapshot, previousPlants, updates, additions, hasNewPlant }, { signal, accountId: mutAccountId }) => {
      if (signal.aborted) return;
      try {
        if (snapshot !== null && readDraft(storageKey) === snapshot) window.sessionStorage.removeItem(storageKey);
      } catch { /* Saving is independent of browser storage. */ }
      await syncPlotPlantCaches(client, data, {
        routeId,
        accountId: mutAccountId,
        signal,
        previousPlants,
        updates,
        additions,
        createdNewPlant: hasNewPlant,
      });
    },
  });

  useEffect(() => () => modals.close(modalId), [modalId]);

  const diff = useMemo(() => diffInventory(inventory, baselinePlants), [inventory, baselinePlants]);
  const saving = mutation.isPending;
  const status = mutation.error?.status;
  const archived = mutation.error?.code === 'ARCHIVED';
  const unavailable = archived || status === 401 || status === 403 || status === 404;
  const stale = !archived && status === 409;
  const dirty = diff.hasChanges;

  function applyInventoryChange (updater) {
    setInventory(current => {
      const next = updater(current);
      persistDraft(next);
      return next;
    });
    if (formError) setFormError('');
  }

  function updateExisting (plantId, patch) {
    applyInventoryChange(current => ({
      ...current,
      existing: current.existing.map(row => row.plantId === plantId ? { ...row, ...patch } : row),
    }));
    const clearedKeys = Object.keys(patch).map(field => `existing.${plantId}.${field === 'quantityInput' ? 'quantity' : field}`);
    setFieldErrors(current => {
      if (!clearedKeys.some(key => Object.hasOwn(current, key))) return current;
      const next = { ...current };
      for (const key of clearedKeys) delete next[key];
      return next;
    });
  }

  function updateAddition (key, patch) {
    applyInventoryChange(current => ({
      ...current,
      additions: current.additions.map(entry => entry.key === key ? { ...entry, ...patch } : entry),
    }));
    const clearedKeys = Object.keys(patch).map(field => `additions.${key}.${field === 'quantityInput' ? 'quantity' : field}`);
    setFieldErrors(current => {
      if (!clearedKeys.some(k => Object.hasOwn(current, k))) return current;
      const next = { ...current };
      for (const k of clearedKeys) delete next[k];
      return next;
    });
  }

  function removeAddition (key) {
    applyInventoryChange(current => ({
      ...current,
      additions: current.additions.filter(entry => entry.key !== key),
    }));
  }

  function toggleNote (noteKey) {
    setExpandedNotes(current => {
      const next = new Set(current);
      if (next.has(noteKey)) next.delete(noteKey);
      else next.add(noteKey);
      return next;
    });
  }

  function handleAddPlant (plant) {
    if (plant.plantId) {
      const existing = inventory.existing.find(row => row.plantId === plant.plantId);
      if (existing) {
        setPickerNotice(`${existing.label} is already in this garden’s inventory. Adjust its quantity above.`);
        rowRefs.current.get(`existing:${existing.plantId}`)?.scrollIntoView?.({ block: 'center' });
        quantityInputRefs.current.get(`existing:${existing.plantId}`)?.focus?.();
        return;
      }
    }
    const existingAddition = inventory.additions.find(entry => (
      plant.plantId
        ? entry.plantId === plant.plantId
        : entry.newPlant && JSON.stringify(entry.newPlant) === JSON.stringify(plant.newPlant)
    ));
    if (existingAddition) {
      setPickerNotice(`${existingAddition.label} is already added below.`);
      quantityInputRefs.current.get(`addition:${existingAddition.key}`)?.focus?.();
      return;
    }

    setPickerNotice('');
    const key = uuid();
    applyInventoryChange(current => ({
      ...current,
      additions: [
        ...current.additions,
        {
          key,
          ...(plant.plantId ? { plantId: plant.plantId } : { newPlant: plant.newPlant }),
          label: plant.label,
          quantityInput: '',
          notes: '',
          state: defaultAdditionStateForStage(plot.stage),
        },
      ],
    }));
  }

  function handleSubmit (event) {
    event.preventDefault();
    if (client.isMutating({ mutationKey, exact: true }) || unavailable || stale) return;
    const validation = validateInventory(inventory, baselinePlants, plot.stage);
    if (!validation.valid) {
      setFieldErrors(validation.fieldErrors);
      setFormError(validation.formError);
      const notesWithErrors = Object.keys(validation.fieldErrors).filter(k => k.endsWith('.notes'));
      if (notesWithErrors.length) {
        setExpandedNotes(current => {
          const next = new Set(current);
          for (const key of notesWithErrors) {
            const [scope, id] = key.split('.');
            next.add(`${scope === 'existing' ? 'existing' : 'addition'}:${id}`);
          }
          return next;
        });
      }
      return;
    }
    if (!diff.hasChanges) return;
    setFieldErrors({});
    setFormError('');

    mutation.mutate({
      payload: diff.payload,
      snapshot: readDraft(storageKey),
      previousPlants: baselinePlants,
      updates: diff.updates,
      additions: diff.additions,
      hasNewPlant: diff.hasNewPlant,
    }, {
      onSuccess: (_response, _variables, { signal }) => {
        if (signal.aborted) return;
        navigate(backPath, {
          ...backOptions,
          state: { ...backOptions.state, plantsEdited: true },
        });
      },
    });
  }

  function cancel () {
    if (!dirty || unavailable) {
      navigate(backPath, backOptions);
      return;
    }
    modals.openConfirmModal({
      modalId,
      title: 'Discard your plant inventory changes?',
      labels: { confirm: 'Discard changes', cancel: 'Keep editing' },
      onConfirm: () => {
        try {
          window.sessionStorage.removeItem(storageKey);
        } catch { /* Ignore storage errors when discarding. */ }
        navigate(backPath, backOptions);
      },
    });
  }

  const canAddPlants = canAddPlantsForStage(plot.stage);
  const explicitAdditionState = requiresExplicitAdditionState(plot.stage);
  const canAddUpdate = canAddMaintenanceUpdateForStage(plot.stage);
  const saveError = formError || (mutation.isError ? inventorySaveError(mutation.error) : '');

  return (
    <Container size='sm' py='md' data-garden-form className={`${forms.form} ${classes.editor}`}>
      {dirty && !mutation.isSuccess && <DraftRefreshGuard />}
      <form onSubmit={handleSubmit} noValidate>
        <Stack flex={1} gap='md'>
          <Title order={1}>Correct plant inventory</Title>

          <Paper p={14} radius='lg' bd='1px solid var(--garden-line)' bg='var(--garden-tint)' miw={0} className={forms.wrap}>
            <Group justify='space-between' gap='xs'>
              <Box miw={0}>
                <Text fw={700}>{plotDisplayName(plot)}</Text>
                <GardenId>{plot.displayId}</GardenId>
              </Box>
              <GardenStageBadge stage={plot.stage} />
            </Group>
          </Paper>

          <Alert color='leaf' variant='light'>
            <Text size='sm'>Update what is growing or planned here. These changes won’t affect garden history.</Text>
            {canAddUpdate && (
              <Text size='sm' mt={6}>
                Recording something that happened during a visit?{' '}
                <Anchor component={Link} to={`${publicPlotPath(plot.id)}/updates/new`} {...gardenReturnOptions(navState)} fw={600}>
                  Add a garden update.
                </Anchor>
              </Text>
            )}
          </Alert>

          {storageFailed && <Alert color='yellow' role='status'>This browser could not store your changes for later.</Alert>}
          {saveError && <Alert color='red' role='alert'>{saveError}</Alert>}

          {stale && (
            <Alert color='yellow' title='Inventory changed on the server' role='alert'>
              <Text size='sm'>Reload the latest inventory to review changes before saving. Your draft changes will be preserved.</Text>
              <Group mt='xs'>
                <Button type='button' size='sm' variant='default' loading={reloading} onClick={onReload}>Reload latest inventory</Button>
              </Group>
            </Alert>
          )}

          {initialDraft.conflicts.length > 0 && (
            <Alert color='yellow' title='Saved inventory changed' role='alert'>
              Review these latest saved values before replacing them with your draft.
              <List size='sm' mt={4}>
                {initialDraft.conflicts.map(conflict => (
                  <List.Item key={`${conflict.plantId}:${conflict.field}`}>
                    <strong>{conflict.label} ({conflict.field})</strong> — {conflict.savedValue}
                  </List.Item>
                ))}
              </List>
            </Alert>
          )}

          <Fieldset variant='unstyled' disabled={saving || unavailable}>
            <Stack gap='md'>
              {inventory.existing.length === 0 && inventory.additions.length === 0 && (
                <Text c='dimmed'>No planned or current plants recorded yet.</Text>
              )}

              {inventory.existing.map(row => {
                const baseline = baselineById.get(row.plantId);
                const noteKey = `existing:${row.plantId}`;
                const noteOpen = expandedNotes.has(noteKey);
                const showLatin = row.latinName && row.latinName.toLowerCase() !== row.label.toLowerCase();

                return (
                  <Paper
                    key={row.plantId}
                    ref={node => {
                      if (node) rowRefs.current.set(noteKey, node);
                      else rowRefs.current.delete(noteKey);
                    }}
                    p='md'
                    radius='lg'
                    bd='1px solid var(--garden-line)'
                    bg='var(--garden-surface)'
                  >
                    <Stack gap='sm'>
                      <Group justify='space-between' align='flex-start' gap='xs'>
                        <Box flex={1} miw={0}>
                          <Text fw={700}>{row.label}</Text>
                          {showLatin && <Text size='xs' c='dimmed' fs='italic'>{row.latinName}</Text>}
                        </Box>
                        <SegmentedControl
                          size='xs'
                          aria-label={`Status for ${row.label}`}
                          data={PLANT_STATE_OPTIONS}
                          value={row.state}
                          disabled={saving || unavailable}
                          onChange={value => updateExisting(row.plantId, { state: value })}
                        />
                      </Group>

                      <QuantityControls
                        label={row.label}
                        value={row.quantityInput}
                        disabled={saving || unavailable}
                        error={fieldErrors[`existing.${row.plantId}.quantity`]}
                        inputRef={node => {
                          if (node) quantityInputRefs.current.set(noteKey, node);
                          else quantityInputRefs.current.delete(noteKey);
                        }}
                        onChange={quantityInput => updateExisting(row.plantId, { quantityInput })}
                      />

                      <Text size='sm' c='dimmed'>
                        {quantityStatusLabel(row.quantityInput, baseline?.quantity)}
                      </Text>

                      {noteOpen
                        ? (
                          <Textarea
                            label={`Care note for ${row.label}`}
                            description='Garden-specific care note for this planting.'
                            autosize
                            minRows={2}
                            maxLength={row.notes === (baseline?.notes ?? '') ? undefined : MAX_PLANT_NOTES_LENGTH}
                            value={row.notes}
                            error={fieldErrors[`existing.${row.plantId}.notes`]}
                            onChange={event => updateExisting(row.plantId, { notes: event.currentTarget.value })}
                          />
                          )
                        : (
                          <Group>
                            <Button type='button' variant='subtle' size='compact-sm' onClick={() => toggleNote(noteKey)}>
                              Add care note
                            </Button>
                          </Group>
                          )}
                    </Stack>
                  </Paper>
                );
              })}

              {inventory.additions.map(entry => {
                const noteKey = `addition:${entry.key}`;
                const noteOpen = expandedNotes.has(noteKey);

                return (
                  <Paper
                    key={entry.key}
                    p='md'
                    radius='lg'
                    bd='1px solid var(--garden-line)'
                    bg='var(--garden-tint)'
                  >
                    <Stack gap='sm'>
                      <Group justify='space-between' align='flex-start' gap='xs'>
                        <Box flex={1} miw={0}>
                          <Group gap='xs'>
                            <Text fw={700}>{entry.label}</Text>
                            <Badge variant='light' color='leaf'>
                              {entry.newPlant ? 'New library entry' : 'Adding to garden'}
                            </Badge>
                          </Group>
                        </Box>
                        <Button
                          type='button'
                          variant='subtle'
                          color='red'
                          size='compact-sm'
                          leftSection={<Trash2 size={15} aria-hidden='true' />}
                          aria-label={`Remove ${entry.label}`}
                          onClick={() => removeAddition(entry.key)}
                        >
                          Remove
                        </Button>
                      </Group>

                      {explicitAdditionState
                        ? (
                          <Radio.Group
                            label={`Status for ${entry.label}`}
                            description='Choose whether this plant is currently growing or planned.'
                            required
                            value={entry.state}
                            error={fieldErrors[`additions.${entry.key}.state`]}
                            onChange={value => updateAddition(entry.key, { state: value })}
                          >
                            <Group mt='xs' gap='md'>
                              {PLANT_STATE_OPTIONS.map(option => (
                                <Radio key={option.value} value={option.value} label={option.label} disabled={saving || unavailable} />
                              ))}
                            </Group>
                          </Radio.Group>
                          )
                        : (
                          <Group>
                            <SegmentedControl
                              size='xs'
                              aria-label={`Status for ${entry.label}`}
                              data={PLANT_STATE_OPTIONS}
                              value={entry.state}
                              disabled={saving || unavailable}
                              onChange={value => updateAddition(entry.key, { state: value })}
                            />
                          </Group>
                          )}

                      <QuantityControls
                        label={entry.label}
                        value={entry.quantityInput}
                        disabled={saving || unavailable}
                        error={fieldErrors[`additions.${entry.key}.quantity`]}
                        inputRef={node => {
                          if (node) quantityInputRefs.current.set(noteKey, node);
                          else quantityInputRefs.current.delete(noteKey);
                        }}
                        onChange={quantityInput => updateAddition(entry.key, { quantityInput })}
                      />

                      <Text size='sm' c='dimmed'>
                        {quantityStatusLabel(entry.quantityInput, null, true)}
                      </Text>

                      {noteOpen
                        ? (
                          <Textarea
                            label={`Care note for ${entry.label}`}
                            description='Garden-specific care note for this planting.'
                            autosize
                            minRows={2}
                            maxLength={MAX_PLANT_NOTES_LENGTH}
                            value={entry.notes}
                            error={fieldErrors[`additions.${entry.key}.notes`]}
                            onChange={event => updateAddition(entry.key, { notes: event.currentTarget.value })}
                          />
                          )
                        : (
                          <Group>
                            <Button type='button' variant='subtle' size='compact-sm' onClick={() => toggleNote(noteKey)}>
                              Add care note
                            </Button>
                          </Group>
                          )}
                    </Stack>
                  </Paper>
                );
              })}

              <Paper p='md' radius='lg' bd='1px solid var(--garden-line)' bg='var(--garden-surface)'>
                <Stack gap='xs'>
                  <Title order={2} fz='1rem'>Add a plant from the Plant Library</Title>
                  {canAddPlants
                    ? (
                      <>
                        <Text size='sm' c='dimmed'>
                          Search the Plant Library to add a missing plant, or add a new library entry if it isn’t listed yet.
                        </Text>
                        <PlantPicker onSelect={handleAddPlant} disabled={saving || unavailable} saveLabel='plant inventory' />
                        {pickerNotice && <Text size='sm' role='status'>{pickerNotice}</Text>}
                      </>
                      )
                    : (
                      <Text size='sm' c='dimmed'>
                        Move this garden to Preparing on the Info tab before adding plants.
                      </Text>
                      )}
                </Stack>
              </Paper>
            </Stack>
          </Fieldset>

          <Group mt='auto' pos='sticky' bottom={0} bg='var(--garden-ground)' className={`${forms.actions} ${classes.editorActions}`}>
            <Button classNames={actionButtonClasses} type='submit' loading={saving} disabled={!dirty || unavailable || stale}>
              Save plant inventory
            </Button>
            {stale
              ? (
                <Button classNames={actionButtonClasses} component={Link} to={plantsTabPath} {...backOptions} variant='subtle'>
                  Back to plants and keep draft
                </Button>
                )
              : (
                <Button classNames={actionButtonClasses} type='button' variant='subtle' disabled={saving} onClick={cancel}>
                  {unavailable ? 'Back to plants' : 'Cancel'}
                </Button>
                )}
          </Group>
        </Stack>
      </form>
    </Container>
  );
}
