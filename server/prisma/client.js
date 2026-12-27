import { PrismaPg } from '@prisma/adapter-pg';

import { Prisma, PrismaClient } from './generated/prisma/client.js';

export { Prisma, PrismaPg, PrismaClient };

export function createClient (connectionString) {
  const adapter = new PrismaPg({
    connectionString,
  });
  return new PrismaClient({
    adapter
  });
}

export const prisma = createClient(process.env.DATABASE_URL);

export default prisma;
