import { Link, useLocation, useNavigate } from 'react-router';
import { Alert, Anchor, Button, Container, Fieldset, Group, Paper, Stack, Text, Textarea, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDebouncedValue } from '@mantine/hooks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import { accountSignal } from 'src/auth-session';
import Api from 'src/Api';
import { cleanPlantValue, plantDisplayTitle } from 'src/plants';
import { normalizePlantSearch, plantFormValues, plantPayload, plantSaveErrors } from './admin-plants';
import { adminPlantOptions, plantSuggestionsOptions } from './plant-queries';
import AdminPlantPhotos from './AdminPlantPhotos';

function SimilarPlants ({ plant, name }) {
  const normalized = normalizePlantSearch(name);
  const [search] = useDebouncedValue(normalized, 300);
  const pageSize = plant ? 4 : 3;
  const enabled = search.length >= 2 && search === normalized && search !== cleanPlantValue(plant?.plantName);
  const query = useQuery({ ...plantSuggestionsOptions(search, pageSize), enabled });
  if (!enabled || !query.data) return null;
  const matches = query.data.filter(match => match.id !== plant?.id).slice(0, 3);
  if (!matches.length) return null;

  return (
    <Paper bg='var(--garden-tint)' p='sm' radius='md'>
      <Text size='sm' fw={600}>Similar plants in the library</Text>
      <Text size='sm'>Open a match in a new tab to check it. You can still save this plant.</Text>
      <Group gap='md' mt={4}>
        {matches.map(match => (
          <Anchor key={match.id} component={Link} to={'/admin/plants/' + match.id} target='_blank' rel='noopener' size='sm' underline='always'>
            {plantDisplayTitle(match)}
          </Anchor>
        ))}
      </Group>
    </Paper>
  );
}

export default function AdminPlantForm ({ plant }) {
  const { state } = useLocation();
  const plantListQueryString = typeof state?.plantListQueryString === 'string' ? state.plantListQueryString : '';
  const navigate = useNavigate();
  const client = useQueryClient();
  const form = useForm({
    initialValues: plantFormValues(plant),
    validate: { plantName: value => value.trim() ? null : 'Enter a plant name.' },
  });
  const save = useMutation({
    onMutate: () => accountSignal(client),
    retry: false,
    mutationFn: body => plant ? Api.adminPlants.update(plant.id, body) : Api.adminPlants.create(body),
    onSuccess: async ({ data }, _variables, account) => {
      // Public caches survive sign-out, so still invalidate them even when account.aborted is true.
      const publicQueries = [];
      if (plant) {
        publicQueries.push({ queryKey: ['plot-plant', data.id] });
        if (['plantName', 'commonName', 'latinName'].some(key => plant[key] !== data[key])) {
          publicQueries.push({ queryKey: ['plot'] }, { queryKey: ['plots', 'explore'] });
        }
      }
      const privateQueries = account.aborted
        ? []
        : [
            { queryKey: ['admin-plants', 'list'] },
            { queryKey: adminPlantOptions(data.id).queryKey },
            { queryKey: ['plant-directory'] },
          ];
      // Invalidation alone can reuse an in-flight first read from before the save.
      await Promise.all([...publicQueries, ...privateQueries].map(query => client.cancelQueries(query)));
      for (const query of publicQueries) client.invalidateQueries(query);
      if (account.aborted) return;
      for (const query of privateQueries) client.invalidateQueries(query);
      client.invalidateQueries({ queryKey: ['admin-plants', 'suggestions'], refetchType: 'none' });
    },
  });
  const payload = plantPayload(form.values, plant);
  const uploadsBlocked = form.values.photos.some(photo => !photo.id && !photo.upload);
  const disabled = save.isPending || uploadsBlocked || (plant && !Object.keys(payload).length);

  function submit () {
    if (disabled) return;
    // Keep cache seeding and navigation scoped to this mount so a save finishing
    // after sign-out or navigation cannot write private garden data back into cache.
    save.mutate(payload, {
      onError: error => form.setErrors(plantSaveErrors(error)),
      onSuccess: ({ data }, _variables, account) => {
        if (account.aborted) return;
        client.setQueryData(adminPlantOptions(data.id).queryKey, data);
        navigate('/admin/plants/' + data.id, {
          replace: true,
          state: { plantListQueryString, plantSaved: plant ? 'updated' : 'added' },
        });
      },
    });
  }

  const title = plant ? 'Edit plant' : 'Add plant';
  useHead({ title });
  const count = plant?.gardens?.length ?? 0;
  const cancelTo = plant ? '/admin/plants/' + plant.id : { pathname: '/admin/plants', search: plantListQueryString };
  return (
    <Container size='sm' pb='xl'>
      <Title>{title}</Title>
      <Text c='dimmed' size='sm'>
        {plant
          ? `Used in ${count} ${count === 1 ? 'garden' : 'gardens'}. Changes update the shared plant record. Garden plantings and care history stay the same.`
          : 'Only the plant name is required. You can add more details later.'}
      </Text>
      <Text mb='lg' mt={4} c='dimmed' size='sm'>
        Plant details and photos are publicly accessible through the API. Leave out private or garden-specific notes.
      </Text>
      <form onSubmit={form.onSubmit(submit, () => form.getInputNode('plantName')?.focus())} noValidate>
        <Fieldset variant='unstyled' disabled={save.isPending}>
          <Stack gap='lg'>
            <Paper withBorder radius='lg' p='md'>
              <Stack gap='sm'>
                <Title order={2} size='h3'>Identification</Title>
                <TextInput label='Plant name' required maxLength={200} {...form.getInputProps('plantName')} />
                <SimilarPlants plant={plant} name={form.values.plantName} />
                <TextInput label='Common name' maxLength={200} {...form.getInputProps('commonName')} />
                <TextInput label='Scientific name' maxLength={200} {...form.getInputProps('latinName')} />
              </Stack>
            </Paper>
            <Paper withBorder radius='lg' p='md'>
              <Stack gap='sm'>
                <Title order={2} size='h3'>Reference information</Title>
                <Textarea label='Characteristics' rows={3} maxLength={10000} {...form.getInputProps('characteristics')} />
                <Textarea label='General care instructions' rows={4} maxLength={10000} {...form.getInputProps('careInstructions')} />
              </Stack>
            </Paper>
            <AdminPlantPhotos form={form} disabled={save.isPending} />
            {form.errors._form && <Alert color='red' role='alert'>{form.errors._form}</Alert>}
            <Group>
              <Button radius='xl' type='submit' loading={save.isPending} disabled={disabled}>{plant ? 'Save changes' : 'Save plant'}</Button>
              <Button radius='xl' variant='default' type='button' onClick={() => navigate(cancelTo, { replace: true, state: { plantListQueryString } })}>Cancel</Button>
            </Group>
          </Stack>
        </Fieldset>
      </form>
    </Container>
  );
}
