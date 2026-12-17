import { QueryClient } from '@tanstack/react-query';

export function createQueryClient ({ queries, mutations } = {}) {
  return new QueryClient({
    defaultOptions: {
      queries: { networkMode: 'online', ...queries },
      // Queued writes could replay with a different account's cookie on reconnect.
      mutations: { networkMode: 'always', ...mutations },
    },
  });
}
