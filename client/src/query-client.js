import { QueryClient } from '@tanstack/react-query';

export function createQueryClient ({ queries, mutations } = {}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { networkMode: 'online', ...queries },
      // Queued writes could replay with a different account's cookie on reconnect.
      mutations: { networkMode: 'always', ...mutations },
    },
  });
  client.setQueryDefaults(['plot-plant'], { meta: { public: true } });
  client.setQueryDefaults(['plot'], { meta: { public: true } });
  client.setQueryDefaults(['plots'], { meta: { public: true } });
  return client;
}
