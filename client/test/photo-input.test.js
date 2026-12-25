import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interact, setupPlotTests, waitFor } from './helpers/plot-harness.js';

test('shared photo inputs upload immediately', async (t) => {
  const { Api, mount, revokePreview } = await setupPlotTests(t);
  const filename = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg';
  const signed = { data: { filename, url: '/upload', headers: {} } };
  t.mock.method(Api.assets, 'create', async () => signed);

  await t.test('removal aborts an immediate upload and ignores late failure', async (t) => {
    const pending = Promise.withResolvers();
    const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
    const view = await mount(t, { initialEntry: '/photo-input' });
    await view.upload();
    await waitFor(() => assert.equal(upload.mock.calls.length, 1));
    const signal = upload.mock.calls[0].arguments[3];
    const preview = view.container.querySelector('img').getAttribute('src');
    await view.click('Remove photo');
    assert.equal(signal.aborted, true);
    assert.ok(revokePreview.mock.calls.some(({ arguments: args }) => args[0] === preview));
    await interact(() => pending.reject(new Error('Late failure')));
    assert.equal(view.container.querySelector('img'), null);
    assert.doesNotMatch(view.container.textContent, /Photo upload failed/);
    assert.equal(view.container.querySelector('input[type=file]').disabled, false);
  });

  await t.test('unmount during signing prevents a late response from starting the PUT', async (t) => {
    const pending = Promise.withResolvers();
    const sign = t.mock.method(Api.assets, 'create', () => pending.promise);
    const upload = t.mock.method(Api.assets, 'upload', async () => {});
    const view = await mount(t, { initialEntry: '/photo-input' });
    await view.upload();
    await waitFor(() => assert.equal(sign.mock.calls.length, 1));
    const signal = sign.mock.calls[0].arguments[1];
    await view.unmount();
    assert.equal(signal.aborted, true);
    await interact(() => pending.resolve(signed));
    assert.equal(upload.mock.calls.length, 0);
  });
});
