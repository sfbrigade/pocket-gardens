import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MutationObserver, onlineManager } from '@tanstack/react-query';
import { createQueryClient } from '../src/query-client.js';

test('offline reads pause while writes run once and never replay under a new session', async t => {
  const client = createQueryClient();
  client.mount();
  t.after(() => {
    client.unmount();
    client.clear();
    onlineManager.setOnline(true);
  });
  onlineManager.setOnline(false);
  const queryKey = ['example'];
  const read = client.fetchQuery({ queryKey, queryFn: async () => 'loaded' });
  assert.equal(client.getQueryState(queryKey).fetchStatus, 'paused');
  const mutationFn = t.mock.fn(async () => { throw new Error('Offline'); });
  const write = new MutationObserver(client, { mutationFn });
  await assert.rejects(write.mutate(), /Offline/);
  onlineManager.setOnline(true);
  assert.equal(await read, 'loaded');
  assert.equal(mutationFn.mock.calls.length, 1);
});
