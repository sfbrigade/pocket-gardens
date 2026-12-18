import { expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createAuthClient } from 'better-auth/react';

it('the installed React SDK cancels stale session reads when a new session is detected after magic-link login', async () => {
  const old = Promise.withResolvers();
  let identity = null;
  let reads = 0;
  const client = createAuthClient({
    baseURL: 'http://localhost/api/auth',
    fetchOptions: {
      customFetchImpl: vi.fn(async (input) => {
        const url = String(input);
        if (url.endsWith('/get-session')) {
          reads++;
          if (reads === 1) return old.promise;
          return Response.json(identity);
        }
        if (url.endsWith('/sign-out')) {
          identity = null;
          return Response.json({ success: true });
        }
        throw new Error(`Unexpected path: ${url}`);
      }),
    },
  });
  const { result } = renderHook(() => client.useSession());
  await waitFor(() => expect(reads).toBe(1));
  // A link opened in another tab changes the cookie before this tab refreshes.
  identity = { user: { id: 'current' }, session: { id: 'new-session' } };
  await act(async () => { await result.current.refetch(); });
  expect(result.current.data.user.id).toBe('current');
  await act(async () => { old.resolve(Response.json(null)); await old.promise; });
  expect(result.current.data.user.id).toBe('current');
  await act(async () => { await client.signOut(); });
  await waitFor(() => expect(result.current.data).toBeNull());
});
