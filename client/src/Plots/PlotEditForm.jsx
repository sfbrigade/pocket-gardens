import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Accordion, Alert, Button, Container, Fieldset, Group, List, Loader, Paper, Select, Stack, Text, Textarea, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMounted } from '@mantine/hooks';
import { modals } from '@mantine/modals';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import Api from 'src/Api';
import { accountSignal } from 'src/auth-session';
import { useAuthContext } from 'src/AuthContext';
import DraftRefreshGuard from 'components/DraftRefreshGuard';
import { GardenId } from 'components/GardenIdentity';
import { authPath } from 'src/LoginDestination';
import { gardenReturnOptions } from 'src/explore';
import { cacheUpdatedPlot, canAdministerPlots, canContributeToPlots, plotDisplayName, plotEditorOptions, plotPermissionLabels, publicPlotPath } from 'src/plots';
import { permissions } from './plot-form';
import actionButtonClasses from 'src/GardenFormButton.module.css';
import forms from 'src/GardenForms.module.css';
import classes from './PlotEditForm.module.css';

const editorSections = [
  {
    id: 'identity',
    label: 'Location and identification',
    fields: {
      'Pocket Garden Name': 'Garden title',
      'Location Description': 'Where exactly is it?',
    },
  },
  {
    id: 'permission',
    label: 'Permission',
    fields: {
      permissionStatus: 'Permission',
      permissionAdditionalNote: 'Additional permission note',
      staffPermissionNotes: 'Staff-only permission notes',
    },
  },
  { id: 'care', label: 'Care note', fields: { gardenCareNote: 'Garden care note' } },
  { id: 'conditions', label: 'Garden information', fields: { environmentalNotes: 'Environmental notes' } },
];
const fieldLabels = Object.assign({}, ...editorSections.map(({ fields }) => fields));
const publicFields = Object.keys(fieldLabels).filter((field) => field !== 'staffPermissionNotes');

function editorField (field, form) {
  const props = { label: fieldLabels[field], ...form.getInputProps(field) };
  if (field === 'Pocket Garden Name') return <TextInput key={field} {...props} />;
  if (field === 'permissionStatus') return <Select key={field} {...props} value={form.values[field] || null} data={permissions} allowDeselect={false} />;
  return (
    <Textarea
      key={field} {...props} autosize minRows={2}
      description={field === 'Location Description' ? undefined : field === 'staffPermissionNotes' ? 'Visible to verified administrators. Unsaved text stays in this form.' : 'Visible on the public garden page.'}
    />
  );
}

function sectionSummary (section, values) {
  return section.fields.flatMap((field) => {
    if (field === 'staffPermissionNotes') return [];
    const value = values[field]?.trim();
    return value ? [field === 'permissionStatus' ? plotPermissionLabels[value] ?? value : value] : [];
  }).join(' · ');
}

function changedFields (values, baseline) {
  return Object.fromEntries(Object.keys(baseline).flatMap((field) => {
    const value = values[field].trim();
    return value === baseline[field].trim() ? [] : [[field, value]];
  }));
}

