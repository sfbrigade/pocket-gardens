import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Alert, Anchor, Button, Container, Fieldset, Group, Loader, Stack, Text, TextInput, Title } from '@mantine/core';
import { isEmail, useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Head } from '@unhead/react';

import Api from 'src/Api';
import { profileKey } from '../../auth-session';
import { useAuthContext } from '../../AuthContext';

function AdminPersonEditForm () {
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
  const authContext = useAuthContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const form = useForm({
    mode: 'uncontrolled',
    initialValues: {
      email: person.email ?? '',
      phone: person.phone ?? '',
    },
    validate: {
      email: value => value.trim() ? isEmail('Enter a valid email address.')(value.trim()) : null,
    },
  });

  const onSubmitMutation = useMutation({
    mutationFn: (values) => Api.people.update(id, values),
    onSuccess: (response) => {
      // This callback can finish after logout or after the editor unmounts.
      const currentUser = queryClient.getQueryData(profileKey(authContext.user.id));
      if (currentUser?.id !== authContext.user.id || !currentUser.isAdmin) return;

      queryClient.setQueryData(['people', id], response.data);
      queryClient.invalidateQueries({ queryKey: ['people'] });
      navigate(`/admin/people/${id}`, { state: peopleListState });
    },
    onError: (errors) => form.setErrors(errors),
    onSettled: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
  });

  function handleSubmit (values) {
    const data = {};
    const originalValues = form.getInitialValues();

    if (values.email.trim() !== originalValues.email.trim()) {
      data.email = values.email.trim() || null;
    }

    if (values.phone.trim() !== originalValues.phone.trim()) {
      data.phone = values.phone.trim() || null;
    }

    if (Object.keys(data).length === 0) {
      navigate(`/admin/people/${id}`, { state: peopleListState });
      return;
    }

    onSubmitMutation.mutate(data);
  }

  return (
    <>
      <Head>
        <title>Edit Person</title>
      </Head>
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
                label='Email'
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
    </>
  );
}

export default AdminPersonEditForm;
