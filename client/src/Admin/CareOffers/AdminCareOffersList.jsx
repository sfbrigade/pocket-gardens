import { useEffect } from 'react';
import { Alert, Anchor, Box, Container, Group, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { Link, useSearchParams } from 'react-router';

import AdminQueryStatus from 'src/Admin/AdminQueryStatus';
import OffsetPagination from 'src/Admin/OffsetPagination';
import { parsePageParam } from 'src/Admin/admin-pagination';
import { useAuthContext } from 'src/AuthContext';
import {
  adminCareOffersOptions,
  CARE_OFFER_PAGE_SIZE,
  clearAdminCareOfferCache,
  isAuthLostError,
} from 'src/care-offers';
import CareOfferReviewCard from './CareOfferReviewCard';
import { useCareOfferReview } from './useCareOfferReview';

function CareOffersQueue ({ staffAccountId, refetchProfile }) {
  const [searchParams] = useSearchParams();
  const page = parsePageParam(searchParams);
  const client = useQueryClient();

  const query = useQuery(adminCareOffersOptions(staffAccountId, {
    page,
    pageSize: CARE_OFFER_PAGE_SIZE,
  }));
  const authLost = query.isError && isAuthLostError(query.error);

  useEffect(() => {
    if (!authLost) return;
    clearAdminCareOfferCache(client, staffAccountId);
    refetchProfile?.();
  }, [authLost, client, staffAccountId, refetchProfile]);

  const { feedback, pendingDecisions, verifyingIds, uncertainOffers, review, retryVerify } = useCareOfferReview({
    staffAccountId,
    refetchProfile,
  });

  const results = authLost || query.isError ? undefined : query.data;
  const offers = results?.offers ?? [];

  return (
    <Container pb='xl'>
      <Box mb='md'>
        <Title mb={4}>Care Offers</Title>
        <Text size='sm' c='dimmed'>
          Review pending offers from community members who want to help care for a garden.
        </Text>
      </Box>

      {feedback && (
        <Alert
          mb='md'
          color={feedback.type === 'error' ? 'red' : 'leaf'}
          role={feedback.type === 'error' ? 'alert' : 'status'}
        >
          {feedback.message}
        </Alert>
      )}

      {authLost
        ? <Alert color='red' role='alert' mb='md'>You no longer have access to review care offers.</Alert>
        : <AdminQueryStatus query={query} message='Unable to load care offers.' />}

      {!authLost && !query.isError && (
        <>
          {query.isLoading && (
            <Group justify='center' py='lg'>
              <Loader aria-label='Loading care offers' />
            </Group>
          )}

          {!query.isLoading && offers.length === 0 && (
            <Paper p='lg' radius='lg' bd='1px solid var(--garden-line)' bg='var(--garden-tint)'>
              {page > 1
                ? (
                  <Group gap='xs'>
                    <Text>No pending care offers on this page.</Text>
                    <Anchor component={Link} to='?page=1' fw={600} underline='always'>Go to page 1</Anchor>
                  </Group>
                  )
                : (
                  <Stack gap={4}>
                    <Text fw={600}>You’re all caught up.</Text>
                    <Text size='sm' c='dimmed'>There are no pending care offers to review.</Text>
                  </Stack>
                  )}
            </Paper>
          )}

          {!query.isLoading && offers.length > 0 && (
            <Stack gap='sm'>
              {offers.map((offer) => (
                <CareOfferReviewCard
                  key={offer.id}
                  offer={offer}
                  showGarden
                  pendingDecision={pendingDecisions[offer.id]}
                  verifying={Boolean(verifyingIds[offer.id])}
                  uncertain={Boolean(uncertainOffers[offer.id])}
                  onReview={review}
                  onVerify={retryVerify}
                />
              ))}
            </Stack>
          )}

          {results && (
            <OffsetPagination
              page={page}
              hasMore={Boolean(results.hasMore)}
              getHref={(targetPage) => `?page=${targetPage}`}
            />
          )}
        </>
      )}
    </Container>
  );
}

export default function AdminCareOffersList () {
  useHead({ title: 'Care Offers' });
  const { user, refetchProfile } = useAuthContext();
  if (!user) return null;
  return <CareOffersQueue key={user.id} staffAccountId={user.id} refetchProfile={refetchProfile} />;
}
