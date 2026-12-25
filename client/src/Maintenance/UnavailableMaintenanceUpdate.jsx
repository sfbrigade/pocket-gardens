import { useEffect, useId, useState } from 'react';
import { Alert, Button, Container, Stack, Text, Title } from '@mantine/core';
import { modals } from '@mantine/modals';
import { Link } from 'react-router';
import DraftRefreshGuard from 'components/DraftRefreshGuard';
import { clearMaintenanceDraft, hasMaintenanceChanges, readMaintenanceDraft } from './maintenance-draft';
import classes from './MaintenanceForm.module.css';

export default function UnavailableMaintenanceUpdate ({ updatesLink, storageKey, previousKey, currentDraft }) {
  const [draft, setDraft] = useState(() => currentDraft ?? readMaintenanceDraft(storageKey) ?? readMaintenanceDraft(previousKey));
  const modalId = useId();
  useEffect(() => () => modals.close(modalId), [modalId]);

  function discard () {
    modals.openConfirmModal({
      modalId,
      title: 'Discard this local draft?',
      labels: { confirm: 'Discard draft', cancel: 'Keep draft' },
      confirmProps: { color: 'red' },
      onConfirm: () => {
        clearMaintenanceDraft(storageKey, draft.submissionId);
        clearMaintenanceDraft(previousKey, draft.submissionId);
        setDraft(null);
      },
    });
  }

  return (
    <Container size='sm'>
      <Stack>
        <Alert>This update is no longer available in this garden.</Alert>
        {draft && hasMaintenanceChanges(draft) && (
          <Stack gap='xs'>
            <DraftRefreshGuard />
            <Title order={2}>Unsaved draft</Title>
            <Text>Copy any details you want to keep.</Text>
            {draft.date && <Text>Visit date {draft.date}</Text>}
            {!!draft.activity.length && <Text>{draft.activity.join(', ')}</Text>}
            {!!draft.observations.length && <Text>{draft.observations.join(', ')}</Text>}
            {draft.notes && <Text className={classes.notes}>{draft.notes}</Text>}
            {draft.plants.map((plant, index) => (
              <Text key={index}>{plant.label || plant.name || plant.newPlant?.plantName}{plant.quantity ? ` × ${plant.quantity}` : ''}</Text>
            ))}
            <Button variant='light' color='red' onClick={discard}>Discard local draft</Button>
          </Stack>
        )}
        <Button component={Link} {...updatesLink}>Back to updates</Button>
      </Stack>
    </Container>
  );
}
