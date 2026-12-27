import { z } from 'zod';

export function offsetPaginationFields ({ maxOffset, defaultPageSize, number = z.coerce.number() } = {}) {
  const pageSize = number.int().min(1).max(100);
  let offset = number.int().nonnegative();
  if (maxOffset !== undefined) offset = offset.max(maxOffset);

  // Only routes with explicit schema defaults should advertise them in OpenAPI.
  if (defaultPageSize !== undefined) return { offset: offset.default(0), pageSize: pageSize.default(defaultPageSize) };
  return { pageSize: pageSize.optional(), offset: offset.optional() };
}

export function offsetPagination ({ offset: skip = 0, pageSize = 25 }, { maxOffset = Number.MAX_SAFE_INTEGER } = {}) {
  return {
    skip,
    take: pageSize + 1,
    slice (records, reply) {
      if (records.length <= pageSize) return records;
      const next = skip + pageSize;
      if (next <= maxOffset) reply.header('X-Next-Offset', String(next));
      return records.slice(0, pageSize);
    },
  };
}

export async function paginate (model, { pagination, includeTotal = false, ...query }, reply) {
  const { skip, take, slice } = offsetPagination(pagination);
  const [records, total] = await Promise.all([
    model.findMany({ ...query, skip, take }),
    includeTotal ? model.count({ where: query.where }) : undefined,
  ]);
  if (includeTotal) reply.header('X-Total-Count', String(total));
  return slice(records, reply);
}
