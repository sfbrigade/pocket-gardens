import { useState } from 'react';
import { useLocation, useNavigationType } from 'react-router';

export function useSearchDraft (submittedSearch) {
  const { key: locationKey } = useLocation();
  const isHistoryNavigation = useNavigationType() === 'POP';
  const [draft, setDraft] = useState(null);

  if (draft && draft.locationKey !== locationKey) {
    const keepDraft = !isHistoryNavigation && draft.submittedSearch === submittedSearch;
    // Record the new key so the draft clears when Back returns to where typing began.
    setDraft(keepDraft ? { ...draft, locationKey } : null);
  }

  return {
    value: draft?.value ?? submittedSearch,
    setValue: (value) => setDraft({ locationKey, submittedSearch, value }),
    clearDraft: () => setDraft(null),
  };
}
