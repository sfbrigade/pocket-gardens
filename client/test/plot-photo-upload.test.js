import { mockPhoton } from './helpers/photon.js';
import { ApiError } from '../src/api-error.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onlineManager } from '@tanstack/react-query';
import { createPlotDraft, plotDraftKey } from '../src/Plots/plot-form.js';
import { preparePlotSubmission } from '../src/Plots/plot-submission.js';
import { draftStorageKey, interact, setupPlotTests, waitFor } from './helpers/plot-harness.js';

const filename = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg';
const replacement = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg';
const incoming = { latitude: 37.79, longitude: -122.41 };
const response = (name = filename) => ({ data: { filename: name, url: '/upload', headers: {} } });
const draft = () => ({ ...createPlotDraft(), position: { latitude: 37.77, longitude: -122.43 }, locator: 'Gate', addressEdited: true });

test('garden photos upload on selection', async (t) => {
  const { dom, Api, mount, readDraft, revokePreview } = await setupPlotTests(t);
  t.beforeEach(() => dom.window.sessionStorage.setItem(draftStorageKey, JSON.stringify(draft())));
  t.mock.method(Api.assets, 'create', async () => response());
  t.mock.method(Api.assets, 'upload', async () => {});
  t.mock.method(Api.plots, 'create', async () => ({ data: { id: 'pg_saved' } }));
  mockPhoton(t);

  for (const refresh of [false, true]) {
    await t.test(`completed photos can be removed ${refresh ? 'after refresh' : 'before submission'}`, async (t) => {
      const sign = t.mock.method(Api.assets, 'create', async () => response());
      let view = await mount(t);
      await view.upload();
      await waitFor(() => assert.equal(readDraft().photo, filename));
      const preview = view.container.querySelector('img').getAttribute('src');
      assert.equal(readDraft().photoWasSelected, true);
      assert.doesNotMatch(JSON.stringify(readDraft()), /blob:|garden.jpg|\/upload/);
      if (refresh) {
        await view.unmount();
        view = await mount(t);
        await waitFor(() => assert.match(view.container.textContent, /Photo uploaded and attached/));
      }
      await view.click('Remove photo');
      assert.ok(revokePreview.mock.calls.some(({ arguments: args }) => args[0] === preview));
      assert.equal(readDraft().photoWasSelected, false);
      assert.equal(readDraft().photo, '');
      assert.doesNotMatch(view.container.textContent, /Reattach your photo/);
      assert.equal(view.button('Create garden').disabled, false);
      assert.equal(sign.mock.calls.length, 1);
    });
  }

  await t.test('removing a pending photo leaves only its replacement attached', async (t) => {
    const pending = Promise.withResolvers();
    const sign = t.mock.method(Api.assets, 'create', async () => response());
    const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
    const view = await mount(t);
    await view.upload();
    await waitFor(() => assert.equal(upload.mock.calls.length, 1));
    await view.click('Remove photo');
    assert.equal(upload.mock.calls[0].arguments[3].aborted, true);
    assert.equal(readDraft().photoWasSelected, false);
    assert.equal(view.button('Create garden').disabled, false);
    sign.mock.mockImplementation(async () => response(replacement));
    upload.mock.mockImplementation(async () => {});
    await view.upload();
    await waitFor(() => assert.equal(readDraft().photo, replacement));
    await interact(() => pending.resolve());
    assert.equal(readDraft().photo, replacement);
  });

  await t.test('checking a prior staff save waits for upload recovery too', async (t) => {
    const original = draft();
    original.submissionAttempt = { ...preparePlotSubmission(original), hadStaffNote: true };
    dom.window.sessionStorage.setItem(draftStorageKey, JSON.stringify(original));
    const pending = Promise.withResolvers();
    t.mock.method(Api.assets, 'upload', () => pending.promise);
    const check = t.mock.method(Api.plots, 'getSubmission', async () => ({ data: { id: 'pg_saved' } }));
    const view = await mount(t);
    await view.upload();
    assert.equal(view.button('Check for saved garden').disabled, true);
    await view.submit();
    await interact(() => pending.reject(new Error('Failed')));
    await waitFor(() => assert.ok(view.button('Retry upload')));
    assert.equal(view.button('Check for saved garden').disabled, true);
    await view.submit();
    assert.equal(check.mock.calls.length, 0);
    await view.click('Remove photo');
    await view.submit();
    await waitFor(() => assert.equal(check.mock.calls.length, 1));
  });

  await t.test('discarding a draft aborts its upload', async (t) => {
    const pending = Promise.withResolvers();
    const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
    const view = await mount(t);
    await view.upload();
    await waitFor(() => assert.equal(upload.mock.calls.length, 1));
    await view.click('Cancel and discard draft');
    await waitFor(() => assert.ok(view.button('Discard draft')));
    await view.click('Discard draft');
    await waitFor(() => assert.equal(view.path, '/'));
    assert.equal(upload.mock.calls[0].arguments[3].aborted, true);
    await interact(() => pending.resolve());
    assert.equal(readDraft(), null);
  });

  await t.test('invalid garden fields allow photo uploads but prevent submission', async (t) => {
    dom.window.sessionStorage.setItem(draftStorageKey, JSON.stringify({ ...createPlotDraft(), addressEdited: true }));
    const create = t.mock.method(Api.plots, 'create');
    const view = await mount(t);
    await view.upload();
    await waitFor(() => assert.equal(readDraft().photo, filename));
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Describe exactly where/));
    assert.equal(create.mock.callCount(), 0);
    assert.equal(readDraft().photoWasSelected, true);
  });

  await t.test('upload permits edits, blocks early submits and reuses the file on save', async (t) => {
    const putting = Promise.withResolvers();
    const saving = Promise.withResolvers();
    const upload = t.mock.method(Api.assets, 'upload', () => putting.promise);
    const create = t.mock.method(Api.plots, 'create', () => saving.promise);
    const view = await mount(t);
    await waitFor(() => assert.equal(view.field('Where exactly is it?').value, 'Gate'));
    const id = readDraft().submissionId;
    await view.upload();
    await waitFor(() => assert.equal(upload.mock.calls.length, 1));
    assert.match(view.container.textContent, /Uploading photo/);
    assert.doesNotMatch(view.container.textContent, /Reattach your photo/);
    assert.equal(view.button('Create garden').disabled, true);
    assert.equal(view.button('Create garden').closest('fieldset').disabled, false);
    assert.equal(view.button('Remove photo').disabled, false);
    await view.click('Create garden');
    await view.submit();
    assert.equal(create.mock.calls.length, 0);
    await view.change('Where exactly is it?', 'Blue gate');
    await interact(() => putting.resolve());
    await waitFor(() => assert.equal(view.button('Create garden').disabled, false));
    assert.equal(readDraft().photo, filename);
    assert.equal(readDraft().locator, 'Blue gate');
    assert.equal(create.mock.calls.length, 0);
    await view.submit();
    await waitFor(() => assert.equal(create.mock.calls.length, 1));
    await view.submit();
    assert.equal(create.mock.calls.length, 1);
    assert.equal(upload.mock.calls.length, 1);
    assert.equal(view.button('Remove photo').disabled, true);
    await view.navigate('/plots/new', { state: { mapPosition: incoming } });
    await waitFor(() => assert.match(view.container.textContent, /You have an unfinished garden/));
    assert.equal(view.button('Discard draft and start here').disabled, true);
    await view.click('Discard draft and start here');
    assert.equal(readDraft().submissionId, id);
    assert.deepEqual(create.mock.calls[0].arguments[0].Photos, [filename]);
    assert.equal(create.mock.calls[0].arguments[0]['Location Description'], 'Blue gate');
    assert.equal(create.mock.calls[0].arguments[0].submissionId, id);
    await interact(() => saving.resolve({ data: { id: 'pg_photo' } }));
    await waitFor(() => assert.equal(view.path, '/plots/pg_photo'));
  });

  for (const choice of ['retry', 'remove']) {
    await t.test(`failed upload keeps the local selection for ${choice}`, async (t) => {
      const pending = Promise.withResolvers();
      const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
      const create = t.mock.method(Api.plots, 'create', async () => ({ data: { id: 'pg_retried' } }));
      const view = await mount(t);
      await waitFor(() => assert.equal(view.field('Where exactly is it?').value, 'Gate'));
      await view.upload();
      const preview = view.container.querySelector('img').getAttribute('src');
      await waitFor(() => assert.equal(upload.mock.calls.length, 1));
      await interact(() => pending.reject(new Error('Unavailable')));
      await waitFor(() => assert.match(view.container.textContent, /Photo upload failed/));
      assert.equal(create.mock.calls.length, 0);
      assert.equal(view.container.querySelector('img').getAttribute('src'), preview);
      assert.equal(view.button('Create garden').disabled, true);
      assert.doesNotMatch(view.container.textContent, /Reattach your photo/);
      await view.submit();
      assert.equal(create.mock.calls.length, 0);
      if (choice === 'retry') {
        upload.mock.mockImplementation(async () => {});
        await view.click('Retry upload');
        await waitFor(() => assert.equal(readDraft().photo, filename));
      } else await view.click('Remove photo');
      assert.equal(view.button('Create garden').disabled, false);
      await view.submit();
      await waitFor(() => assert.equal(view.path, '/plots/pg_retried'));
      assert.equal(upload.mock.calls.length, choice === 'retry' ? 2 : 1);
      assert.deepEqual(create.mock.calls[0].arguments[0].Photos, choice === 'retry' ? [filename] : undefined);
    });
  }

  for (const refresh of [false, true]) {
    await t.test(`a lost save response reuses the completed upload ${refresh ? 'after refresh' : 'in the same form'}`, async (t) => {
      const original = { ...draft(), addressEdited: false };
      dom.window.sessionStorage.setItem(draftStorageKey, JSON.stringify(original));
      const sign = t.mock.method(Api.assets, 'create', async () => response());
      const upload = t.mock.method(Api.assets, 'upload', async () => {});
      const create = t.mock.method(Api.plots, 'create', async () => { throw new ApiError('Save response lost'); });
      const addressKey = ['nearby-address', '37.77000', '-122.43000'];
      let view = await mount(t, { queryData: [[addressKey, { position: original.position, address: 'Custom suggested address' }]] });
      await waitFor(() => assert.equal(view.field('Garden title').value, 'Custom suggested address · Gate'));
      await view.upload();
      await waitFor(() => assert.equal(readDraft().photo, filename));
      await view.submit();
      await waitFor(() => assert.match(view.container.textContent, /Save response lost/));
      const sent = create.mock.calls[0].arguments[0];
      assert.equal(readDraft().photo, filename);
      if (refresh) {
        await view.unmount();
        view = await mount(t);
        await waitFor(() => assert.match(view.container.textContent, /Photo uploaded and attached/));
      }
      create.mock.mockImplementation(async () => ({ data: { id: 'pg_recovered' } }));
      await view.submit();
      await waitFor(() => assert.equal(view.path, '/plots/pg_recovered'));
      assert.equal(sign.mock.calls.length, 1);
      assert.equal(upload.mock.calls.length, 1);
      assert.deepEqual(create.mock.calls[1].arguments[0], sent);
    });
  }

  await t.test('offline signing fails visibly and refresh offers recovery', async (t) => {
    const sign = t.mock.method(Api.assets, 'create', async () => { throw new Error('Offline'); });
    let view = await mount(t);
    t.after(() => onlineManager.setOnline(true));
    onlineManager.setOnline(false);
    await view.upload();
    await waitFor(() => assert.ok(view.button('Retry upload')));
    assert.equal(sign.mock.calls.length, 1);
    assert.equal(view.button('Create garden').disabled, true);
    await view.unmount();
    onlineManager.setOnline(true);
    view = await mount(t);
    await waitFor(() => assert.match(view.container.textContent, /Reattach your photo/));
    assert.equal(view.button('Create garden').disabled, true);
  });

  await t.test('refresh during upload requires reattachment or explicit opt-out', async (t) => {
    const create = t.mock.method(Api.plots, 'create');
    const pending = Promise.withResolvers();
    const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
    let view = await mount(t);
    await waitFor(() => assert.equal(view.field('Where exactly is it?').value, 'Gate'));
    const id = readDraft().submissionId;
    await view.upload();
    await waitFor(() => assert.equal(upload.mock.calls.length, 1));
    await view.unmount();
    await interact(() => pending.resolve());
    view = await mount(t);
    await waitFor(() => assert.match(view.container.textContent, /Reattach your photo/));
    assert.equal(view.field('Where exactly is it?').value, 'Gate');
    assert.equal(readDraft().submissionId, id);
    assert.equal(view.button('Create garden').disabled, true);
    await view.submit();
    assert.equal(create.mock.callCount(), 0);
    await view.click('Continue without photo');
    await view.submit();
    await waitFor(() => assert.equal(view.path, '/plots/pg_saved'));
    assert.equal(create.mock.callCount(), 1);
    assert.equal(create.mock.calls[0].arguments[0].Photos, undefined);
  });

  for (const phase of ['sign', 'put']) {
    for (const outcome of ['success', 'failure']) {
      await t.test(`leaving during ${phase} ignores late ${outcome} and preserves a newer draft`, async (t) => {
        const pending = Promise.withResolvers();
        const sign = t.mock.method(Api.assets, 'create', () => phase === 'sign' ? pending.promise : Promise.resolve(response()));
        const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
        const create = t.mock.method(Api.plots, 'create', async () => ({ data: { id: 'pg_unexpected' } }));
        let view = await mount(t);
        await waitFor(() => assert.equal(view.field('Where exactly is it?').value, 'Gate'));
        await view.upload();
        const preview = view.container.querySelector('img').getAttribute('src');
        await waitFor(() => assert.equal(phase === 'sign' ? sign.mock.calls.length : upload.mock.calls.length, 1));
        const signal = phase === 'sign' ? sign.mock.calls[0].arguments[1] : upload.mock.calls[0].arguments[3];
        await view.unmount();
        assert.equal(signal.aborted, true);
        assert.ok(revokePreview.mock.calls.some(({ arguments: args }) => args[0] === preview));
        const newer = { ...draft(), name: 'New garden', nameEdited: true };
        dom.window.sessionStorage.setItem(draftStorageKey, JSON.stringify(newer));
        view = await mount(t);
        await waitFor(() => assert.equal(view.field('Garden title').value, newer.name));
        await interact(() => outcome === 'success' ? pending.resolve(response()) : pending.reject(new Error('Late failure')));
        assert.equal(create.mock.calls.length, 0);
        assert.deepEqual(readDraft(), newer);
        if (phase === 'sign') assert.equal(upload.mock.calls.length, 0, 'aborted signing cannot start a PUT');
      });
    }
  }

  await t.test('a recovered draft rejects drops until the map choice is resolved', async (t) => {
    const sign = t.mock.method(Api.assets, 'create', async () => response());
    const view = await mount(t, { initialEntry: { pathname: '/plots/new', state: { mapPosition: incoming } } });
    await waitFor(() => assert.match(view.container.textContent, /You have an unfinished garden/));
    const original = readDraft();
    await view.dropPhoto();
    assert.equal(sign.mock.callCount(), 0);
    assert.deepEqual(readDraft(), original);
    await view.click('Keep existing draft');
    await view.dropPhoto();
    await waitFor(() => assert.equal(readDraft().photo, filename));
    assert.equal(sign.mock.callCount(), 1);
  });

  for (const choice of ['Keep existing draft', 'Discard draft and start here']) {
    await t.test(`uploads in progress respect the map choice: ${choice}`, async (t) => {
      const pending = Promise.withResolvers();
      const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
      const view = await mount(t);
      await waitFor(() => assert.equal(view.field('Where exactly is it?').value, 'Gate'));
      await view.upload();
      await waitFor(() => assert.equal(upload.mock.calls.length, 1));
      const preview = view.container.querySelector('img').getAttribute('src');
      await view.navigate('/plots/new', { state: { mapPosition: incoming } });
      await waitFor(() => assert.match(view.container.textContent, /You have an unfinished garden/));
      const before = readDraft();
      await view.click(choice);
      if (choice.startsWith('Discard')) {
        assert.notEqual(readDraft().submissionId, before.submissionId);
        assert.equal(readDraft().photoWasSelected, false);
        assert.equal(view.container.querySelector('img'), null);
        assert.ok(revokePreview.mock.calls.some(({ arguments: args }) => args[0] === preview));
        await view.change('Where exactly is it?', 'New garden');
      }
      assert.equal(upload.mock.calls[0].arguments[3].aborted, choice.startsWith('Discard'));
      await interact(() => pending.resolve());
      assert.equal(readDraft().photo, choice.startsWith('Keep') ? filename : '');
      assert.equal(view.button('Create garden').disabled, false);
      await view.submit();
      await waitFor(() => assert.equal(view.path, '/plots/pg_saved'));
      assert.equal(upload.mock.calls.length, 1);
    });
  }

  for (const choice of ['reattach', 'continue']) {
    await t.test(`missing photo keeps attempted suggestions after refresh: ${choice}`, async (t) => {
      const original = { ...draft(), addressEdited: false, photo: filename, photoWasSelected: true };
      const address = '440 5th Avenue, San Francisco';
      original.submissionAttempt = preparePlotSubmission(original, { position: original.position, address });
      const sent = original.submissionAttempt.payload;
      dom.window.sessionStorage.setItem(draftStorageKey, JSON.stringify(original));
      mockPhoton(t, async () => { throw new Error('Address lookup unavailable'); });
      t.mock.method(Api.assets, 'create', async () => response(replacement));
      const create = t.mock.method(Api.plots, 'create', async () => { throw new ApiError('Missing', { status: 422, issues: [{ path: 'Photos', message: 'Photo missing' }] }); });
      let view = await mount(t);
      await waitFor(() => assert.equal(view.field('Address or cross street').value, address));
      await view.submit();
      await waitFor(() => assert.match(view.container.textContent, /Reattach your photo/));
      assert.equal(view.field('Address or cross street').value, address);
      assert.equal(view.field('Garden title').value, sent['Pocket Garden Name']);
      await view.unmount();
      view = await mount(t);
      await waitFor(() => assert.equal(view.field('Address or cross street').value, address));
      if (choice === 'reattach') {
        await view.upload();
        await waitFor(() => assert.equal(readDraft().photo, replacement));
      } else await view.click('Continue without photo');
      create.mock.mockImplementation(async () => ({ data: { id: 'pg_preserved' } }));
      await view.submit();
      await waitFor(() => assert.equal(view.path, '/plots/pg_preserved'));
      assert.deepEqual(JSON.parse(JSON.stringify(create.mock.calls[1].arguments[0])), JSON.parse(JSON.stringify({ ...sent, Photos: choice === 'reattach' ? [replacement] : undefined })));
    });

    await t.test(`missing completed photo recovery: ${choice}`, async (t) => {
      const original = { ...draft(), photo: filename, photoWasSelected: true, name: 'My title', nameEdited: true };
      dom.window.sessionStorage.setItem(draftStorageKey, JSON.stringify(original));
      const sign = t.mock.method(Api.assets, 'create', async () => response(replacement));
      const create = t.mock.method(Api.plots, 'create', async () => { throw new ApiError('Missing', { status: 422, issues: [{ path: 'Photos', message: 'Photo missing. Reattach it or continue without a photo.' }] }); });
      const view = await mount(t);
      await waitFor(() => assert.match(view.container.textContent, /Photo uploaded and attached/));
      await view.submit();
      await waitFor(() => assert.match(view.container.textContent, /Reattach your photo/));
      assert.equal(sign.mock.calls.length, 0);
      assert.equal(readDraft().photo, '');
      assert.equal(readDraft().submissionId, original.submissionId);
      assert.equal(view.field('Garden title').value, original.name);
      if (choice === 'reattach') {
        await view.upload();
        await waitFor(() => assert.equal(readDraft().photo, replacement));
      } else await view.click('Continue without photo');
      assert.doesNotMatch(view.container.textContent, /Photo missing/);
      create.mock.mockImplementation(async () => ({ data: { id: 'pg_photo_recovered' } }));
      await view.submit();
      await waitFor(() => assert.equal(view.path, '/plots/pg_photo_recovered'));
      assert.equal(sign.mock.calls.length, choice === 'reattach' ? 1 : 0);
      assert.deepEqual(create.mock.calls[1].arguments[0].Photos, choice === 'reattach' ? [replacement] : undefined);
    });
  }

  await t.test('server photo validation releases the local preview and requires a new choice', async (t) => {
    t.mock.method(Api.plots, 'create', async () => { throw new ApiError('Rejected', { status: 422, issues: [{ path: 'Photos', message: 'Choose another photo' }] }); });
    const view = await mount(t);
    await waitFor(() => assert.equal(view.field('Where exactly is it?').value, 'Gate'));
    const id = readDraft().submissionId;
    await view.upload();
    await waitFor(() => assert.equal(readDraft().photo, filename));
    const preview = view.container.querySelector('img').getAttribute('src');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Reattach your photo/));
    assert.equal(readDraft().photo, '');
    assert.equal(readDraft().submissionId, id);
    assert.equal(view.container.querySelector('img'), null);
    assert.ok(revokePreview.mock.calls.some(({ arguments: args }) => args[0] === preview));
    assert.equal(view.button('Create garden').disabled, true);
  });

  await t.test('server upload errors keep selection retryable without losing fields', async (t) => {
    t.mock.method(Api.assets, 'create', async () => { throw new ApiError('Rejected', { status: 422, issues: [{ message: 'Choose a photo up to 10 MiB.' }] }); });
    const create = t.mock.method(Api.plots, 'create', async () => ({ data: { id: 'pg_unexpected' } }));
    const view = await mount(t);
    await waitFor(() => assert.equal(view.field('Where exactly is it?').value, 'Gate'));
    await view.upload();
    await waitFor(() => assert.match(view.container.textContent, /Choose a photo up to 10 MiB/));
    assert.equal(view.field('Where exactly is it?').value, 'Gate');
    assert.equal(view.button('Create garden').disabled, true);
    await view.submit();
    assert.equal(create.mock.calls.length, 0);
    assert.ok(view.container.querySelector('img'));
    await view.click('Remove photo');
    assert.equal(readDraft().photoWasSelected, false);
  });

  await t.test('failed profile resolution cannot open an anonymous draft', async (t) => {
    const refetchProfile = t.mock.fn();
    const view = await mount(t, { user: null, profileError: new Error('Unavailable'), refetchProfile });
    assert.ok(!view.container.querySelector('form'));
    await view.click('Try again');
    assert.equal(refetchProfile.mock.callCount(), 1);
  });

  await t.test('anonymous drafts require explicit development access', async (t) => {
    const denied = await mount(t, { user: null });
    assert.match(denied.container.textContent, /A verified account is needed/);
    await denied.unmount();
    const view = await mount(t, { user: null, queryData: [[['plot-capabilities'], { canCreatePlot: true, allowAnonymous: true }]] });
    await view.upload();
    await waitFor(() => assert.equal(readDraft('anonymous').photo, filename));
    assert.equal(readDraft().photo, '');
  });

  await t.test('a failed background access check preserves the upload and unsaved staff note', async (t) => {
    const pending = Promise.withResolvers();
    const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
    const access = t.mock.method(Api.plots, 'capabilities', async () => { throw new Error('Offline'); });
    const view = await mount(t, { user: { id: 'admin', isAdmin: true, emailVerified: true } });
    await view.change('Staff-only permission notes', 'Private note');
    await view.upload();
    await waitFor(() => assert.equal(upload.mock.callCount(), 1));
    await interact(() => view.client.invalidateQueries({ queryKey: ['plot-capabilities'] }));
    await waitFor(() => assert.equal(view.client.getQueryState(['plot-capabilities']).status, 'error'));
    assert.equal(upload.mock.calls[0].arguments[3].aborted, false);
    await interact(() => pending.resolve());
    await waitFor(() => assert.equal(readDraft('admin').photo, filename));
    assert.equal(view.button('Create garden').disabled, true);
    access.mock.mockImplementation(async () => ({ data: { canCreatePlot: true, canAssignCarers: true } }));
    await view.click('Retry access check');
    await waitFor(() => assert.equal(view.button('Create garden').disabled, false));
    assert.equal(view.field('Staff-only permission notes').value, 'Private note');
  });

  await t.test('unsubmitted uploaded photos stay isolated per account in the same tab', async (t) => {
    dom.window.sessionStorage.setItem(plotDraftKey('first-account'), JSON.stringify(draft()));
    const create = t.mock.method(Api.plots, 'create', async () => ({ data: { id: 'pg_isolated' } }));
    const view = await mount(t, { account: 'first-account' });
    await view.upload();
    await waitFor(() => assert.equal(readDraft('first-account').photo, filename));
    await view.switchAccount('second-account');
    assert.equal(view.field('Where exactly is it?').value, '');
    assert.doesNotMatch(view.container.textContent, /Photo uploaded and attached|Reattach your photo/);
    assert.equal(readDraft('second-account'), null);

    const pending = Promise.withResolvers();
    t.mock.method(Api.assets, 'create', async () => response(replacement));
    const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
    await view.upload();
    await waitFor(() => assert.equal(upload.mock.calls.length, 1));
    await view.switchAccount('first-account');
    assert.equal(upload.mock.calls[0].arguments[3].aborted, true);
    await interact(() => pending.resolve());
    assert.equal(readDraft('second-account').photo, '');
    assert.match(view.container.textContent, /Photo uploaded and attached/);
    assert.equal(view.field('Where exactly is it?').value, 'Gate');
    await view.submit();
    await waitFor(() => assert.equal(view.path, '/plots/pg_isolated'));
    assert.deepEqual(create.mock.calls[0].arguments[0].Photos, [filename]);
  });
});
