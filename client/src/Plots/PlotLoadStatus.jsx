import { Alert, Button, Loader } from '@mantine/core';

export default function PlotLoadStatus ({ query, unavailable }) {
  if (unavailable) return <Alert color='red' role='alert'>This garden link is unavailable.</Alert>;
  if (query.isPending) return <Loader aria-label='Loading garden details' />;
  if (query.isError) {
    return (
      <Alert color='red' role='alert' title='Unable to load garden'>
        <Button variant='subtle' loading={query.isFetching} onClick={() => query.refetch()}>Try again</Button>
      </Alert>
    );
  }
  return null;
}
