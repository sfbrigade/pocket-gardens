import { queryOptions } from '@tanstack/react-query';
import Api from '../../Api.js';

const VISITOR_REPORTS_PAGE_SIZE = 25;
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
          offset: (page - 1) * VISITOR_REPORTS_PAGE_SIZE,
          pageSize: VISITOR_REPORTS_PAGE_SIZE,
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
