import { plotPhotosOptions } from '../src/plots.js';
import { ApiError } from '../src/api-error.js';
import { test } from 'node:test';
import { plotPlantQueryOptions } from '../src/plots.js';
import assert from 'node:assert/strict';
import { maintenanceCapabilitiesOptions, maintenanceHistoryOptions, maintenanceRecordKey, maintenanceRecordOptions, maintenanceViewerKey } from '../src/Maintenance/maintenance-queries.js';
import { interact, setupPlotTests, testAccount, testViewerKey, waitFor } from './helpers/plot-harness.js';
import { draftFromRecord, draftKey as accountDraftKey, editMaintenancePayload } from '../src/Maintenance/maintenance-draft.js';

const draftKey = (plotId, recordId) => accountDraftKey(recordId ? testViewerKey : testAccount, plotId, recordId);
const recordKey = id => maintenanceRecordOptions(id, testViewerKey).queryKey;
const capabilityKey = maintenanceCapabilitiesOptions(testViewerKey).queryKey;

test('plant patches identify retained rows and omit their unchanged quantities', () => {
  const record = {
    version: 1,
    activity: ['Planted'],
    observations: [],
    photos: [],
    plants: [{ id: 'first-row', plantId: 'poppy', quantity: 0 }, { id: 'second-row', plantId: 'poppy', quantity: 2 }],
  };
  const draft = draftFromRecord(record);
  assert.equal(editMaintenancePayload(draft).plants, undefined);
  draft.plants = [draft.plants[0], { ...draft.plants[1], quantity: '' }, { plantId: 'yarrow', quantity: 3 }];
  assert.deepEqual(editMaintenancePayload(draft).plants, [
    { id: 'first-row' }, { id: 'second-row', quantity: null }, { plantId: 'yarrow', quantity: 3 },
  ]);
});

