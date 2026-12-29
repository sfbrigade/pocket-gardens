import { useEffect, useId, useMemo, useRef, useState } from 'react';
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
  Paper,
  Radio,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useDisclosure, useMounted } from '@mantine/hooks';
import { modals } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import Api from 'src/Api';
import { errorMessage } from 'src/api-error';
import { useAuthContext } from 'src/AuthContext';
import { accountSignal } from 'src/auth-session';
import { authPath } from 'src/LoginDestination';
import { gardenReturnOptions, plainLinkClick } from 'src/explore';
import {
  canAdministerPlots,
  isReservedPlotId,
  plotDisplayName,
  plotPlantsEditorOptions,
  publicPlotPath,
  syncPlotPlantCaches,
} from 'src/plots';
import { maxPlantQuantity } from 'src/Plots/plot-form';
import PageLoader from 'components/PageLoader';
import DraftRefreshGuard from 'components/DraftRefreshGuard';
import { GardenId, GardenStageBadge } from 'components/GardenIdentity';
import PlantPicker from 'src/Plots/PlantPicker';
import { UnavailableGarden } from 'src/Plots/PlotLoadStatus';
import {
  canAddPlantsForStage,
  createInventoryState,
  defaultAdditionStateForStage,
  diffInventory,
  hasInventoryChanges,
  MAX_PLANT_NOTES_LENGTH,
  parseQuantityInput,
  PLANT_STATE_OPTIONS,
  quantityStatusLabel,
  requiresExplicitAdditionState,
  stepQuantityInput,
  validateInventory,
} from 'src/Plots/plot-plants-edit';
import actionButtonClasses from 'src/GardenFormButton.module.css';
import forms from 'src/GardenForms.module.css';

