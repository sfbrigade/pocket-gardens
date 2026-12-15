import { Link, useLocation, useNavigate } from 'react-router';
import { Alert, Anchor, Button, Container, Fieldset, Group, Paper, Stack, Text, Textarea, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDebouncedValue } from '@mantine/hooks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Head } from '@unhead/react';

import Api from 'src/Api';
import { cleanPlantValue, plantDisplayTitle, plantFormValues, plantPayload, plantSaveErrors } from './admin-plants';
import AdminPlantPhotos from './AdminPlantPhotos';

function SimilarPlants ({ plant, name }) {
  const [search] = useDebouncedValue(name.trim(), 300);
  const pageSize = plant ? 4 : 3;
  const enabled = search.length >= 2 && search === name.trim() && search !== cleanPlantValue(plant?.plantName);
  const query = useQuery({
    queryKey: ['admin-plants', 'suggestions', search, pageSize],
    enabled,
    retry: false,
    queryFn: ({ signal }) => Api.adminPlants.index({ search, pageSize }, signal).then(({ data }) => data),
  });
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
    networkMode: 'always',
    retry: false,
    mutationFn: body => plant ? Api.adminPlants.update(plant.id, body) : Api.adminPlants.create(body),
    onSuccess: ({ data }) => {
      client.invalidateQueries({ queryKey: ['admin-plants', 'list'] });
      client.invalidateQueries({ queryKey: ['admin-plants', 'detail', data.id] });
      client.invalidateQueries({ queryKey: ['admin-plants', 'suggestions'], refetchType: 'none' });
      client.invalidateQueries({ queryKey: ['plant-directory'] });
    },
  });
  const payload = plantPayload(form.values, plant);
  const uploadsBlocked = form.values.photos.some(photo => !photo.id && !photo.upload);
  const disabled = save.isPending || uploadsBlocked || (plant && !Object.keys(payload).length);

  function submit () {
    if (disabled) return;
    // Per-call callbacks only run while this editor is mounted. A late save
    // must not restore private garden data after the user has signed out.
    save.mutate(payload, {
      onError: error => form.setErrors(plantSaveErrors(error)),
      onSuccess: ({ data }) => {
        const { id, createdAt, plantName, commonName, latinName, characteristics, careInstructions, photos } = data;
        client.setQueryData(['admin-plants', 'detail', id], {
          id,
          createdAt,
          plantName,
          commonName,
          latinName,
          characteristics,
          careInstructions,
          photos,
          gardens: plant?.gardens ?? [],
        });
        navigate('/admin/plants/' + id, {
          replace: true,
          state: { plantListQueryString, plantSaved: plant ? 'updated' : 'added' },
        });
      },
    });
  }

  const title = plant ? 'Edit plant' : 'Add plant';
  const count = plant?.gardens?.length ?? 0;
  const cancelTo = plant ? '/admin/plants/' + plant.id : { pathname: '/admin/plants', search: plantListQueryString };
  return (
    <Container size='sm' pb='xl'>
      <Head><title>{title}</title></Head>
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
            <AdminPlantPhotos
              photos={form.values.photos}
              onChange={update => form.setFieldValue('photos', update)}
              disabled={save.isPending}
              error={form.errors.photos}
            />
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
