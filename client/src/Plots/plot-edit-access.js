import { useQuery } from '@tanstack/react-query';
import Api from '../Api';
import { useAuthContext } from '../AuthContext';
import { canAdministerPlots, canContributeToPlots } from '../plots';

export function usePlotEditAccess (plotId) {
  const { user, isPending } = useAuthContext();
  const eligible = !isPending && canContributeToPlots(user);
  const isStaff = eligible && canAdministerPlots(user);
  const { data } = useQuery({
    queryKey: ['plot-edit-access', plotId, user?.id],
    queryFn: ({ signal }) => Api.plots.editAccess(plotId, signal).then(({ data }) => data),
    enabled: !!plotId && eligible && !isStaff,
    retry: false,
  });

  return {
    staffAccountId: isStaff ? user.id : undefined,
    canEdit: eligible && (isStaff || !!data?.canEdit),
    canEditCareNote: eligible && (isStaff || !!data?.canEditCareNote),
  };
}
