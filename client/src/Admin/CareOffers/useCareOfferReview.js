import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import Api from 'src/Api';
import { accountSignal } from 'src/auth-session';
import {
  adminCareOfferOptions,
  clearAdminCareOfferCache,
  isAuthLostError,
  isUncertainCareOfferError,
  refreshAfterCareOfferReview,
} from 'src/care-offers';

export function useCareOfferReview ({ staffAccountId, routeId, refetchProfile }) {
  const client = useQueryClient();
  const [pendingDecisions, setPendingDecisions] = useState({});
  const [verifyingIds, setVerifyingIds] = useState({});
  const [uncertainOffers, setUncertainOffers] = useState({});
  const [feedback, setFeedback] = useState(null);

  function clearPending (offerId) {
    setPendingDecisions((current) => {
      if (!Object.hasOwn(current, offerId)) return current;
      const next = { ...current };
      delete next[offerId];
      return next;
    });
  }

  function clearUncertain (offerId) {
    setUncertainOffers((current) => {
      if (!Object.hasOwn(current, offerId)) return current;
      const next = { ...current };
      delete next[offerId];
      return next;
    });
  }

  async function verifyOffer (offer, expectedDecision, existingAccount) {
    const account = existingAccount ?? accountSignal(client);
    if (account.aborted) return;
    setVerifyingIds((current) => ({ ...current, [offer.id]: true }));
    setFeedback(null);
    try {
      const current = await client.fetchQuery(adminCareOfferOptions(staffAccountId, offer.id));
      if (account.aborted) return;
      clearUncertain(offer.id);
      if (current.status === 'confirmed') {
        await refreshAfterCareOfferReview(client, {
          plotId: current.plot.id,
          routeId,
          displayId: current.plot.displayId,
          accountId: staffAccountId,
          includePlotDetails: true,
          includePeople: true,
        });
        if (!account.aborted) {
          setFeedback({ type: 'status', message: `${current.member.displayName} was confirmed as a carer.` });
        }
      } else if (current.status === 'declined') {
        await refreshAfterCareOfferReview(client, {
          plotId: current.plot.id,
          routeId,
          displayId: current.plot.displayId,
          accountId: staffAccountId,
        });
        if (!account.aborted) {
          setFeedback({ type: 'status', message: `Care offer from ${current.member.displayName} was declined.` });
        }
      } else if (current.status === 'withdrawn') {
        await refreshAfterCareOfferReview(client, {
          plotId: current.plot.id,
          routeId,
          displayId: current.plot.displayId,
          accountId: staffAccountId,
        });
        if (!account.aborted) {
          setFeedback({ type: 'status', message: `Care offer from ${current.member.displayName} was withdrawn by the member.` });
        }
      } else {
        await refreshAfterCareOfferReview(client, {
          plotId: current.plot.id,
          routeId,
          displayId: current.plot.displayId,
          accountId: staffAccountId,
        });
        if (!account.aborted) {
          setFeedback({
            type: 'status',
            message: expectedDecision === 'confirm'
              ? 'This care offer is still pending. Review it again when ready.'
              : 'This care offer is still pending. Try declining it again when ready.',
          });
        }
      }
    } catch (error) {
      if (account.aborted || error?.name === 'AbortError') return;
      if (isAuthLostError(error)) {
        clearUncertain(offer.id);
        clearAdminCareOfferCache(client, staffAccountId);
        refetchProfile?.();
        setFeedback({ type: 'error', message: 'You no longer have access to review care offers.' });
        return;
      }
      setFeedback({
        type: 'error',
        message: 'Unable to verify whether this review decision was saved. Check status before trying again.',
      });
    } finally {
      if (!account.aborted) {
        setVerifyingIds((current) => {
          if (!Object.hasOwn(current, offer.id)) return current;
          const next = { ...current };
          delete next[offer.id];
          return next;
        });
      }
    }
  }

  const mutation = useMutation({
    mutationFn: ({ offer, decision, account }) => Api.adminCareOffers.review(offer.id, decision, account),
    onSuccess: async (_response, { offer, decision, account }) => {
      if (account.aborted) return;
      clearPending(offer.id);
      clearUncertain(offer.id);
      await refreshAfterCareOfferReview(client, {
        plotId: offer.plot.id,
        routeId,
        displayId: offer.plot.displayId,
        accountId: staffAccountId,
        includePlotDetails: decision === 'confirm',
        includePeople: decision === 'confirm',
      });
      if (account.aborted) return;
      setFeedback({
        type: 'status',
        message: decision === 'confirm'
          ? `${offer.member.displayName} confirmed as a carer.`
          : `Declined care offer from ${offer.member.displayName}.`,
      });
    },
    onError: async (error, { offer, decision, account }) => {
      if (account.aborted || error?.name === 'AbortError') return;
      clearPending(offer.id);
      if (isAuthLostError(error)) {
        clearUncertain(offer.id);
        clearAdminCareOfferCache(client, staffAccountId);
        refetchProfile?.();
        setFeedback({ type: 'error', message: 'You no longer have access to review care offers.' });
        return;
      }
      if (isUncertainCareOfferError(error)) {
        setUncertainOffers((current) => ({ ...current, [offer.id]: { offer, decision } }));
        await verifyOffer(offer, decision, account);
        return;
      }
      clearUncertain(offer.id);
      setFeedback({ type: 'error', message: error?.message || 'Unable to review this care offer.' });
      if (error?.status === 409 || error?.status === 422 || error?.status === 404) {
        await refreshAfterCareOfferReview(client, {
          plotId: offer.plot.id,
          routeId,
          displayId: offer.plot.displayId,
          accountId: staffAccountId,
          includePlotDetails: true,
        });
      }
    },
  });

  function review (offer, decision) {
    if (pendingDecisions[offer.id] || verifyingIds[offer.id] || uncertainOffers[offer.id]) return;
    setFeedback(null);
    setPendingDecisions((current) => ({ ...current, [offer.id]: decision }));
    mutation.mutate({ offer, decision, account: accountSignal(client) });
  }

  function retryVerify (offer) {
    const entry = uncertainOffers[offer.id];
    if (!entry || verifyingIds[offer.id]) return;
    verifyOffer(entry.offer, entry.decision);
  }

  return {
    feedback,
    pendingDecisions,
    verifyingIds,
    uncertainOffers,
    review,
    retryVerify,
  };
}
