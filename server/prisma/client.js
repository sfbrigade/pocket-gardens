import { PrismaPg } from '@prisma/adapter-pg';

import { offsetPagination } from '#lib/offset-pagination.js';
import { Prisma, PrismaClient } from '../dist/prisma/generated/prisma/client.js';

export { Prisma, PrismaPg, PrismaClient };

async function paginate ({ pagination, includeTotal = false, ...query }) {
  const model = Prisma.getExtensionContext(this);
  const { skip, take, getPage } = offsetPagination(pagination, { includeTotal });
  const [records, total] = await Promise.all([
    model.findMany({ ...query, skip, take }),
    includeTotal ? model.count({ where: query.where }) : undefined,
  ]);
  return getPage(records, total);
}

export function createClient (connectionString) {
  const adapter = new PrismaPg({
    connectionString,
  });
  return new PrismaClient({ adapter }).$extends({
    name: 'paginate',
    model: { $allModels: { paginate } },
  });
}

export const prisma = createClient(process.env.DATABASE_URL);

export default prisma;