test('maintenance composer recovers interrupted saves', async (t) => {
  const { Api, dom, mount, clearAccountQueries } = await setupPlotTests(t);
  await t.test('sensitive submissions explain privacy and show only the returned public status', async (t) => {
    const plot = { id: 'recPrivate', stage: 'active' };
    const summary = 'Garden damage reported. Attention needed.';
    const { data } = await Api.maintenance.capabilities();
    const filename = '55555555-aaaa-4555-8555-555555555555.jpg';
    t.mock.method(Api.assets, 'create', async () => ({ data: { filename, url: '/upload', headers: {} } }));
    t.mock.method(Api.assets, 'upload', async () => ({}));
    const create = t.mock.method(Api.maintenance, 'create', async () => ({ data: { id: 'private', publicSummary: summary, photos: [], activity: [], observations: [], notes: null, plants: [] } }));
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}/updates/new`,
      queryData: [[['plot', plot.id], plot], [capabilityKey, { ...data, canManage: false, canManageSensitive: false }]],
    });
    const choice = await waitFor(() => view.getByRole('checkbox', { name: 'Vandalism' }));
    await interact(() => choice.click());
    assert.match(view.container.textContent, /Only Pocket Gardens staff/);
    await view.change('Anything to add?', 'Private evidence');
    await view.upload();
    await waitFor(() => assert.match(view.container.textContent, /Ready to save/));
    await view.submit();
    await waitFor(() => assert.ok(view.container.textContent.includes(summary)));
    assert.doesNotMatch(view.container.textContent, /Private evidence|Vandalism|photos attached/);
    const payload = create.mock.calls[0].arguments[0];
    assert.deepEqual(payload.observations, ['Vandalism']);
    assert.equal(payload.notes, 'Private evidence');
    assert.deepEqual(payload.photos, [{ upload: filename }]);
    assert.equal(dom.window.sessionStorage.getItem(draftKey(plot.id)), null);
  });

  await t.test('a redacted record never opens in the editor even with development management enabled', async (t) => {
    const plot = { id: 'recRestricted', stage: 'active' };
    const record = { id: 'restricted', plotId: plot.id, publicSummary: 'Garden damage reported. Attention needed.' };
    const { data } = await Api.maintenance.capabilities();
    const capabilities = { ...data, canManageSensitive: false, allowAnonymous: true };
    const key = recordKey(record.id);
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`,
      queryData: [[['plot', plot.id], plot], [capabilityKey, capabilities], [key, record]],
    });
    await waitFor(() => assert.match(view.container.textContent, /Only administrators can edit/));
    assert.equal(view.container.querySelector('form'), null);
    await interact(() => view.client.setQueryData(key, { ...record, version: 2, publicSummary: null, observations: [], activity: [], photos: [], plants: [] }));
    await waitFor(() => view.getByRole('checkbox', { name: 'Plants look dry' }));
    assert.doesNotMatch(view.container.textContent, /Vandalism|Plants taken/);
  });

  await t.test('publishing remaining content and erasing photos require one combined confirmation', async (t) => {
    const plot = { id: 'recPublish', stage: 'active' };
    const record = { id: 'incident', plotId: plot.id, planting: 'Legacy planting details', estNextVisit: '2026-12-10', version: 1, date: '2026-09-02', notes: 'Checked', activity: [], observations: ['Vandalism'], photos: [{ id: 'photo', url: '/photo.jpg' }], plants: [] };
    const update = t.mock.method(Api.maintenance, 'update', async (id, payload) => ({ data: { ...record, ...payload, version: 2 } }));
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`,
      queryData: [[['plot', plot.id], plot], [recordKey(record.id), record]],
    });
    const choice = await waitFor(() => view.getByRole('checkbox', { name: 'Vandalism' }));
    await interact(() => choice.click());
    await view.submit();
    await view.click('Keep editing');
    assert.equal(update.mock.calls.length, 0);
    await view.click('Remove attached photo 1');
    await view.submit();
    await waitFor(() => view.button('Publish and erase photos'));
    const dialog = dom.window.document.querySelector('[role="dialog"]');
    assert.match(dialog.textContent, /remaining details and photos public/);
    assert.match(dialog.textContent, /Legacy planting details/);
    assert.match(dialog.textContent, /2026-12-10/);
    assert.match(dialog.textContent, /permanently erase the removed photos/);
    assert.equal(update.mock.calls.length, 0);
    await view.click('Publish and erase photos');
    await waitFor(() => assert.match(view.container.textContent, /Update corrected/));
    assert.equal(update.mock.calls.length, 1);
    const payload = update.mock.calls[0].arguments[1];
    assert.deepEqual(payload.photos, []);
    assert.deepEqual(payload.observations, []);
  });

  await t.test('observations remain exclusive and another update starts with a fresh draft', async (t) => {
    const plot = { id: 'recPlotObservations', stage: 'active' };
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => ({ data: { ...payload, id: 'saved-observations' } }));
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/new`, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.equal(view.field('When did this happen?').value, '2026-11-15'));
    assert.equal(dom.window.sessionStorage.getItem(draftKey(plot.id)), null);
    const { getByRole } = view;
    const quiet = getByRole('checkbox', { name: 'Nothing stood out' });
    const dry = getByRole('checkbox', { name: 'Plants look dry' });
    const canUnload = () => dom.window.dispatchEvent(new dom.window.Event('beforeunload', { cancelable: true }));

    assert.equal(canUnload(), true);
    await interact(() => dry.click());
    assert.equal(canUnload(), false);
    await interact(() => quiet.click());
    assert.equal(quiet.getAttribute('aria-checked'), 'true');
    assert.equal(dry.getAttribute('aria-checked'), 'false');
    await interact(() => dry.click());
    assert.equal(quiet.getAttribute('aria-checked'), 'false');
    assert.equal(dry.getAttribute('aria-checked'), 'true');
    await view.click('Add this update');
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.equal(canUnload(), true);
    const [first] = create.mock.calls[0].arguments;
    assert.deepEqual(first.observations, ['Plants look dry']);
    assert.equal(dom.window.sessionStorage.getItem(draftKey(plot.id)), null);

    await view.click('Add another update');
    assert.doesNotMatch(view.container.textContent, /Update saved/);
    getByRole('checkbox', { name: 'Plants look dry', checked: false });
    await interact(() => getByRole('checkbox', { name: 'Nothing stood out' }).click());
    await view.click('Add this update');
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    const [second] = create.mock.calls[1].arguments;
    assert.deepEqual(second.observations, ['Nothing stood out']);
    assert.notEqual(second.submissionId, first.submissionId);
  });

  await t.test('same-tab restoration retries the original submitted payload', async (t) => {
    const plot = { id: 'recPlotAlpha', stage: 'active', 'Pocket Garden Name': 'Alpha' };
    const responses = [];
    const storedAttempts = [];
    const detailKey = plotPlantQueryOptions('legacy', 'plant').queryKey;
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => {
      responses.push(payload);
      storedAttempts.push(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id)))?.attempt);
      if (responses.length === 1) throw new Error('Lost response');
      return { data: { id: 'saved', activity: payload.activity, observations: payload.observations, notes: payload.notes } };
    });
    const options = { initialEntry: '/plots/recPlotAlpha/updates/new', queryData: [[['plot', plot.id], plot]] };
    const first = await mount(t, options);
    await waitFor(() => assert.equal(first.field('When did this happen?').value, '2026-11-15'));
    await first.change('Anything to add?', 'No weeds today');
    await first.submit();
    await waitFor(() => assert.equal(create.mock.calls.length, 1));
    assert.deepEqual(storedAttempts[0], responses[0]);
    await waitFor(() => assert.match(first.container.textContent, /Unable to save/));
    assert.ok(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id))).attempt);
    await first.unmount();
    const second = await mount(t, {
      ...options,
      queryData: [[['plot', plot.id], { ...plot, stage: 'archived' }], [detailKey, { garden: plot }]],
    });
    await waitFor(() => assert.equal(second.field('Anything to add?').value, 'No weeds today'));
    assert.equal(second.button('Try again').disabled, false);
    await second.click('Try again');
    await waitFor(() => assert.match(second.container.textContent, /Update saved/));
    await waitFor(() => assert.equal(second.client.getQueryState(detailKey).isInvalidated, true));
    assert.deepEqual(responses[0], responses[1]);
    assert.equal(dom.window.sessionStorage.getItem(draftKey(plot.id)), null);
  });

  await t.test('a blocked attempt write prevents the save and leaves the draft editable', async (t) => {
    const plot = { id: 'recPlotStorageFailure', stage: 'active' };
    const key = draftKey(plot.id);
    const storage = Object.getPrototypeOf(dom.window.sessionStorage);
    const write = storage.setItem;
    let blockAttempt = true;
    t.mock.method(storage, 'setItem', function (name, value) {
      if (blockAttempt && name === key && JSON.parse(value).attempt) throw new dom.window.DOMException('Full', 'QuotaExceededError');
      write.call(this, name, value);
    });
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => {
      assert.deepEqual(JSON.parse(dom.window.sessionStorage.getItem(key)).attempt, payload);
      return { data: { ...payload, id: 'saved-after-storage-recovery' } };
    });
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/new`, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.ok(view.field('Anything to add?')));
    await view.change('Anything to add?', 'A draft that must survive refresh');
    await view.click('Add this update');
    await waitFor(() => assert.match(view.container.textContent, /could not store your draft/));
    assert.equal(create.mock.calls.length, 0);
    assert.equal(view.field('Anything to add?').disabled, false);
    assert.equal(JSON.parse(dom.window.sessionStorage.getItem(key)).attempt, null);
    blockAttempt = false;
    await view.click('Add this update');
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.equal(create.mock.calls.length, 1);
  });

  await t.test('a reopened form watches the save already in flight for its draft', async (t) => {
    const plot = { id: 'recPlotReopenPending', stage: 'active' };
    const path = `/plots/${plot.id}/updates/new`;
    const pending = Promise.withResolvers();
    const create = t.mock.method(Api.maintenance, 'create', () => pending.promise);
    const view = await mount(t, { initialEntry: path, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.ok(view.field('Anything to add?')));
    await view.change('Anything to add?', 'Saving while away');
    await view.click('Add this update');
    await waitFor(() => assert.equal(create.mock.calls.length, 1));
    await view.navigate('/');
    await view.navigate(path);
    await waitFor(() => assert.equal(view.field('Anything to add?').disabled, true));
    await view.submit();
    assert.equal(create.mock.calls.length, 1);
    await interact(() => pending.resolve({ data: { ...create.mock.calls[0].arguments[0], id: 'saved-while-away' } }));
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.equal(dom.window.sessionStorage.getItem(draftKey(plot.id)), null);
  });

  await t.test('a restored draft can remove activities after its garden is paused', async (t) => {
    const plot = { id: 'recPlotPaused', stage: 'active' };
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => ({ data: { ...payload, id: 'saved-paused' } }));
    const options = {
      initialEntry: `/plots/${plot.id}/updates/new`,
      queryData: [[['plot', plot.id], plot]],
    };
    const first = await mount(t, options);
    await waitFor(() => assert.equal(first.field('When did this happen?').value, '2026-11-15'));
    await first.change('Anything to add?', 'A note for the paused garden');
    await interact(() => first.getByRole('checkbox', { name: 'Watered' }).click());
    await first.unmount();

    const second = await mount(t, {
      ...options,
      queryData: [[['plot', plot.id], { ...plot, stage: 'paused' }]],
    });
    await waitFor(() => assert.equal(second.field('Anything to add?').value, 'A note for the paused garden'));
    assert.equal(second.button('Add this update').disabled, true);
    await second.click('Remove work selections');
    await second.click('Add this update');
    await waitFor(() => assert.match(second.container.textContent, /Update saved/));
    assert.deepEqual(create.mock.calls[0].arguments[0].activity, []);
    assert.equal(create.mock.calls[0].arguments[0].notes, 'A note for the paused garden');
  });

  await t.test('a legacy garden link migrates a draft to the canonical garden ID', async (t) => {
    const legacyId = 'recPlotAlias';
    const plot = { id: '77777777-7777-4777-8777-777777777777', stage: 'active' };
    const legacyKey = draftKey(legacyId);
    const attempt = { submissionId: 'existing-draft', plotId: legacyId, notes: 'Keep this note' };
    const draft = { ...attempt, date: '2026-11-15', activity: [], observations: [], plants: [], photos: [], attempt };
    dom.window.sessionStorage.setItem(legacyKey, JSON.stringify(draft));
    const queryData = [[['plot', legacyId], plot], [['plot', plot.id], plot]];
    const view = await mount(t, { initialEntry: `/plots/${legacyId}/updates/new`, queryData });
    await waitFor(() => assert.equal(view.field('Anything to add?').value, 'Keep this note'));
    await view.navigate(`/plots/${plot.id}/updates/new`);
    await waitFor(() => assert.equal(view.field('Anything to add?').value, 'Keep this note'));
    assert.equal(dom.window.sessionStorage.getItem(legacyKey), null);
    assert.deepEqual(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id))).attempt, attempt);
  });

  await t.test('a save that finishes after leaving refreshes History and in-flight photos and clears the draft', async (t) => {
    const plot = { id: 'recPlotLateSave', stage: 'active', plants: [] };
    const internalId = '11111111-1111-4111-8111-111111111111';
    const capabilities = (await Api.maintenance.capabilities()).data;
    const pending = Promise.withResolvers();
    const create = t.mock.method(Api.maintenance, 'create', () => pending.promise);
    let records = [];
    const initialPhotos = Promise.withResolvers();
    t.after(() => initialPhotos.resolve({ data: { visits: [] } }));
    const gallery = t.mock.method(Api.plots, 'photos', async () => records.length ? { data: { visits: records } } : initialPhotos.promise);
    t.mock.method(Api.maintenance, 'index', async () => ({ data: records, headers: {} }));
    t.mock.method(Api.plots, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, {
      initialEntry: `/plots/${internalId}/updates/new`,
      showHome: true,
      queryData: [[['plot', internalId], plot], [['plot', plot.id], plot], [capabilityKey, { ...capabilities, canManage: false }]],
    });
    await waitFor(() => assert.equal(view.field('When did this happen?').value, '2026-11-15'));
    await view.change('Anything to add?', 'Watered before leaving');
    await view.click('Add this update');
    await waitFor(() => assert.equal(create.mock.calls.length, 1));

    await view.navigate(`/plots/${plot.id}?tab=updates`);
    await waitFor(() => assert.match(view.container.textContent, /No updates recorded yet/));
    assert.equal(gallery.mock.calls.length, 1);
    assert.equal(view.button('Resume update draft').getAttribute('href'), `/plots/${plot.id}/updates/new`);
    assert.ok(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id))).attempt);
    assert.equal(view.button('Photo update').getAttribute('href'), `/plots/${plot.id}/updates/new?quick=photo`);
    await interact(() => {
      const [payload] = create.mock.calls[0].arguments;
      const saved = { ...payload, id: 'saved-late', photos: [{ id: 'new', url: '/new.jpg' }], credit: 'Community contributor', createdAt: '2026-11-15T12:00:00Z' };
      records = [saved];
      pending.resolve({ data: saved });
    });
    await waitFor(() => assert.match(view.container.textContent, /Watered before leaving/));
    await waitFor(() => view.button('View photo (1)'));
    assert.equal(dom.window.sessionStorage.getItem(draftKey(plot.id)), null);
    assert.equal(view.button('Add an update').getAttribute('href'), `/plots/${plot.id}/updates/new`);
    assert.doesNotMatch(view.container.textContent, /Edit update|Delete update/);
  });

  await t.test('quick photo saves one photo and can expand into the same detailed draft', async (t) => {
    const plot = { id: 'recPlotPhoto', stage: 'active', 'Pocket Garden Name': 'Photo garden' };
    t.mock.method(Api.assets, 'create', async () => ({ data: { filename: '55555555-aaaa-4555-8555-555555555555.jpg', url: '/upload', headers: {} } }));
    t.mock.method(Api.assets, 'upload', async () => ({}));
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => ({ data: { id: 'photo-save', ...payload } }));
    const view = await mount(t, { initialEntry: { pathname: '/plots/recPlotPhoto/updates/new', search: '?quick=photo&source=map', hash: '#visit', state: { gardenReturnKey: 'garden' } }, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.match(view.container.textContent, /Take or choose photos/));
    await view.upload();
    await waitFor(() => assert.match(view.container.textContent, /Ready to save/));
    await view.click('Add more details');
    assert.equal(view.location.search, '?source=map');
    assert.equal(view.location.hash, '#visit');
    assert.equal(view.location.state.gardenReturnKey, 'garden');
    await waitFor(() => assert.equal(view.field('Anything to add?').value, ''));
    await view.change('Anything to add?', 'New growth');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.deepEqual(create.mock.calls[0].arguments[0].photos, [{ upload: '55555555-aaaa-4555-8555-555555555555.jpg' }]);
    assert.equal(create.mock.calls[0].arguments[0].notes, 'New growth');
  });

  await t.test('the photo shortcut shows recovered details before submitting', async (t) => {
    const plot = { id: 'recPlotQuickDraft', stage: 'active' };
    const options = {
      initialEntry: `/plots/${plot.id}/updates/new`,
      queryData: [[['plot', plot.id], plot]],
    };
    const first = await mount(t, options);
    await waitFor(() => first.field('Anything to add?'));
    await first.change('Anything to add?', 'Keep this note visible');
    await first.unmount();
    const quick = await mount(t, { ...options, initialEntry: `${options.initialEntry}?quick=photo` });
    await waitFor(() => assert.equal(quick.field('Anything to add?').value, 'Keep this note visible'));
    await quick.change('Anything to add?', '');
    assert.doesNotMatch(quick.container.textContent, /Add more details/);
    assert.equal(quick.field('Anything to add?').value, '');
    await quick.change('Anything to add?', 'Rewritten note');
    await quick.click('Cancel');
    await quick.click('Keep editing');
    assert.equal(quick.field('Anything to add?').value, 'Rewritten note');
    await quick.click('Cancel');
    await quick.click('Return to updates');
    assert.equal(quick.location.search, '?tab=updates');
    assert.equal(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id))).notes, 'Rewritten note');
  });

  await t.test('a failed photo must be retried or removed before saving', async (t) => {
    const plot = { id: 'recPlotFailedPhoto', stage: 'active' };
    t.mock.method(Api.assets, 'create', async () => ({ data: { filename: 'visit.jpg', url: '/upload', headers: {} } }));
    t.mock.method(Api.assets, 'upload', async () => { throw new Error('Unavailable'); });
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => ({ data: { id: 'saved', ...payload } }));
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/new`, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.equal(view.field('Anything to add?').value, ''));
    await view.change('Anything to add?', 'A note to save');
    await view.upload();
    await waitFor(() => assert.match(view.container.textContent, /Upload failed/));
    assert.equal(view.button('Add this update').disabled, true);
    await view.submit();
    assert.equal(create.mock.calls.length, 0);
    await view.click('Remove selected photo');
    await view.click('Add this update');
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
  });

  await t.test('editing a note as a photo finishes keeps both changes', async (t) => {
    const plot = { id: 'recPlotUploadRace', stage: 'active' };
    const filename = 'visit.jpg';
    const pending = Promise.withResolvers();
    t.mock.method(Api.assets, 'create', async () => ({ data: { filename, url: '/upload', headers: {} } }));
    const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => ({ data: { id: 'saved', ...payload } }));
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/new`, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.equal(view.field('Anything to add?').value, ''));
    await view.upload();
    await waitFor(() => assert.equal(upload.mock.calls.length, 1));
    await interact(async () => {
      pending.resolve({});
      await new Promise((resolve) => setImmediate(resolve));
      await view.change('Anything to add?', 'Typed during the upload');
    });
    await view.click('Add this update');
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.deepEqual(create.mock.calls[0].arguments[0].photos, [{ upload: filename }]);
    assert.equal(create.mock.calls[0].arguments[0].notes, 'Typed during the upload');
  });

  await t.test('failed photo uploads still ask for reattachment after repeated refreshes', async (t) => {
    const plot = { id: 'recPlotInterruptedPhoto', stage: 'active' };
    const options = {
      initialEntry: `/plots/${plot.id}/updates/new?quick=photo`,
      queryData: [[['plot', plot.id], plot]],
    };
    t.mock.method(Api.assets, 'create', async () => ({ data: { filename: 'photo.jpg', url: '/upload', headers: {} } }));
    t.mock.method(Api.assets, 'upload', async () => { throw new Error('Unavailable'); });
    const first = await mount(t, options);
    await waitFor(() => assert.match(first.container.textContent, /Take or choose photos/));
    await first.upload();
    await waitFor(() => assert.match(first.container.textContent, /Upload failed/));
    await first.unmount();

    for (let refresh = 0; refresh < 2; refresh += 1) {
      const restored = await mount(t, options);
      await waitFor(() => assert.match(restored.container.textContent, /Reattach unfinished photos/));
      await restored.unmount();
    }
  });

  await t.test('selected catalogue plants and quantities are attached to the visit', async (t) => {
    const plot = { id: 'recPlotPlants', stage: 'active' };
    const plantId = 'a1111111-1111-4111-8111-111111111111';
    t.mock.method(Api.plants, 'index', async () => ({ data: [{ id: plantId, plantName: 'Golden yarrow' }], headers: {} }));
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => ({ data: { id: 'plant-save', ...payload } }));
    const view = await mount(t, { initialEntry: '/plots/recPlotPlants/updates/new', queryData: [[['plot', plot.id], plot]] });
    const planted = await waitFor(() => view.getByRole('checkbox', { name: 'Planted' }));
    await interact(() => planted.click());
    await view.change('Find a plant', 'Golden');
    await waitFor(() => assert.match(dom.window.document.body.textContent, /Golden yarrow/));
    await view.selectPlantOption('Golden yarrow');
    await view.change('Quantity for Golden yarrow', '2');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.deepEqual(create.mock.calls[0].arguments[0].plants, [{ plantId, quantity: 2 }]);
  });

  await t.test('untouched edits follow the latest version and only changed drafts are restored', async (t) => {
    const plot = { id: 'recPlotFreshEdit', stage: 'active' };
    const record = { id: 'fresh-edit', plotId: plot.id, version: 1, date: null, notes: 'First version', activity: [], observations: [], photos: [], plants: [] };
    const key = draftKey(plot.id, record.id);
    const queryKey = recordKey(record.id);
    const initialEntry = `/plots/${plot.id}/updates/${record.id}/edit`;
    dom.window.sessionStorage.setItem(key, JSON.stringify(draftFromRecord(record)));

    const later = { ...record, version: 2, notes: 'Second version' };
    const view = await mount(t, { initialEntry, queryData: [[['plot', plot.id], plot], [queryKey, later]] });
    await waitFor(() => assert.equal(view.field('Anything to add?').value, later.notes));
    assert.equal(dom.window.sessionStorage.getItem(key), null);
    const third = { ...later, version: 3, notes: 'Third version' };
    await interact(() => view.client.setQueryData(queryKey, third));
    await waitFor(() => assert.equal(view.field('Anything to add?').value, third.notes));
    assert.equal(dom.window.sessionStorage.getItem(key), null);

    await view.change('When did this happen?', '2026-11-09');
    assert.equal(dom.window.dispatchEvent(new dom.window.Event('beforeunload', { cancelable: true })), false);
    const fourth = { ...third, version: 4, notes: 'Fourth version' };
    await interact(() => view.client.setQueryData(queryKey, fourth));
    assert.equal(view.field('Anything to add?').value, third.notes);
    await view.unmount();
    const restored = await mount(t, { initialEntry, queryData: [[['plot', plot.id], plot], [queryKey, fourth]] });
    await waitFor(() => assert.equal(restored.field('When did this happen?').value, '2026-11-09'));
    assert.equal(JSON.parse(dom.window.sessionStorage.getItem(key)).version, third.version);
  });

  await t.test('legacy edits submit only changed fields and preserve the undated record', async (t) => {
    const plot = { id: 'recPlotLegacy', stage: 'archived' };
    const record = { id: 'legacy', plotId: plot.id, version: 1, date: null, notes: null, activity: [], observations: [], photos: [], plants: [] };
    const update = t.mock.method(Api.maintenance, 'update', async (id, payload) => ({ data: { ...record, ...payload, id, version: 2 } }));
    const view = await mount(t, { initialEntry: '/plots/recPlotLegacy/updates/legacy/edit', queryData: [[['plot', plot.id], plot], [recordKey(record.id), record]] });
    await waitFor(() => assert.equal(view.field('When did this happen?').value, ''));
    await view.change('Anything to add?', 'Clarified historical note');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Update corrected/));
    const payload = update.mock.calls[0].arguments[1];
    assert.equal(payload.notes, 'Clarified historical note');
    assert.equal(payload.version, 1);
    assert.ok(payload.mutationId);
    assert.equal(payload.date, undefined);
    assert.equal(payload.activity, undefined);
    assert.equal(payload.plants, undefined);
  });

  await t.test('focusing an imported zero quantity does not correct it unintentionally', async (t) => {
    const plot = { id: 'recPlotLegacyQuantity', stage: 'active' };
    const record = { id: 'legacy-quantity', plotId: plot.id, version: 1, date: null, activity: ['Planted'], observations: [], notes: 'Imported note', photos: [], plants: [{ id: 'legacy-row', plantId: 'poppy', name: 'Poppy', quantity: 0 }] };
    const update = t.mock.method(Api.maintenance, 'update', async (_id, payload) => ({ data: { ...record, ...payload } }));
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`,
      queryData: [[['plot', plot.id], plot], [recordKey(record.id), record]],
    });
    await waitFor(() => assert.equal(view.field('Quantity for Poppy').value, '0'));
    await interact(() => { view.field('Quantity for Poppy').focus(); view.field('Quantity for Poppy').blur(); });
    assert.equal(view.field('Quantity for Poppy').value, '0');
    await view.change('Anything to add?', 'Corrected note');
    await view.click('Save changes');
    await waitFor(() => assert.match(view.container.textContent, /Update corrected/));
    assert.equal(update.mock.calls[0].arguments[1].plants, undefined);
  });

  await t.test('community contributors cannot open the edit form for their updates', async (t) => {
    const plot = { id: 'recPlotAlpha', stage: 'active' };
    const record = { id: 'community-update', plotId: plot.id, version: 1, date: null, activity: [], observations: [], photos: [], plants: [] };
    const capabilities = (await Api.maintenance.capabilities()).data;
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`,
      queryData: [[['plot', plot.id], plot], [recordKey(record.id), record], [capabilityKey, { ...capabilities, canManage: false }]],
    });
    assert.match(view.container.textContent, /Only administrators can edit updates/);
    assert.equal(view.container.querySelector('form'), null);
  });

  await t.test('an unchanged imported future date permits a note-only correction through native validation', async (t) => {
    const plot = { id: 'recPlotFutureLegacy', stage: 'active' };
    const record = { id: 'future-legacy', plotId: plot.id, version: 1, date: '2998-01-01', notes: 'Imported note', activity: [], observations: [], photos: [], plants: [] };
    const update = t.mock.method(Api.maintenance, 'update', async (id, payload) => ({ data: { ...record, ...payload, id, version: 2 } }));
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`, queryData: [[['plot', plot.id], plot], [recordKey(record.id), record]] });
    await waitFor(() => assert.equal(view.field('When did this happen?').value, record.date));
    await view.change('Anything to add?', 'Clarified imported note');
    const form = view.container.querySelector('form');
    assert.equal(form.checkValidity(), true);
    await interact(() => form.requestSubmit());
    await waitFor(() => assert.match(view.container.textContent, /Update corrected/));
    const payload = update.mock.calls[0].arguments[1];
    assert.equal(payload.notes, 'Clarified imported note');
    assert.equal(payload.date, undefined);
  });

  await t.test('changing an imported date still rejects future dates and permits a valid correction', async (t) => {
    const plot = { id: 'recPlotCorrectDate', stage: 'active' };
    const record = { id: 'correct-date', plotId: plot.id, version: 1, date: '2998-01-01', notes: 'Imported note', activity: [], observations: [], photos: [], plants: [] };
    const update = t.mock.method(Api.maintenance, 'update', async (id, payload) => ({ data: { ...record, ...payload, id, version: 2 } }));
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`, queryData: [[['plot', plot.id], plot], [recordKey(record.id), record]] });
    await waitFor(() => assert.equal(view.field('When did this happen?').value, record.date));
    const form = view.container.querySelector('form');
    await view.change('When did this happen?', '2999-01-01');
    assert.equal(form.checkValidity(), false);
    await interact(() => form.requestSubmit());
    assert.equal(update.mock.calls.length, 0);
    await view.change('When did this happen?', '2026-09-02');
    assert.equal(form.checkValidity(), true);
    await interact(() => form.requestSubmit());
    await waitFor(() => assert.match(view.container.textContent, /Update corrected/));
    assert.equal(update.mock.calls[0].arguments[1].date, '2026-09-02');
  });

  await t.test('a version conflict keeps the draft until the user chooses to reload', async (t) => {
    const plot = { id: 'recPlotConflict', stage: 'active' };
    const record = { id: 'conflict', plotId: plot.id, version: 1, date: '2026-09-02', notes: 'Original', activity: [], observations: [], photos: [], plants: [] };
    t.mock.method(Api.maintenance, 'update', async () => { throw new ApiError('Changed by another editor', { status: 409 }); });
    t.mock.method(Api.maintenance, 'get', async () => ({ data: { ...record, version: 2, notes: 'Latest saved note' } }));
    const view = await mount(t, { initialEntry: '/plots/recPlotConflict/updates/conflict/edit', queryData: [[['plot', plot.id], plot], [recordKey(record.id), record]] });
    await waitFor(() => assert.equal(view.field('Anything to add?').value, 'Original'));
    await view.change('Anything to add?', 'My unsaved correction');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Your draft has been preserved/));
    assert.equal(view.field('Anything to add?').value, 'My unsaved correction');
    await view.click('Load latest update');
    await view.click('Keep draft');
    assert.equal(view.field('Anything to add?').value, 'My unsaved correction');
    await view.click('Load latest update');
    await view.click('Replace draft');
    await waitFor(() => assert.equal(view.field('Anything to add?').value, 'Latest saved note'));
    assert.doesNotMatch(view.container.textContent, /Changed by another editor/);
    assert.equal(dom.window.sessionStorage.getItem(draftKey(plot.id, record.id)), null);
  });

  await t.test('an unlinked imported update cannot be edited under another garden', async (t) => {
    const plot = { id: 'recPlotUnlinked', stage: 'active' };
    const record = { id: 'unlinked', plotId: null, version: 1, date: null, notes: 'Imported', activity: [], observations: [], photos: [], plants: [] };
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`, queryData: [[['plot', plot.id], plot], [recordKey(record.id), record]] });
    await waitFor(() => assert.match(view.container.textContent, /This update is no longer available in this garden/));
    assert.equal(view.container.querySelector('form'), null);
  });

  await t.test('moving an uploaded photo also moves its preview', async (t) => {
    const plot = { id: 'recPlotOrder', stage: 'active' };
    const record = { id: 'photo-order', plotId: plot.id, version: 1, date: '2026-09-02', notes: 'Evidence', activity: [], observations: [], photos: [{ id: 'existing', url: '/existing.jpg' }], plants: [] };
    t.mock.method(Api.assets, 'create', async () => ({ data: { filename: 'new.jpg', url: '/upload', headers: {} } }));
    t.mock.method(Api.assets, 'upload', async () => ({}));
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`, queryData: [[['plot', plot.id], plot], [recordKey(record.id), record]] });
    await waitFor(() => assert.match(view.container.textContent, /Take or choose photos/));
    await view.upload();
    await waitFor(() => assert.match(view.container.textContent, /Ready to save/));
    const firstPreview = () => view.container.querySelector('img[alt="Visit photo 1"]').getAttribute('src');
    assert.equal(firstPreview(), '/existing.jpg');
    await view.click('Move photo 2 up');
    assert.match(firstPreview(), /^blob:/);
    assert.equal(view.container.querySelector('img[alt="Visit photo 2"]').getAttribute('src'), '/existing.jpg');
  });

  await t.test('removing existing photos requires saved-edit confirmation and reports pending erasure', async (t) => {
    const plot = { id: 'recPlotRemove', stage: 'active' };
    const record = { id: 'remove-photo', plotId: plot.id, version: 1, date: '2026-09-02', notes: 'Evidence', activity: [], observations: [], photos: [{ id: 'photo-one', url: '/photo.jpg' }], plants: [] };
    let fail = true;
    const update = t.mock.method(Api.maintenance, 'update', async (_id, payload) => {
      if (fail) {
        fail = false;
        throw new Error('Lost save response');
      }
      return { data: { ...record, photos: payload.photos, version: 2, cleanupPending: true } };
    });
    const photosKey = plotPhotosOptions(plot.id, testViewerKey).queryKey;
    const historyKey = maintenanceHistoryOptions(plot.id, testViewerKey).queryKey;
    const other = { id: 'other', photos: [{ id: 'keep', url: '/keep.jpg' }] };
    const view = await mount(t, {
      initialEntry: '/plots/recPlotRemove/updates/remove-photo/edit',
      queryData: [
        [['plot', plot.id], plot], [recordKey(record.id), record],
        [photosKey, { visits: [record, other] }],
        [historyKey, { pages: [{ records: [record] }], pageParams: [0] }],
      ],
    });
    await waitFor(() => assert.match(view.container.textContent, /Remove attached photo 1/));
    await view.click('Remove attached photo 1');
    await view.submit();
    assert.equal(update.mock.calls.length, 0);
    await view.click('Keep editing');
    assert.equal(update.mock.calls.length, 0);
    assert.equal(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id, record.id))).attempt, null);

    await view.submit();
    await view.click('Save and erase photos');
    await waitFor(() => assert.match(view.container.textContent, /Unable to save/));
    const attempted = update.mock.calls[0].arguments[1];
    assert.deepEqual(attempted.photos, []);
    assert.deepEqual(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id, record.id))).attempt, attempted);

    assert.deepEqual(view.client.getQueryData(photosKey).visits, [record, other]);
    await view.click('Try again');
    await waitFor(() => assert.match(view.container.textContent, /Permanent photo erasure is pending/));
    assert.deepEqual(view.client.getQueryData(photosKey).visits, [other]);
    assert.deepEqual(view.client.getQueryData(historyKey).pages[0].records[0].photos, []);
    assert.deepEqual(update.mock.calls[1].arguments[1], attempted);
  });

  await t.test('a garden closing after an uncertain save still permits replay; discard creates a new draft', async (t) => {
    const plot = { id: 'recPlotClosed', stage: 'archived' };
    const { newMaintenanceDraft, maintenancePayload } = await import('../src/Maintenance/maintenance-draft.js');
    const draft = { ...newMaintenanceDraft('2026-09-02'), notes: 'Previously attempted visit' };
    draft.attempt = maintenancePayload(draft, plot.id);
    dom.window.sessionStorage.setItem(draftKey(plot.id), JSON.stringify(draft));
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => ({ data: { id: 'closed-save', ...payload } }));
    const view = await mount(t, { initialEntry: '/plots/recPlotClosed/updates/new', queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.match(view.container.textContent, /Retry the prior save/));
    assert.equal(view.button('Try again').disabled, false);
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.equal(create.mock.calls.length, 1);
    await view.click('Add another update');
    assert.equal(dom.window.sessionStorage.getItem(draftKey(plot.id)), null);
    await view.change('Anything to add?', 'Unsaved note');
    const before = JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id))).submissionId;
    await view.click('Discard local draft');
    await view.click('Keep draft');
    assert.equal(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id))).submissionId, before);
    await view.click('Discard local draft');
    await view.click('Discard draft');
    await waitFor(() => assert.equal(dom.window.sessionStorage.getItem(draftKey(plot.id)), null));
    await view.change('Anything to add?', 'Replacement note');
    assert.notEqual(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id))).submissionId, before);
    await view.click('Discard local draft');
    assert.ok(view.button('Discard draft'));
    await view.navigate('/');
    await waitFor(() => assert.equal(dom.window.document.querySelector('[role="dialog"]'), null));
  });

  await t.test('a conflicting create stays recoverable without resending the same submission ID', async (t) => {
    const plot = { id: 'recPlotCreateConflict', stage: 'active' };
    const create = t.mock.method(Api.maintenance, 'create', async () => {
      throw new ApiError('This draft was saved with different values.', { status: 409 });
    });
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/new`, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.ok(view.field('Anything to add?')));
    await view.change('Anything to add?', 'Local copy');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /saved with different values/));
    assert.equal(view.button('Try again').disabled, true);
    await view.submit();
    assert.equal(create.mock.calls.length, 1);
    assert.ok(JSON.parse(dom.window.sessionStorage.getItem(draftKey(plot.id))).attempt);
    await view.click('Discard local draft');
    await view.click('Discard draft');
    assert.equal(view.field('Anything to add?').value, '');
  });

  await t.test('discarding a conflicted edit picks up the current version', async (t) => {
    const plot = { id: 'recPlotDiscardConflict', stage: 'active' };
    const record = { id: 'discard-conflict', plotId: plot.id, version: 1, date: '2026-09-02', notes: 'Original', activity: [], observations: [], photos: [], plants: [] };
    const latest = { ...record, version: 2, notes: 'Latest saved note' };
    t.mock.method(Api.maintenance, 'get', async () => ({ data: latest }));
    const update = t.mock.method(Api.maintenance, 'update', async (_id, payload) => {
      if (payload.version === 1) throw new ApiError('Changed by another editor', { status: 409 });
      return { data: { ...latest, ...payload, version: 3 } };
    });
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`,
      queryData: [[['plot', plot.id], plot], [recordKey(record.id), record]],
    });
    await waitFor(() => assert.equal(view.field('Anything to add?').value, 'Original'));
    await view.change('Anything to add?', 'Unsaved correction');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Your draft has been preserved/));
    await view.click('Discard local draft');
    await view.click('Replace draft');
    await waitFor(() => assert.equal(view.field('Anything to add?').value, 'Latest saved note'));
    await view.change('Anything to add?', 'New correction');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Update corrected/));
    assert.equal(update.mock.calls[1].arguments[1].version, 2);
  });

  await t.test('a deleted edit remains recoverable and can be discarded after returning', async (t) => {
    const plot = { id: 'recPlotDeletedEdit', stage: 'active' };
    const record = { id: 'deleted-edit', plotId: plot.id, version: 1, date: null, notes: 'Saved note', activity: [], observations: [], photos: [], plants: [] };
    const deleted = new ApiError('Deleted', { status: 404 });
    t.mock.method(Api.maintenance, 'update', async () => { throw deleted; });
    t.mock.method(Api.maintenance, 'get', async () => { throw deleted; });
    const initialEntry = `/plots/${plot.id}/updates/${record.id}/edit`;
    const key = draftKey(plot.id, record.id);
    const plotQuery = [['plot', plot.id], plot];
    const first = await mount(t, { initialEntry, queryData: [plotQuery, [recordKey(record.id), record]] });
    await waitFor(() => assert.equal(first.field('Anything to add?').value, 'Saved note'));
    await first.change('Anything to add?', 'My unsaved correction');
    await first.click('Save changes');
    await waitFor(() => assert.match(first.container.textContent, /Unsaved draft/));
    assert.match(first.container.textContent, /My unsaved correction/);
    assert.ok(first.button('Discard local draft'));
    await first.unmount();

    const reopened = await mount(t, { initialEntry, queryData: [plotQuery] });
    await waitFor(() => assert.match(reopened.container.textContent, /My unsaved correction/));
    await reopened.click('Discard local draft');
    await reopened.click('Keep draft');
    assert.equal(JSON.parse(dom.window.sessionStorage.getItem(key)).notes, 'My unsaved correction');
    await reopened.click('Discard local draft');
    await reopened.click('Discard draft');
    await waitFor(() => assert.doesNotMatch(reopened.container.textContent, /My unsaved correction/));
    assert.equal(dom.window.sessionStorage.getItem(key), null);
    assert.equal(reopened.button('Back to updates').getAttribute('href'), `/plots/${plot.id}?tab=updates`);
  });

  await t.test('deleted edits are private to their original administrator', async (t) => {
    const plot = { id: 'recPlotPrivateDraft', stage: 'active' };
    const record = { id: 'private-edit', plotId: plot.id, version: 1, activity: [], observations: ['Vandalism'], photos: [], plants: [] };
    const admin = { id: testAccount, isAdmin: true };
    const key = accountDraftKey(maintenanceViewerKey(admin), plot.id, record.id);
    const draft = { ...draftFromRecord(record), notes: 'Unpublished correction' };
    dom.window.sessionStorage.setItem(key, JSON.stringify(draft));
    const lookup = t.mock.method(Api.maintenance, 'get', async () => {
      throw new ApiError('Deleted', { status: 404 });
    });
    const options = {
      initialEntry: `/plots/${plot.id}/updates/${record.id}/edit`,
      queryData: [[['plot', plot.id], plot]],
    };
    const signedOut = await mount(t, { ...options, account: null });
    await waitFor(() => assert.match(signedOut.container.textContent, /Only administrators/));
    assert.equal(lookup.mock.calls.length, 0);
    assert.doesNotMatch(signedOut.container.textContent, /Unpublished correction|Discard local draft/);
    await signedOut.unmount();
    const { data } = await Api.maintenance.capabilities();
    const demoted = await mount(t, {
      ...options,
      queryData: [...options.queryData, [capabilityKey, { ...data, allowAnonymous: true, canManageSensitive: false }]],
    });
    await waitFor(() => assert.match(demoted.container.textContent, /no longer available/));
    assert.doesNotMatch(demoted.container.textContent, /Unpublished correction|Vandalism|Discard local draft/);
    await demoted.unmount();
    const otherAdmin = await mount(t, { ...options, user: { id: 'another-admin', isAdmin: true } });
    await waitFor(() => assert.match(otherAdmin.container.textContent, /no longer available/));
    assert.doesNotMatch(otherAdmin.container.textContent, /Unpublished correction|Discard local draft/);
    assert.equal(JSON.parse(dom.window.sessionStorage.getItem(key)).notes, draft.notes);
    await otherAdmin.unmount();
    const owner = await mount(t, { ...options, user: admin });
    await waitFor(() => assert.match(owner.container.textContent, /Unpublished correction/));
  });

  await t.test('a failed background refresh keeps the active photo upload mounted', async (t) => {
    const plot = { id: 'recPlotBackgroundRefresh', stage: 'active' };
    const pending = Promise.withResolvers();
    t.mock.method(Api.assets, 'create', async () => ({ data: { filename: 'photo.jpg', url: '/upload', headers: {} } }));
    const upload = t.mock.method(Api.assets, 'upload', () => pending.promise);
    t.mock.method(Api.plots, 'get', async () => { throw new Error('Temporary garden refresh failure'); });
    const view = await mount(t, { initialEntry: `/plots/${plot.id}/updates/new`, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.ok(view.field('Anything to add?')));
    await view.upload();
    await waitFor(() => assert.equal(upload.mock.calls.length, 1));
    await interact(() => view.client.invalidateQueries({ queryKey: ['plot', plot.id] }));
    await waitFor(() => assert.ok(view.button('Retry refresh')));
    assert.equal(upload.mock.calls[0].arguments[3].aborted, false);
    await interact(() => pending.resolve({}));
    await waitFor(() => assert.match(view.container.textContent, /Ready to save/));
  });

  await t.test('a deleted create attempt can be discarded and replaced with a new update', async (t) => {
    const plot = { id: 'recPlotDeletedAttempt', stage: 'active' };
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => {
      if (payload.notes === 'Deleted visit') throw new ApiError('This update was deleted.', { status: 410 });
      return { data: { ...payload, id: 'new-visit' } };
    });
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}/updates/new`,
      queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => view.field('Anything to add?'));
    await view.change('Anything to add?', 'Deleted visit');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /This update is no longer available in this garden/));
    await view.click('Discard local draft');
    assert.match(dom.window.document.querySelector('[role="dialog"]').textContent, /A previous save might have succeeded/);
    await view.click('Discard draft');
    await waitFor(() => assert.equal(view.field('Anything to add?').value, ''));
    assert.doesNotMatch(view.container.textContent, /This update was deleted/);
    await view.change('Anything to add?', 'New visit');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.notEqual(create.mock.calls[0].arguments[0].submissionId, create.mock.calls[1].arguments[0].submissionId);
  });

  await t.test('confirmed save still invalidates public history and garden details after an account change without caching the private record', async (t) => {
    const plot = { id: 'recPlotSaveAccountChange', stage: 'active' };
    const saving = Promise.withResolvers();
    t.after(() => saving.resolve());
    const getPlot = t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => {
      await saving.promise;
      return { data: { ...payload, id: 'saved-after-auth-change' } };
    });
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}/updates/new`,
      queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => view.field('Anything to add?'));
    await view.change('Anything to add?', 'Watered beds');
    await view.submit();
    await waitFor(() => assert.equal(create.mock.calls.length, 1));
    await interact(() => clearAccountQueries(view.client));
    const historyKey = maintenanceHistoryOptions(plot.id, 'anonymous').queryKey;
    view.client.setQueryData(historyKey, { pages: [{ records: [], nextOffset: undefined }], pageParams: [0] });
    assert.equal(getPlot.mock.calls.length, 0);
    await interact(() => saving.resolve());
    await waitFor(() => assert.equal(view.client.getQueryState(historyKey).isInvalidated, true));
    await waitFor(() => assert.equal(getPlot.mock.calls.length, 1));
    assert.deepEqual(view.client.getQueriesData({ queryKey: maintenanceRecordKey('saved-after-auth-change') }), []);
  });
});
