import { Alert, Button, Container, Stack, Text, Title } from '@mantine/core';
import { Link } from 'react-router';
import classes from './MaintenanceForm.module.css';

export default function SavedMaintenanceUpdate ({ editing, saved, updatesLink, onAddAnother }) {
  return (
    <Container size='sm'>
      <Stack>
        <Title order={2}>{editing ? 'Update corrected' : 'Update saved'}</Title>
        <Text>Saved to this garden’s history.</Text>
        {saved.cleanupPending && <Alert color='yellow'>The edit is saved. Permanent photo erasure is pending and will be retried.</Alert>}
        {saved.publicSummary
          ? (
              <Alert title='Details shared with Pocket Gardens staff'>
                <Text>Everyone else will see this status in History.</Text>
                <Text fw={600}>{saved.publicSummary}</Text>
              </Alert>
            )
          : (
              <>
                {!!saved.activity.length && <Text>{saved.activity.join(', ')}</Text>}
                {!!saved.observations.length && <Text>{saved.observations.join(', ')}</Text>}
                {saved.notes && <Text className={classes.notes}>{saved.notes}</Text>}
                <Text>{saved.photos?.length || 0} photos attached to this update.</Text>
                {saved.plants?.map((plant) => <Text key={plant.id || plant.plantId}>{plant.name}{plant.quantity == null ? '' : ` × ${plant.quantity}`}</Text>)}
              </>
            )}
        <Button component={Link} {...updatesLink}>Back to updates</Button>
        {onAddAnother && <Button variant='light' onClick={onAddAnother}>Add another update</Button>}
      </Stack>
    </Container>
  );
}