function readDraft (key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function publicFieldValues (values) {
  return Object.fromEntries(publicFields.filter((field) => typeof values?.[field] === 'string').map((field) => [field, values[field]]));
}

function parseDraft (snapshot) {
  try {
    const stored = JSON.parse(snapshot);
    return { changes: publicFieldValues(stored?.changes ?? stored), baseline: publicFieldValues(stored?.baseline) };
  } catch {
    return { changes: {}, baseline: {} };
  }
}

export default function PlotEditForm () {
  useHead({ title: 'Edit garden details' });
  const mounted = useMounted();
  const { user, isPending, profileError, refetchProfile } = useAuthContext();
  const { plotId } = useParams();
  const location = useLocation();
  const backPath = publicPlotPath(plotId, location.state?.gardenTab);
  const canEdit = !isPending && canContributeToPlots(user);
  const isStaff = canAdministerPlots(user);
  const garden = useQuery({
    ...plotEditorOptions(plotId, canEdit ? user.id : undefined, isStaff),
    enabled: mounted && canEdit,
  });

  if (!mounted || isPending || (canEdit && garden.isPending && !garden.isPaused)) {
    return <Container py='md'><Loader aria-label='Loading garden editor' /></Container>;
  }
  if (profileError && !user) {
    return <Container py='md'><Alert color='red'>Unable to check garden editing access. <Button onClick={() => refetchProfile()}>Try again</Button></Alert></Container>;
  }
  if (canEdit && garden.data && garden.error?.code !== 'ARCHIVED') {
    const storageKey = `pocket-gardens:plot-edit:v1:${user.id}:${garden.data.id}`;
    return <GardenDetailsDraft key={`${user.id}:${plotId}:${isStaff}`} plot={garden.data} routeId={plotId} storageKey={storageKey} />;
  }

  const message = {
    401: 'Sign in again to edit garden details.',
    403: 'You can edit gardens and notes you submitted. Staff can edit any garden that hasn’t been archived.',
    404: 'Garden not found.',
    409: garden.error?.message,
  }[garden.error?.status];
  return (
    <Container py='md'>
      <Stack>
        <Alert color={canEdit ? 'red' : undefined}>{canEdit ? message || 'Unable to load garden details.' : 'A verified account is required to edit garden details.'}</Alert>
        <Group>
          {!user && <Button component={Link} to={authPath('/login', location)}>Sign in</Button>}
          {canEdit && !message && <Button loading={garden.isFetching} onClick={() => garden.refetch()}>Try again</Button>}
          <Button component={Link} to={backPath} {...gardenReturnOptions(location.state)} variant='subtle'>Back to garden</Button>
        </Group>
      </Stack>
    </Container>
  );
}

function GardenDetailsDraft ({ plot, routeId, storageKey }) {
  const mutationKey = ['plot-edit', storageKey];
  const saves = useMutationState({
    filters: { mutationKey, exact: true },
    select: ({ mutationId, state }) => ({ id: mutationId, status: state.status, changes: state.variables?.changes }),
  });
  const latestSave = saves.at(-1);
  const [priorSaveId] = useState(() => latestSave?.status === 'pending' ? latestSave.id : null);
  const priorSave = saves.find(({ id }) => id === priorSaveId);
  if (priorSave?.status === 'pending') return <Container py='md'><Loader aria-label='Finishing garden save' /></Container>;

  // A reopened editor may have read the garden before its previous save completed.
  const savedFields = priorSave?.status === 'success' ? priorSave.changes : {};
  return <GardenDetailsFields plot={{ ...plot, ...savedFields }} routeId={routeId} storageKey={storageKey} mutationKey={mutationKey} />;
}

function GardenDetailsFields ({ plot, routeId, storageKey, mutationKey }) {
  const client = useQueryClient();
  const { user } = useAuthContext();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [searchParams] = useSearchParams();
  const backOptions = gardenReturnOptions(state, { replace: true });
  const modalId = useId();
  const summaryId = useId();
  const backPath = publicPlotPath(plot.id, state?.gardenTab);
  const [baseline] = useState(() => Object.fromEntries(plot.editableFields.map((field) => [field, plot[field] ?? ''])));
  const sections = editorSections.map((section) => ({
    ...section,
    fields: Object.keys(section.fields).filter((field) => Object.hasOwn(baseline, field)),
  })).filter(({ fields }) => fields.length > 0);
  const requestedSection = searchParams.get('section');
  const requestedSectionRef = useRef(null);
  const [expanded, setExpanded] = useState(() => {
    if (sections.some(({ id }) => id === requestedSection)) return [requestedSection];
    return sections.length === 1 ? [sections[0].id] : [];
  });
  useEffect(() => {
    requestedSectionRef.current?.scrollIntoView?.({ block: 'center' });
  }, [requestedSection]);

  function revealErrors (errors) {
    const affected = sections.filter(({ fields }) => fields.some((field) => Object.hasOwn(errors, field)));
    if (affected.length) setExpanded((opened) => [...new Set([...opened, ...affected.map(({ id }) => id)])]);
  }
  const [draft] = useState(() => {
    const snapshot = readDraft(storageKey);
    const stored = parseDraft(snapshot);
    const changes = changedFields({ ...baseline, ...stored.changes }, baseline);
    return { snapshot, baseline: stored.baseline, values: { ...baseline, ...changes } };
  });
  const [storageFailed, setStorageFailed] = useState(false);
  const persistDraft = useCallback((values) => {
    const changes = publicFieldValues(changedFields(values, baseline));
    try {
      if (Object.keys(changes).length) {
        const original = Object.fromEntries(Object.keys(changes).map((field) => [field, draft.baseline[field] ?? baseline[field].trim()]));
        window.sessionStorage.setItem(storageKey, JSON.stringify({ changes, baseline: original }));
      } else window.sessionStorage.removeItem(storageKey);
      setStorageFailed(false);
    } catch {
      setStorageFailed(true);
    }
  }, [baseline, draft, storageKey]);
  useEffect(() => {
    // A lost response or another save may have already applied some of the draft.
    if (draft.snapshot !== null && readDraft(storageKey) === draft.snapshot) persistDraft(draft.values);
  }, [draft, persistDraft, storageKey]);
  const form = useForm({
    initialValues: draft.values,
    validate: (values) => baseline['Location Description']?.trim() && !values['Location Description'].trim()
      ? { 'Location Description': 'Describe exactly where the garden is.' }
      : {},
    onValuesChange: persistDraft,
  });
  const mutation = useMutation({
    mutationKey,
    onMutate: () => ({ signal: accountSignal(client), accountId: user.id }),
    mutationFn: ({ changes }) => Api.plots.update(plot.id, changes, Object.fromEntries(Object.keys(changes).map((field) => [field, plot[field] ?? null]))),
    onSuccess: async ({ data }, { changes, snapshot }, { signal, accountId }) => {
      if (signal.aborted) return;
      try {
        if (snapshot !== null && readDraft(storageKey) === snapshot) window.sessionStorage.removeItem(storageKey);
      } catch { /* Saving is independent of browser storage. */ }
      const changedPublicFields = Object.keys(publicFieldValues(changes));
      if (changedPublicFields.length) await cacheUpdatedPlot(client, data, changedPublicFields, routeId, accountId, signal);
      client.invalidateQueries({ queryKey: ['plot-edit-access', plot.id] });
    },
  });
  useEffect(() => () => modals.close(modalId), [modalId]);
  const saving = mutation.isPending;
  const changed = Object.keys(changedFields(form.values, baseline));
  const dirty = changed.length > 0;
  const conflicts = changed.filter((field) => Object.hasOwn(draft.baseline, field) && draft.baseline[field] !== baseline[field].trim());
  const status = mutation.error?.status;
  const archived = mutation.error?.code === 'ARCHIVED';
  const unavailable = archived || status === 401 || status === 403 || status === 404;
  const stale = !archived && status === 409;

  function save (values) {
    if (client.isMutating({ mutationKey, exact: true }) || unavailable || stale) return;
    const changes = changedFields(values, baseline);
    if (!Object.keys(changes).length) return;
    mutation.mutate({ changes, snapshot: readDraft(storageKey) }, {
      onSuccess: () => navigate(backPath, { ...backOptions, state: { ...backOptions.state, edited: true } }),
      onError: (error) => {
        if (error.status === 422) {
          const errors = error.issues;
          if (Array.isArray(errors)) {
            const fieldErrors = Object.fromEntries(errors.filter((issue) => Object.hasOwn(fieldLabels, issue?.path)).map(({ path, message }) => [path, message]));
            form.setErrors(fieldErrors);
            revealErrors(fieldErrors);
          }
        }
      },
    });
  }

  function cancel () {
    if (!dirty || unavailable) { navigate(backPath, backOptions); return; }
    modals.openConfirmModal({
      modalId,
      title: 'Discard your changes to this garden?',
      labels: { confirm: 'Discard changes', cancel: 'Keep editing' },
      onConfirm: () => {
        form.setValues(baseline);
        navigate(backPath, backOptions);
      },
    });
  }

  const errorMessage = {
    401: 'Sign in again to continue editing.',
    403: 'You no longer have access to edit this garden.',
    404: 'This garden is no longer available.',
    409: archived ? mutation.error.message : 'The garden details changed while you were editing.',
    422: 'Check the garden details and try again.',
  }[status] || 'Unable to save garden details. Try again.';

  return (
    <Container size='sm' py='md' data-garden-form className={`${forms.form} ${classes.editor}`}>
      {dirty && !mutation.isSuccess && <DraftRefreshGuard />}
      <form onSubmit={form.onSubmit(save, revealErrors)}>
        <Stack flex={1}>
          <Title order={1}>Edit garden details</Title>
          <Paper p={14} radius='lg' bd='1px solid var(--garden-line)' bg='var(--garden-tint)' miw={0} className={forms.wrap}>
            <Text fw={700}>{plotDisplayName(plot)}</Text>
            <GardenId>{plot.displayId}</GardenId>
          </Paper>
          {storageFailed && <Alert color='yellow' role='status'>This browser could not store your changes for later.</Alert>}
          {mutation.isError && <Alert color='red' role='alert'>{errorMessage}</Alert>}
          {stale && <Alert>Reopen the editor to compare your public draft with the latest values.{changed.includes('staffPermissionNotes') && ' Unsaved staff notes stay in this form until you leave.'}</Alert>}
          {conflicts.length > 0 && (
            <Alert color='yellow' title='Saved details changed' role='alert'>
              Review these saved values before replacing them with your draft.
              <List size='sm'>
                {conflicts.map((field) => (
                  <List.Item key={field}><strong>{fieldLabels[field]}</strong> — {(field === 'permissionStatus' ? plotPermissionLabels[baseline[field]] : baseline[field].trim()) || '(blank)'}</List.Item>
                ))}
              </List>
            </Alert>
          )}
          <Fieldset variant='unstyled' disabled={saving || unavailable}>
            <Accordion variant='contained' radius='lg' multiple value={expanded} onChange={setExpanded} classNames={{ root: classes.editorSections, item: classes.item, control: classes.control }}>
              {sections.map((section) => {
                const summary = !expanded.includes(section.id) && sectionSummary(section, form.values);
                const descriptionId = summary ? `${summaryId}-${section.id}` : undefined;
                return (
                  <Accordion.Item key={section.id} value={section.id} ref={section.id === requestedSection ? requestedSectionRef : undefined}>
                    <Accordion.Control aria-label={section.label} aria-describedby={descriptionId}>
                      <Text span fw={700}>{section.label}</Text>
                      {summary && <Text span id={descriptionId} size='sm' c='dimmed' lineClamp={2}>{summary}</Text>}
                    </Accordion.Control>
                    <Accordion.Panel>
                      <Stack>{section.fields.map((field) => editorField(field, form))}</Stack>
                    </Accordion.Panel>
                  </Accordion.Item>
                );
              })}
            </Accordion>
          </Fieldset>
          <Group mt='auto' pos='sticky' bottom={0} bg='var(--garden-ground)' className={`${forms.actions} ${classes.editorActions}`}>
            <Button classNames={actionButtonClasses} type='submit' loading={saving} disabled={!dirty || unavailable || stale}>Save garden details</Button>
            {stale
              ? <Button classNames={actionButtonClasses} component={Link} to={backPath} {...backOptions} variant='subtle'>Return to garden and keep public draft</Button>
              : <Button classNames={actionButtonClasses} type='button' variant='subtle' disabled={saving} onClick={cancel}>{unavailable ? 'Back to garden' : 'Cancel'}</Button>}
          </Group>
        </Stack>
      </form>
    </Container>
  );
}
