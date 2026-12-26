import { useQuery } from '@tanstack/react-query';
import { useAuthContext } from '../AuthContext';
import { canAdministerPlots, canContributeToPlots, plotEditAccessOptions } from '../plots';

export function usePlotEditAccess (plot) {
  const plotId = plot?.id;
  const { user, isPending } = useAuthContext();
  const eligible = plot?.stage !== 'archived' && !isPending && canContributeToPlots(user);
  const isStaff = eligible && canAdministerPlots(user);
  const { data } = useQuery({
    ...plotEditAccessOptions(plotId, user?.id),
    enabled: !!plotId && eligible && !isStaff,
  });

  return {
    staffAccountId: isStaff ? user.id : undefined,
    canEdit: eligible && (isStaff || !!data?.canEdit),
    canEditCareNote: eligible && (isStaff || !!data?.canEditCareNote),
  };
}
