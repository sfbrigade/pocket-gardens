import { useState } from 'react';
import { Alert, Anchor, Button, Group, Modal, Paper, Stack, Text } from '@mantine/core';
import { Link } from 'react-router';

import { GardenId, GardenStageBadge } from 'components/GardenIdentity';
import { publicPlotPath } from 'src/plots';
import { formatVisitDate } from 'src/visit-date';

export default function CareOfferReviewCard ({
  offer,
  showGarden = false,
  pendingDecision,
  verifying = false,
  uncertain = false,
  onReview,
  onVerify,
}) {
  const [dialog, setDialog] = useState(null);
  const busy = Boolean(pendingDecision) || verifying;
  const gardenName = offer.plot.name || 'Pocket garden';
  const memberPath = offer.member.linkedPersonId
    ? `/admin/people/${encodeURIComponent(offer.member.linkedPersonId)}`
    : `/admin/users/${encodeURIComponent(offer.member.id)}`;
  const submittedDate = offer.createdAt.slice(0, 10);

  function handleConfirmDialog (decision) {
    setDialog(null);
    onReview(offer, decision);
  }

  return (
    <Paper p='sm' radius='md' bd='1px solid var(--garden-line)' bg='var(--garden-surface)'>
      <Stack gap='xs'>
        {showGarden && (
          <Group justify='space-between' gap='xs' wrap='wrap'>
            <Group gap='xs' wrap='wrap'>
              <Anchor component={Link} to={publicPlotPath(offer.plot.id)} fw={700}>
                {gardenName}
              </Anchor>
              <GardenId component='span'>{offer.plot.displayId}</GardenId>
            </Group>
            <GardenStageBadge stage={offer.plot.stage} />
          </Group>
        )}

        <Stack gap={2}>
          <Group gap='xs' wrap='wrap'>
            <Anchor component={Link} to={memberPath} fw={600}>
              {offer.member.displayName}
            </Anchor>
            <Anchor href={`mailto:${offer.member.email}`} size='sm' c='dimmed'>
              {offer.member.email}
            </Anchor>
          </Group>
          <Text size='xs' c='dimmed'>
            Offered <time dateTime={offer.createdAt}>{formatVisitDate(submittedDate)}</time>
          </Text>
        </Stack>

        {!offer.canConfirm && offer.confirmationBlockReason && (
          <Alert color='orange' variant='light'>
            {offer.confirmationBlockReason}
          </Alert>
        )}

        <Group gap='xs'>
          {uncertain
            ? (
              <Button
                variant='default'
                size='sm'
                mih='var(--garden-tap-compact)'
                loading={verifying}
                onClick={() => onVerify(offer)}
              >
                Check status
              </Button>
              )
            : (
              <>
                <Button
                  color='leaf'
                  size='sm'
                  mih='var(--garden-tap-compact)'
                  disabled={!offer.canConfirm || busy}
                  loading={pendingDecision === 'confirm'}
                  onClick={() => setDialog('confirm')}
                >
                  Confirm carer
                </Button>
                <Button
                  variant='default'
                  size='sm'
                  mih='var(--garden-tap-compact)'
                  disabled={busy}
                  loading={pendingDecision === 'decline'}
                  onClick={() => setDialog('decline')}
                >
                  Decline
                </Button>
              </>
              )}
        </Group>
      </Stack>

      <Modal
        opened={dialog === 'confirm'}
        onClose={() => !busy && setDialog(null)}
        title='Confirm carer assignment?'
        centered
      >
        <Stack>
          <Text size='sm'>
            Add {offer.member.displayName} as a carer for {gardenName}? Any carers already assigned to this garden will remain assigned.
          </Text>
          <Group justify='flex-end' gap='xs'>
            <Button variant='default' disabled={busy} onClick={() => setDialog(null)}>Cancel</Button>
            <Button color='leaf' onClick={() => handleConfirmDialog('confirm')}>Confirm carer</Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={dialog === 'decline'}
        onClose={() => !busy && setDialog(null)}
        title='Decline care offer?'
        centered
      >
        <Stack>
          <Text size='sm'>
            Decline {offer.member.displayName}’s offer to help care for {gardenName}? They will not be added as a carer.
          </Text>
          <Group justify='flex-end' gap='xs'>
            <Button variant='default' disabled={busy} onClick={() => setDialog(null)}>Cancel</Button>
            <Button color='red' onClick={() => handleConfirmDialog('decline')}>Decline offer</Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}
