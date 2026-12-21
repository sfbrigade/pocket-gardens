import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Alert, Anchor, Button, Container, Fieldset, Group, Loader, Stack, Text, Textarea, TextInput, Title } from '@mantine/core';
import { isEmail, useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import Api from 'src/Api';

function AdminPersonEditForm () {
  useHead({ title: 'Edit Person' });
  const { id } = useParams();
  const { state } = useLocation();
  const peopleListState = state?.peopleListQueryString
    ? { peopleListQueryString: state.peopleListQueryString }
    : undefined;

  const query = useQuery({
    queryKey: ['people', id],
    queryFn: async () => {
      const response = await Api.people.get(id);
      return response.data;
    },
  });

  if (query.isPending) {
    return (
      <Container>
        <Loader aria-label='Loading person' />
      </Container>
    );
  }

  if (query.isError && !query.data) {
    return (
      <Container>
        <Alert color='red' title='Unable to load person'>
          <Button variant='subtle' onClick={() => query.refetch()}>
            Try again
          </Button>
        </Alert>
        <Anchor
          component={Link}
          to={{
            pathname: '/admin/people',
            search: state?.peopleListQueryString ?? '',
          }}
        >
          Back to People
        </Anchor>
      </Container>
    );
  }

  return <PersonEditor key={id} id={id} person={query.data} peopleListState={peopleListState} />;
}

function PersonEditor ({ id, person, peopleListState }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const form = useForm({
    mode: 'uncontrolled',
    initialValues: {
      firstName: person.firstName ?? '',
      lastName: person.lastName ?? '',
      email: person.email ?? '',
      phone: person.phone ?? '',
      homeZipCode: person.homeZipCode ?? '',
      participationAreas: person.participationAreas ?? '',
    },
    validate: {
      firstName: value => value.trim() ? null : 'Enter a first name.',
      email: value => value.trim() ? isEmail('Enter a valid email address.')(value.trim()) : null,
      homeZipCode: value => !value.trim() || /^\d{5}$/.test(value.trim()) ? null : 'Enter a valid ZIP code.',
      _form: (_, { email, phone }) => email.trim() || phone.trim() ? null : 'Enter an email address or phone number.',
    },
  });

  const onSubmitMutation = useMutation({
    mutationFn: (values) => Api.people.update(id, values),
    onMutate: () => {
      return queryClient.getQueryCache().find({
        queryKey: ['people', id],
        exact: true,
      });
    },
    onSuccess: async (response, values, originalQuery) => {
      const queryKey = ['people', id];
      const queryCache = queryClient.getQueryCache();

      if (originalQuery && queryCache.find({ queryKey, exact: true }) === originalQuery) {
        await queryClient.cancelQueries({ queryKey, exact: true });

        if (queryCache.find({ queryKey, exact: true }) === originalQuery) {
          queryClient.setQueryData(queryKey, response.data);
        }
      }

      queryClient.invalidateQueries({
        queryKey: ['people'],
        predicate: ({ queryKey }) => queryKey.length !== 2 || queryKey[1] !== id,
      });
    },
  });

  function handleSubmit (values) {
    const data = {};
    const originalValues = form.getInitialValues();

    for (const field of Object.keys(originalValues)) {
      if (values[field].trim() !== originalValues[field].trim()) {
        data[field] = values[field].trim() || null;
      }
    }

    if (Object.keys(data).length === 0) {
      navigate(`/admin/people/${id}`, { state: peopleListState });
      return;
    }

    onSubmitMutation.mutate(data, {
      onSuccess: () => navigate(`/admin/people/${id}`, { state: peopleListState }),
      onError: (errors) => form.setErrors(errors),
      onSettled: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
    });
  }

  return (
    <Container>
      <Anchor component={Link} to={`/admin/people/${id}`} state={peopleListState}>
        Back to Person
      </Anchor>
      <Title mb='md'>Edit Person</Title>
      <Text mb='md'>
        {[person.firstName?.trim(), person.lastName?.trim()].filter(Boolean).join(' ') || 'Unnamed Person'}
      </Text>
      <form onSubmit={form.onSubmit(handleSubmit)} noValidate>
        <Fieldset variant='unstyled' disabled={onSubmitMutation.isPending}>
          <Stack maw={480}>
            {form.errors._form && <Alert color='red' role='alert'>{form.errors._form}</Alert>}
            <TextInput
              label='First name'
              autoComplete='given-name'
              maxLength={100}
              required
              {...form.getInputProps('firstName')}
              key={form.key('firstName')}
            />
            <TextInput
              label='Last name'
              autoComplete='family-name'
              maxLength={100}
              {...form.getInputProps('lastName')}
              key={form.key('lastName')}
            />
            <TextInput
              label='Email'
              description='Enter an email address, a phone number, or both.'
              type='email'
              autoComplete='email'
              {...form.getInputProps('email')}
              key={form.key('email')}
            />
            <TextInput
              label='Phone'
              type='tel'
              autoComplete='tel'
              maxLength={30}
              {...form.getInputProps('phone')}
              key={form.key('phone')}
            />
            <TextInput
              label='ZIP code'
              inputMode='numeric'
              maxLength={5}
              {...form.getInputProps('homeZipCode')}
              key={form.key('homeZipCode')}
            />
            <Textarea
              label='Areas they’re usually around'
              description='Use approximate areas such as neighborhoods.'
              maxLength={255}
              {...form.getInputProps('participationAreas')}
              key={form.key('participationAreas')}
            />
            <Group>
              <Button type='submit' loading={onSubmitMutation.isPending}>
                Save changes
              </Button>
              <Button
                type='button'
                variant='default'
                disabled={onSubmitMutation.isPending}
                onClick={() => navigate(`/admin/people/${id}`, { state: peopleListState })}
              >
                Cancel
              </Button>
            </Group>
          </Stack>
        </Fieldset>
      </form>
    </Container>
  );
}

export default AdminPersonEditForm;
