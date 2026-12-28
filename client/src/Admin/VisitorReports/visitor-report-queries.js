import { queryOptions } from '@tanstack/react-query';
import Api from '../../Api.js';
import { pageParams } from '../../pagination.js';

export const adminVisitorReportsKey = ['admin-visitor-reports'];

export function adminVisitorReportsOptions ({ status = 'pending', page = 1 } = {}) {
  return queryOptions({
    queryKey: [...adminVisitorReportsKey, 'list', status, page],
    gcTime: 0,
    retry: false,
    queryFn: async ({ client, signal }) => {
      try {
        const { data, headers } = await Api.adminVisitorReports.index({
          status,
          ...pageParams(page),
        }, signal);
        return { reports: data, hasMore: headers?.['x-next-offset'] != null };
      } catch (error) {
        if (!signal.aborted && (error.status === 401 || error.status === 403)) {
          // A rejected refetch otherwise keeps the previous page available on the next retry.
          client.setQueriesData({ queryKey: adminVisitorReportsKey }, null);
        }
        throw error;
      }
    },
  });
}
