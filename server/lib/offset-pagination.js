import { z } from 'zod';

export function offsetPaginationFields ({ maxOffset, defaultPageSize, number = z.coerce.number() } = {}) {
  const pageSize = number.int().min(1).max(100);
  let offset = number.int().nonnegative();
  if (maxOffset !== undefined) offset = offset.max(maxOffset);

  // Only routes with explicit schema defaults should advertise them in OpenAPI.
  if (defaultPageSize !== undefined) return { offset: offset.default(0), pageSize: pageSize.default(defaultPageSize) };
  return { pageSize: pageSize.optional(), offset: offset.optional() };
}

export function setPaginationHeaders (reply, { nextOffset, total }) {
  if (nextOffset !== undefined) reply.header('X-Next-Offset', String(nextOffset));
  if (total !== undefined) reply.header('X-Total-Count', String(total));
}

export function offsetPagination ({ offset: skip = 0, pageSize = 25 }, { maxOffset = Number.MAX_SAFE_INTEGER, includeTotal = false } = {}) {
  function getPage (records, total) {
    const next = skip + pageSize;
    const hasMore = total === undefined ? records.length > pageSize : next < total;
    return {
      records: records.length > pageSize ? records.slice(0, pageSize) : records,
      nextOffset: hasMore && next <= maxOffset ? next : undefined,
      total,
    };
  }

  return {
    skip,
    take: includeTotal ? pageSize : pageSize + 1,
    getPage,
    slice (records, reply) {
      const page = getPage(records);
      setPaginationHeaders(reply, page);
      return page.records;
    },
  };
}