function QuantityControls ({ label, value, disabled, error, inputRef, onChange }) {
  const parsed = parseQuantityInput(value);
  const decreaseDisabled = disabled || !parsed.valid || parsed.value == null || parsed.value <= 0;
  const increaseDisabled = disabled || !parsed.valid || (parsed.value != null && parsed.value >= maxPlantQuantity);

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
        {/* Preserve invalid pasted quantities for correction instead of stripping digits or clamping on blur. */}
        <TextInput
          ref={inputRef}
          w={120}
          aria-label={`Quantity for ${label}`}
          placeholder='Unknown'
          inputMode='numeric'
          disabled={disabled}
          value={value}
          error={Boolean(error)}
          onChange={event => onChange(event.currentTarget.value)}
          onKeyDown={event => {
            if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
            event.preventDefault();
            onChange(stepQuantityInput(value, event.key === 'ArrowUp' ? 1 : -1));
          }}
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

function InventoryRow ({ row, baseline, focused, disabled, requireState, errors, inputRef, onChange, onRemove }) {
  const adding = Boolean(row.key);
  const [noteOpen, { toggle }] = useDisclosure(Boolean(row.notes || focused));
  const prefix = adding ? `additions.${row.key}` : `existing.${row.plantId}`;
  const noteError = errors[`${prefix}.notes`];
  const showLatin = row.latinName && row.latinName.toLowerCase() !== row.label.toLowerCase();
  return (
    <Paper p='md' radius='lg' bd='1px solid var(--garden-line)' bg={adding ? 'var(--garden-tint)' : 'var(--garden-surface)'} className={forms.wrap}>
      <Stack gap='sm'>
        <Group justify='space-between' align='flex-start' gap='xs'>
          <Box flex={1} miw={0}>
            <Text fw={700}>{row.label}</Text>
            {showLatin && <Text size='xs' c='dimmed' fs='italic'>{row.latinName}</Text>}
            {adding && <Badge variant='light' color='leaf'>{row.newPlant ? 'New library entry' : 'Adding to garden'}</Badge>}
          </Box>
          {adding && (
            <Button
              type='button' variant='subtle' color='red' leftSection={<Trash2 size={15} aria-hidden='true' />}
              aria-label={`Remove ${row.label}`} onClick={() => onRemove(row.key)}
            >
              Remove
            </Button>
          )}
        </Group>
        {adding && requireState
          ? (
              <Radio.Group
                label={`Status for ${row.label}`} required value={row.state}
                error={errors[`${prefix}.state`]} onChange={value => onChange('state', value)}
              >
                <Group gap='md'>
                  {PLANT_STATE_OPTIONS.map(option => <Radio key={option.value} {...option} disabled={disabled} />)}
                </Group>
              </Radio.Group>
            )
          : (
              <SegmentedControl
                aria-label={`Status for ${row.label}`} data={PLANT_STATE_OPTIONS}
                value={row.state} disabled={disabled} onChange={value => onChange('state', value)}
              />
            )}
        <QuantityControls
          label={row.label}
          value={row.quantityInput}
          disabled={disabled}
          error={errors[`${prefix}.quantity`]}
          inputRef={inputRef}
          onChange={value => onChange('quantityInput', value)}
        />
        <Text size='sm' c='dimmed'>{quantityStatusLabel(row.quantityInput, baseline?.quantity, adding)}</Text>
        <Button type='button' variant='subtle' aria-expanded={noteOpen || !!noteError} disabled={!!noteError} onClick={toggle}>
          {noteOpen || noteError ? 'Hide care note' : row.notes ? 'Show care note' : 'Add care note'}
        </Button>
        {(noteOpen || noteError) && (
          <Textarea
            label={`Care note for ${row.label}`}
            description='Visible on the public garden page.'
            autosize
            minRows={2}
            maxLength={MAX_PLANT_NOTES_LENGTH}
            value={row.notes}
            error={noteError}
            onChange={event => onChange('notes', event.currentTarget.value)}
          />
        )}
      </Stack>
    </Paper>
  );
}

function InventoryHeader ({ plot }) {
  return (
    <>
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
    </>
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
  const reserved = isReservedPlotId(plotId) || plotId.toLowerCase() === 'new';
  const isStaff = !isPending && canAdministerPlots(user);
  const garden = useQuery({
    ...plotPlantsEditorOptions(plotId, isStaff ? user.id : undefined),
    enabled: mounted && isStaff && !reserved,
  });

  if (reserved) return <Container py='md'><UnavailableGarden>Garden not found.</UnavailableGarden></Container>;
  if (!mounted || isPending || (isStaff && garden.isPending && !garden.isPaused)) {
    return <PageLoader label='Loading plant inventory editor' />;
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
  const denied = [401, 403, 404].includes(garden.error?.status);
  if (!garden.data || denied) {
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
            {!denied && (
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
          <InventoryHeader plot={plot} />
          <Alert color='yellow' role='status'>Archived gardens are read-only and cannot be edited.</Alert>
          <Group>
            <Button component={Link} to={publicPlotPath(plot.id, 'plants')} {...backOptions} variant='subtle'>Back to plants</Button>
          </Group>
        </Stack>
      </Container>
    );
  }

  return (
    <PlotPlantsFields
      key={`${user.id}:${plot.id}:${garden.dataUpdatedAt}`}
      plot={plot}
      routeId={plotId}
      accountId={user.id}
      reloading={garden.isFetching}
      reloadFailed={garden.isRefetchError}
      onReload={() => garden.refetch()}
    />
  );
}

function PlotPlantsFields ({ plot, routeId, accountId, reloading, reloadFailed, onReload }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { state: navState } = useLocation();
  const [searchParams] = useSearchParams();
  const focusedPlantId = searchParams.get('plant');
  const modalId = useId();
  const backOptions = gardenReturnOptions(navState, { replace: true });
  const returnToDetail = navState?.returnToPlantDetail && plot.plants.some(row => row.plantId === focusedPlantId);
  const backPath = returnToDetail
    ? `${publicPlotPath(routeId)}/plants/${encodeURIComponent(focusedPlantId)}`
    : publicPlotPath(plot.id, 'plants');

  const baselinePlants = plot.plants;
  const baselineById = useMemo(() => new Map(baselinePlants.map(plant => [plant.plantId, plant])), [baselinePlants]);
  const [inventory, setInventory] = useState(() => createInventoryState(baselinePlants));
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [pickerNotice, setPickerNotice] = useState('');

  const quantityInputRefs = useRef(new Map());
  const errorRef = useRef(null);
  useEffect(() => {
    if (!focusedPlantId) return;
    quantityInputRefs.current.get(focusedPlantId)?.scrollIntoView?.({ block: 'center' });
  }, [focusedPlantId]);

  const mutation = useMutation({
    onMutate: () => ({ signal: accountSignal(client), accountId }),
    mutationFn: payload => Api.plots.updatePlants(plot.id, payload),
    onSuccess: async ({ data }, payload, { signal, accountId: mutAccountId }) => {
      if (signal.aborted) return;
      await syncPlotPlantCaches(client, data, {
        routeId,
        accountId: mutAccountId,
        signal,
        previousPlants: baselinePlants,
        createdNewPlant: Boolean(payload.expectedPlantIds),
      });
    },
  });

  useEffect(() => () => modals.close(modalId), [modalId]);

  const saving = mutation.isPending || reloading;
  useEffect(() => {
    if (mutation.error || formError) errorRef.current?.scrollIntoView?.({ block: 'center' });
  }, [mutation.error, formError]);
  const status = mutation.error?.status;
  const archived = mutation.error?.code === 'ARCHIVED';
  const unavailable = archived || status === 401 || status === 403 || status === 404;
  const stale = !archived && status === 409;
  const dirty = useMemo(() => hasInventoryChanges(inventory, baselinePlants), [inventory, baselinePlants]);

  function updateRow (row, field, value) {
    const scope = row.key ? 'additions' : 'existing';
    const id = row.key ?? row.plantId;
    setInventory(current => ({
      ...current,
      [scope]: current[scope].map(item => (item.key ?? item.plantId) === id ? { ...item, [field]: value } : item),
    }));
    const key = `${scope}.${id}.${field === 'quantityInput' ? 'quantity' : field}`;
    if (fieldErrors[key]) setFieldErrors(current => ({ ...current, [key]: undefined }));
    setFormError('');
  }

  function removeAddition (key) {
    setInventory(current => ({
      ...current,
      additions: current.additions.filter(entry => entry.key !== key),
    }));
    setFormError('');
    setPickerNotice('');
  }

  function handleAddPlant (plant) {
    const duplicate = [...inventory.existing, ...inventory.additions].find(row => plant.plantId
      ? row.plantId === plant.plantId
      : row.newPlant && JSON.stringify(row.newPlant) === JSON.stringify(plant.newPlant));
    if (duplicate) {
      setPickerNotice(`${duplicate.label} is already in this garden’s inventory. Adjust its quantity above.`);
      const input = quantityInputRefs.current.get(duplicate.key ?? duplicate.plantId);
      input?.scrollIntoView?.({ block: 'center' });
      input?.focus();
      return;
    }

    setPickerNotice('');
    setInventory(current => ({
      ...current,
      additions: [
        ...current.additions,
        {
          key: crypto.randomUUID(),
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
    if (saving || unavailable || stale) return;
    const validation = validateInventory(inventory, baselinePlants, plot.stage);
    if (!validation.valid) {
      setFieldErrors(validation.fieldErrors);
      setFormError(validation.formError);
      const firstError = Object.keys(validation.fieldErrors)[0];
      if (firstError) quantityInputRefs.current.get(firstError.split('.')[1])?.scrollIntoView?.({ block: 'center' });
      return;
    }
    if (!dirty) return;
    setFieldErrors({});
    setFormError('');

    mutation.mutate(diffInventory(inventory, baselinePlants, plot.stage), {
      onSuccess: (_response, _variables, { signal }) => {
        if (signal.aborted) return;
        navigate(backPath, {
          ...backOptions,
          state: { ...backOptions.state, plantsEdited: true },
        });
      },
    });
  }

  function leave (to, options) {
    if (!dirty || unavailable) {
      navigate(to, options);
      return;
    }
    modals.openConfirmModal({
      modalId,
      title: 'Discard your plant inventory changes?',
      labels: { confirm: 'Discard changes', cancel: 'Keep editing' },
      onConfirm: () => navigate(to, options),
    });
  }

  const canAddPlants = canAddPlantsForStage(plot.stage);
  const explicitAdditionState = requiresExplicitAdditionState(plot.stage);
  const canAddUpdate = ['potential', 'preparing', 'active', 'paused'].includes(plot.stage);
  const updatePath = `${publicPlotPath(plot.id)}/updates/new`;
  const updateOptions = gardenReturnOptions(navState);
  const saveError = formError || (mutation.isError && !stale && ({
    401: 'Sign in again to continue editing.',
    403: 'Only staff can edit a garden’s plant inventory.',
    404: 'This garden is no longer available.',
  }[status] || errorMessage(mutation.error, 'Unable to save plant inventory. Try again.')));

  return (
    <Container size='sm' py='md' data-garden-form className={`${forms.form} ${forms.editor}`}>
      {dirty && !mutation.isSuccess && <DraftRefreshGuard />}
      <form onSubmit={handleSubmit} noValidate>
        <Stack flex={1} gap='md'>
          <InventoryHeader plot={plot} />

          <Alert color='leaf' variant='light'>
            <Text size='sm'>Update what is growing or planned here. These changes won’t affect garden history.</Text>
            {canAddUpdate && (
              <Text size='sm' mt={6}>
                Recording something that happened during a visit?{' '}
                <Anchor
                  component={Link}
                  to={updatePath}
                  {...updateOptions}
                  fw={600}
                  onClick={event => {
                    if (!dirty || unavailable || !plainLinkClick(event)) return;
                    event.preventDefault();
                    leave(updatePath, updateOptions);
                  }}
                >
                  Add a garden update.
                </Anchor>
              </Text>
            )}
          </Alert>

          {saveError && <Alert ref={errorRef} color='red' role='alert'>{saveError}</Alert>}

          {stale && (
            <Alert ref={errorRef} color='yellow' title='Inventory changed on the server' role='alert'>
              <Text size='sm'>Reload the latest inventory before reapplying your changes.</Text>
              {reloadFailed && <Text size='sm' mt={4}>Unable to reload. Check your connection and try again.</Text>}
              <Group mt='xs'>
                <Button type='button' size='sm' variant='default' loading={reloading} onClick={onReload}>Reload latest inventory</Button>
              </Group>
            </Alert>
          )}

          <Fieldset variant='unstyled' disabled={saving || unavailable}>
            <Stack gap='md'>
              {inventory.existing.length === 0 && inventory.additions.length === 0 && (
                <Text c='dimmed'>No planned or current plants recorded yet.</Text>
              )}

              {[...inventory.existing, ...inventory.additions].map(row => {
                const id = row.key ?? row.plantId;
                return (
                  <InventoryRow
                    key={id}
                    row={row}
                    baseline={baselineById.get(row.plantId)}
                    focused={row.plantId === focusedPlantId}
                    disabled={saving || unavailable}
                    requireState={explicitAdditionState}
                    errors={fieldErrors}
                    inputRef={node => {
                      if (node) quantityInputRefs.current.set(id, node);
                      else quantityInputRefs.current.delete(id);
                    }}
                    onChange={(field, value) => updateRow(row, field, value)}
                    onRemove={removeAddition}
                  />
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

          <Group mt='auto' pos='sticky' bottom={0} bg='var(--garden-ground)' className={`${forms.actions} ${forms.editorActions}`}>
            <Button classNames={actionButtonClasses} type='submit' loading={saving} disabled={!dirty || unavailable || stale}>
              Save plant inventory
            </Button>
            <Button classNames={actionButtonClasses} type='button' variant='subtle' disabled={saving} onClick={() => leave(backPath, backOptions)}>
              {unavailable ? 'Back to plants' : 'Cancel'}
            </Button>
          </Group>
        </Stack>
      </form>
    </Container>
  );
}
