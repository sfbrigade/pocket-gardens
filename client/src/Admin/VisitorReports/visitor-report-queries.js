import { queryOptions } from '@tanstack/react-query';
import Api from '../../Api.js';
import { keepPageWhen } from '../admin-pagination.js';

export const VISITOR_REPORTS_PAGE_SIZE = 25;
export const adminVisitorReportsKey = ['admin-visitor-reports'];

export function adminVisitorReportsOptions ({ status = 'pending', page = 1 } = {}) {
  return queryOptions({
    queryKey: [...adminVisitorReportsKey, 'list', status, page],
    placeholderData: keepPageWhen(([, , currentStatus]) => currentStatus === status),
    retry: false,
    queryFn: async ({ client, queryKey, signal }) => {
      try {
        const { data, headers } = await Api.adminVisitorReports.index({
          status,
          offset: (page - 1) * VISITOR_REPORTS_PAGE_SIZE,
          pageSize: VISITOR_REPORTS_PAGE_SIZE,
        }, signal);
        return { reports: data, hasMore: headers?.['x-next-offset'] != null };
      } catch (error) {
        if (error?.status === 401 || error?.status === 403) {
          client.removeQueries({
            queryKey: adminVisitorReportsKey,
            predicate: (query) => JSON.stringify(query.queryKey) !== JSON.stringify(queryKey),
          });
        }
        throw error;
      }
    },
  });
}
