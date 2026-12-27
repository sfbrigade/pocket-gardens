import { useEffect, useState } from 'react';
import { Alert, Anchor, Button, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';

import Api from 'src/Api';
import { errorMessage } from 'src/api-error';
import AdminQueryStatus from 'src/Admin/AdminQueryStatus';
import OffsetPagination from 'src/Admin/OffsetPagination';
import { useAuthContext } from 'src/AuthContext';
import { accountSignal, isActiveAdmin } from 'src/auth-session';
import {
  adminCareOffersOptions,
  isAuthLostError,
  isCareOfferStage,
  isUncertainCareOfferError,
  refreshAfterCareOfferReview,
  saveOrVerifyCareOffer,
} from 'src/care-offers';
import CareOfferReviewCard from './CareOfferReviewCard';

function ReviewList ({ accountId, garden, page }) {
  const plotId = garden?.id;
  const client = useQueryClient();
  const { refetchProfile } = useAuthContext();
  const [denied, setDenied] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const query = useQuery({
    ...adminCareOffersOptions(accountId, { plotId, page, pageSize: plotId ? 10 : 25 }),
    enabled: !denied,
  });
  const mutationKey = ['care-review', accountId];
  const attempts = useMutationState({ filters: { mutationKey } });
  const authLost = denied || isAuthLostError(query.error) || attempts.some(attempt =>
    isAuthLostError(attempt.error) && !attempt.variables?.account?.aborted
  );

  useEffect(() => {
    if (!authLost) return;
    setDenied(true);
    client.removeQueries({ queryKey: ['admin-care-offers', accountId] });
    refetchProfile?.();
  }, [authLost, client, accountId, refetchProfile]);

  // A committed review disappears from the pending queue. Its verification
  // must still be reachable after a refetch or a switch between views.
  const latest = new Map();
  for (const attempt of attempts) {
    if (attempt.variables && !attempt.variables.account.aborted && (!plotId || attempt.variables.plot.id === plotId)) {
      latest.set(attempt.variables.id, attempt);
    }
  }

  const review = useMutation({
    mutationKey,
    gcTime: Infinity,
    mutationFn: async variables => {
      const { id, decision, account } = variables;
      const { status, member } = await saveOrVerifyCareOffer(
        variables,
        () => Api.adminCareOffers.review(id, decision, account),
        () => Api.adminCareOffers.get(id, account)
      );
      return { status, displayName: member.displayName };
    },
    onSuccess: async ({ status, displayName }, { account, plot }) => {
      if (account.aborted) return;
      await refreshAfterCareOfferReview(client, { accountId, plot, status, account });
      if (account.aborted) return;
      const messages = {
        confirmed: `${displayName} confirmed as a carer.`,
        declined: `Care offer from ${displayName} was declined.`,
        withdrawn: `Care offer from ${displayName} was withdrawn.`,
        pending: 'This care offer is still pending. Review it again when ready.',
      };
      setFeedback({ message: messages[status] });
    },
    onError: (error, { account, plot }) => {
      if (account.aborted || error.name === 'AbortError') return;
      if (!isAuthLostError(error) && !isUncertainCareOfferError(error)) {
        setFeedback({ error: true, message: errorMessage(error, 'Unable to review this care offer. Please try again.') });
        if ([404, 409, 422].includes(error.status)) {
          return refreshAfterCareOfferReview(client, { accountId, plot, status: 'conflict', account });
        }
      }
    },
    onSettled: (_, error, variables) => {
      // A long outage can outlast the mutation cache's five-minute default.
      // Keep only the unresolved attempt or access denial until the account changes.
      const cache = client.getMutationCache();
      for (const mutation of cache.findAll({ mutationKey })) {
        const previous = mutation.state.variables;
        if (previous?.id !== variables.id || previous.account !== variables.account) continue;
        if (previous === variables && (isUncertainCareOfferError(error) || isAuthLostError(error))) continue;
        cache.remove(mutation);
      }
    },
  });

  function decide ({ id, plot }, decision) {
    setFeedback(null);
    review.mutate({ id, plot: { id: plot.id, displayId: plot.displayId }, decision, account: accountSignal(client) });
  }

  if (authLost) return <Alert color='red' role='alert'>You no longer have access to review care offers.</Alert>;

  const unresolved = [...latest.values()].filter(attempt => isUncertainCareOfferError(attempt.error));
  const offers = query.isSuccess ? query.data.offers : [];
  if (plotId && !offers.length && !feedback && !unresolved.length && !query.isError) return null;

  return (
    <Stack gap='sm' mt='md'>
      {plotId && (
        <Group justify='space-between' gap='xs'>
          <Title order={3} fz='0.95rem'>Pending care offers</Title>
          <Anchor component={Link} to='/admin/care-offers' size='sm'>
            {query.data?.hasMore ? 'View all pending care offers' : 'Review queue'}
          </Anchor>
        </Group>
      )}
      {feedback && (
        <Alert color={feedback.error ? 'red' : 'leaf'} role={feedback.error ? 'alert' : 'status'}>
          {feedback.message}
        </Alert>
      )}
      {unresolved.map(({ variables }) => (
        <Alert key={variables.id} color='red' role='alert'>
          Unable to verify the review for {variables.plot.displayId}.
          <Button variant='default' onClick={() => review.mutate({ ...variables, verify: true })}>Check status</Button>
        </Alert>
      ))}
      <AdminQueryStatus query={query} message='Unable to load care offers.' />
      {query.isLoading && <Loader aria-label='Loading care offers' />}
      {offers.map(offer => {
        const attempt = latest.get(offer.id);
        return (
          <CareOfferReviewCard
            key={offer.id} offer={offer} showGarden={!plotId}
            canConfirm={offer.canConfirm && (!garden || isCareOfferStage(garden))}
            pendingDecision={attempt?.status === 'pending' ? attempt.variables.decision : null}
            uncertain={isUncertainCareOfferError(attempt?.error)}
            onReview={decide}
          />
        );
      })}
      {!plotId && query.isSuccess && (
        <>
          {!offers.length && !unresolved.length && (page > 1
            ? (
              <Group gap='xs'>
                <Text>No pending care offers on this page.</Text>
                <Anchor component={Link} to='?page=1'>Go to page 1</Anchor>
              </Group>
              )
            : <Text>You’re all caught up.</Text>)}
          <OffsetPagination page={page} hasMore={query.data.hasMore} getHref={target => `?page=${target}`} />
        </>
      )}
    </Stack>
  );
}

export default function PendingCareOffers ({ plot, page }) {
  const mounted = useMounted();
  const { user, isPending } = useAuthContext();
  if (!mounted || isPending || !isActiveAdmin(user)) return null;
  return <ReviewList key={`${user.id}:${plot?.id}`} accountId={user.id} garden={plot} page={page} />;
}
