import { useEffect } from 'react';
import { Alert, Anchor, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';

import CareOfferReviewCard from 'src/Admin/CareOffers/CareOfferReviewCard';
import { useCareOfferReview } from 'src/Admin/CareOffers/useCareOfferReview';
import { useAuthContext } from 'src/AuthContext';
import { isActiveAdmin } from 'src/auth-session';
import {
  adminCareOffersOptions,
  clearAdminCareOfferCache,
  isAuthLostError,
  PLOT_PENDING_CARE_OFFERS_PAGE_SIZE,
} from 'src/care-offers';

function StaffGardenPendingOffers ({ plot, staffAccountId, refetchProfile }) {
  const { plotId: routeId } = useParams();
  const client = useQueryClient();
  const query = useQuery(adminCareOffersOptions(staffAccountId, {
    plotId: plot.id,
    page: 1,
    pageSize: PLOT_PENDING_CARE_OFFERS_PAGE_SIZE,
  }));
  const authLost = query.isError && isAuthLostError(query.error);

  useEffect(() => {
    if (!authLost) return;
    clearAdminCareOfferCache(client, staffAccountId);
    refetchProfile?.();
  }, [authLost, client, staffAccountId, refetchProfile]);

  const { feedback, pendingDecisions, verifyingIds, uncertainOffers, review, retryVerify } = useCareOfferReview({
    staffAccountId,
    routeId,
    refetchProfile,
  });

  if (authLost) {
    return (
      <Alert color='red' role='alert' mt='md'>
        You no longer have access to review care offers.
      </Alert>
    );
  }

  if (query.isError && !query.data) {
    return (
      <Alert color='red' role='alert' mt='md'>
        <Group justify='space-between' gap='xs'>
          <Text size='sm'>Unable to load pending care offers.</Text>
          <Button variant='subtle' size='compact-sm' loading={query.isFetching} onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }

  const offers = query.data?.offers ?? [];
  const hasMore = Boolean(query.data?.hasMore);
  if (!offers.length && !feedback) return null;

  return (
    <Stack gap='xs' mt='md'>
      <Group justify='space-between' gap='xs'>
        <Title order={3} fz='0.95rem'>Pending care offers</Title>
        <Anchor component={Link} to='/admin/care-offers' size='sm'>
          {hasMore ? 'View all pending care offers' : 'Review queue'}
        </Anchor>
      </Group>

      {feedback && (
        <Alert color={feedback.type === 'error' ? 'red' : 'leaf'} role={feedback.type === 'error' ? 'alert' : 'status'}>
          {feedback.message}
        </Alert>
      )}

      {offers.map((offer) => (
        <CareOfferReviewCard
          key={offer.id}
          offer={offer}
          pendingDecision={pendingDecisions[offer.id]}
          verifying={Boolean(verifyingIds[offer.id])}
          uncertain={Boolean(uncertainOffers[offer.id])}
          onReview={review}
          onVerify={retryVerify}
        />
      ))}
    </Stack>
  );
}

export default function PlotPendingCareOffers ({ plot }) {
  const mounted = useMounted();
  const { user, isPending, refetchProfile } = useAuthContext();

  if (!mounted || isPending || !isActiveAdmin(user)) return null;

  return (
    <StaffGardenPendingOffers
      key={`${user.id}:${plot.id}`}
      plot={plot}
      staffAccountId={user.id}
      refetchProfile={refetchProfile}
    />
  );
}
