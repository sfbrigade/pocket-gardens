import { Alert, Button, Group, Text } from '@mantine/core';

export default function AdminQueryStatus ({ query, message }) {
  if (query.isPaused) return <Text role='status'>Waiting for a connection…</Text>;
  if (query.isPlaceholderData) return <Text role='status'>Loading page…</Text>;
  if (!query.isError) return null;

  return (
    <Alert color='red' role='alert' mb='md' radius='md'>
      <Group justify='space-between' gap='sm'>
        <Text size='sm'>{message}</Text>
        <Button variant='default' size='xs' radius='xl' disabled={query.isFetching} onClick={() => query.refetch()}>
          Try again
        </Button>
      </Group>
    </Alert>
  );
}
