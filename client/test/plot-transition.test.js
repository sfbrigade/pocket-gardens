import { ApiError } from '../src/api-error.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftKey, newMaintenanceDraft } from '../src/Maintenance/maintenance-draft.js';
import { maintenanceCapabilitiesOptions, maintenanceViewerKey } from '../src/Maintenance/maintenance-queries.js';
import { interact, setupPlotTests, waitFor } from './helpers/plot-harness.js';

const garden = { id: 'recGarden', stage: 'potential', 'Pocket Garden Name': 'Corner garden', permissionStatus: 'needed' };
const gardenPath = `/plots/${garden.id}`;
const admin = { id: 'admin', isAdmin: true, emailVerified: true, banned: false };
const transition = { stage: 'preparing', expectedStage: 'potential' };

test('garden stage changes are distinct from visits and recover from stale or lost responses', async (t) => {
  const { Api, dom, mount, clearAccountQueries } = await setupPlotTests(t);
  const doc = dom.window.document;
  const { within } = await import('@testing-library/react');
  t.mock.method(Api.plots, 'stage', async () => ({ data: { stage: 'potential', allowedTransitions: ['preparing', 'archived'] } }));
  const queryData = [[['plot', garden.id], garden]];
  const mountGarden = (t, user = admin, queries = queryData) => mount(t, { initialEntry: gardenPath, user, showHome: true, queryData: queries });

  async function confirmMove (view) {
    await waitFor(() => view.button('Move to Preparing'));
    await view.click('Move to Preparing');
    const dialog = await waitFor(() => [...doc.querySelectorAll('[role="dialog"]')].find((dialog) => dialog.textContent.includes('Move to Preparing?')) || assert.fail('Missing stage confirmation'));
    const confirm = [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Move to Preparing');
    await interact(() => confirm.click());
  }

  await t.test('a contributor records a visit and an administrator moves the same site in garden details', async (t) => {
    let plot = garden;
    const visits = [];
    t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
    t.mock.method(Api.plots, 'history', async () => ({ data: [...visits], headers: {} }));
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => {
      const record = { ...payload, id: 'first-visit', credit: 'Contributor', createdAt: '2026-11-15T18:00:00Z' };
      visits.push(record);
      return { data: record };
    });
    const patch = t.mock.method(Api.plots, 'update', async (id, body) => {
      assert.equal(id, garden.id);
      assert.deepEqual(body, transition);
      plot = { ...plot, stage: body.stage };
      return { data: plot };
    });

    const { data: capabilities } = await Api.maintenance.capabilities();
    const member = { ...admin, id: 'contributor', isAdmin: false };
    const contributor = await mountGarden(t, member, [
      ...queryData,
      [maintenanceCapabilitiesOptions(maintenanceViewerKey(member)).queryKey, { ...capabilities, canManage: false }],
      [['plot-edit-access', garden.id, member.id], { canEdit: false }],
    ]);
    const details = contributor.getByRole('complementary', { name: 'Garden details' });
    assert.match(details.textContent, /Potential site/);
    const panel = within(details);
    assert.equal(panel.queryByRole('link', { name: 'Edit garden details' }), null);
    assert.equal(panel.queryByRole('button', { name: 'Move to Preparing' }), null);
    await contributor.click('History');
    await contributor.click('Add an update');
    const watered = await waitFor(() => contributor.getByRole('checkbox', { name: 'Watered' }));
    await interact(() => watered.click());
    await contributor.click('Add this update');
    await waitFor(() => contributor.button('Back to updates'));
    await contributor.click('Back to updates');
    await waitFor(() => assert.match(doc.body.textContent, /Watered/));
    assert.equal(create.mock.calls.length, 1);
    assert.equal(patch.mock.calls.length, 0);
    assert.equal(plot.stage, 'potential');
    await contributor.unmount();

    const visitDraft = JSON.stringify({ ...newMaintenanceDraft('2026-11-15'), notes: 'Follow-up visit draft' });
    dom.window.sessionStorage.setItem(draftKey(admin.id, garden.id), visitDraft);
    const staff = await mountGarden(t, admin, [...queryData, [maintenanceCapabilitiesOptions(maintenanceViewerKey(admin)).queryKey, capabilities]]);
    await waitFor(() => staff.button('Edit garden details'));
    await confirmMove(staff);
    await waitFor(() => assert.match(doc.body.textContent, /Garden moved to Preparing/));
    assert.equal(staff.client.getQueryData(['plot', garden.id, admin.id]).permissionStatus, 'needed');
    assert.equal(patch.mock.calls.length, 1);
    assert.equal(visits.length, 1);
    assert.equal(dom.window.sessionStorage.getItem(draftKey(admin.id, garden.id)), visitDraft);
    await staff.click('History');
    staff.button('Resume update draft');
    await waitFor(() => assert.equal(doc.querySelectorAll('article').length, 1));
  });

  await t.test('staff activate, pause privately, resume and permanently archive from Info', async t => {
    let plot = { ...garden, stage: 'preparing' };
    const targets = { preparing: ['active', 'paused', 'archived'], active: ['paused', 'archived'], paused: ['active', 'preparing', 'archived'] };
    let pauseReason = null;
    const stage = t.mock.method(Api.plots, 'stage', async () => ({ data: { stage: plot.stage, allowedTransitions: targets[plot.stage], pauseReason } }));
    t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
    const update = t.mock.method(Api.plots, 'update', async (id, body) => {
      assert.equal(body.expectedStage, plot.stage);
      pauseReason = body.pauseReason ?? null;
      plot = { ...plot, stage: body.stage, activeSince: '2026-12-25T04:00:00.000Z' };
      return { data: plot };
    });
    const view = await mountGarden(t, admin, [[['plot', garden.id], plot]]);
    async function open (label) {
      await waitFor(() => view.button(label));
      await view.click(label);
      return waitFor(() => doc.querySelector('[role="dialog"]') || assert.fail('Expected confirmation dialog'));
    }
    async function confirm (dialog, name) {
      await interact(() => within(dialog).getByRole('button', { name }).click());
      await waitFor(() => assert.equal(doc.querySelector('[role="dialog"]'), null));
    }
    const activate = await open('Mark as Active');
    await view.change('A note about this change (optional)', ' Ready now ');
    await confirm(activate, 'Mark as Active');
    await waitFor(() => assert.match(view.container.textContent, /Dec 24, 2026/));
    assert.deepEqual(update.mock.calls[0].arguments[1], { expectedStage: 'preparing', stage: 'active', note: 'Ready now' });
    const pause = await open('Pause this garden');
    await view.change('Why is it being paused?', '   ');
    assert.ok([...pause.querySelectorAll('button')].find(button => button.textContent === 'Pause this garden').disabled);
    await view.change('Why is it being paused?', ' confidential issue ');
    await confirm(pause, 'Pause this garden');
    await waitFor(() => assert.match(view.container.textContent, /confidential issue/));
    assert.doesNotMatch(JSON.stringify(dom.window.sessionStorage), /confidential issue/);
    assert.doesNotMatch(JSON.stringify(view.client.getMutationCache().getAll().map(m => m.state)), /confidential issue/);
    assert.deepEqual(update.mock.calls[1].arguments[1], { expectedStage: 'active', stage: 'paused', pauseReason: 'confidential issue' });
    view.button('Resume as Active');
    await confirm(await open('Resume as Preparing'), 'Resume as Preparing');
    await waitFor(() => view.button('Mark as Active'));
    assert.doesNotMatch(view.container.textContent, /confidential issue/);
    const archive = await open('Archive');
    assert.match(archive.textContent, /permanent.*signed-in/s);
    const reads = stage.mock.calls.length;
    await confirm(archive, 'Archive permanently');
    await waitFor(() => assert.match(view.container.textContent, /Archived garden/));
    assert.equal(stage.mock.calls.length, reads);
    assert.doesNotMatch(view.container.textContent, /Manage this garden|Add an update|Edit care note/);
    assert.equal(update.mock.calls.length, 4);
  });

  await t.test('an offline stage write fails immediately and verification can be retried without a second write', async (t) => {
    const { onlineManager } = await import('@tanstack/react-query');
    t.after(() => onlineManager.setOnline(true));
    const patch = t.mock.method(Api.plots, 'update', async () => { throw new Error('Response lost'); });
    t.mock.method(Api.plots, 'history', async () => ({ data: [], headers: {} }));
    let attempts = 0;
    t.mock.method(Api.plots, 'get', async () => {
      if (++attempts === 1) throw new Error('Network unavailable');
      return { data: { ...garden, stage: 'preparing' } };
    });
    const view = await mountGarden(t);
    await interact(() => onlineManager.setOnline(false));
    await confirmMove(view);
    await waitFor(() => view.button('Check garden stage'));
    assert.doesNotMatch(view.container.textContent, /Move to Preparing/);
    assert.equal(patch.mock.calls.length, 1);
    await interact(() => onlineManager.setOnline(true));
    await view.click('History');
    await view.click('Info');
    await waitFor(() => view.button('Check garden stage'));
    assert.doesNotMatch(view.container.textContent, /Move to Preparing/);
    assert.equal(attempts, 1);

    const otherGarden = { ...garden, id: 'recAnotherGarden' };
    view.client.setQueryData(['plot', otherGarden.id, admin.id], otherGarden);
    await view.navigate(`/plots/${otherGarden.id}`);
    await waitFor(() => view.button('Move to Preparing'));
    assert.doesNotMatch(view.container.textContent, /Check garden stage/);
    await view.navigate(gardenPath);
    await waitFor(() => view.button('Check garden stage'));

    await view.click('Check garden stage');
    await waitFor(() => assert.match(doc.body.textContent, /already Preparing/));
    assert.equal(view.client.getQueryData(['plot', garden.id, admin.id]).stage, 'preparing');
    assert.equal(patch.mock.calls.length, 1);
  });

  await t.test('a lost response with an unchanged stage confirms the original stage and allows a retry', async t => {
    const patch = t.mock.method(Api.plots, 'update', async () => { throw new Error('Connection lost'); });
    t.mock.method(Api.plots, 'get', async () => ({ data: garden }));
    const view = await mountGarden(t);
    await confirmMove(view);
    await waitFor(() => assert.match(view.container.textContent, /still at Potential site/));
    assert.doesNotMatch(view.container.textContent, /stage has changed/);
    assert.equal(view.button('Move to Preparing').disabled, false);
    assert.equal(patch.mock.calls.length, 1);
  });

  await t.test('stage conflict verification survives navigation, refreshes both IDs, and performs no second write', async (t) => {
    const alias = '22222222-2222-4222-8222-222222222222';
    const checking = Promise.withResolvers();
    const patch = t.mock.method(Api.plots, 'update', async () => { throw new ApiError('Conflict', { status: 409 }); });
    const get = t.mock.method(Api.plots, 'get', async () => ({ data: await checking.promise }));
    const view = await mount(t, { initialEntry: `/plots/${alias}`, user: admin, showHome: true, queryData: [...queryData, [['plot', alias], garden]] });

    await confirmMove(view);
    await waitFor(() => assert.match(view.container.textContent, /Checking garden stage/));
    await view.navigate('/');
    await interact(() => checking.resolve({ ...garden, stage: 'active' }));
    await waitFor(() => assert.equal(view.client.getQueryData(['plot', alias, admin.id]).stage, 'active'));
    assert.equal(view.client.getQueryData(['plot', garden.id, admin.id]).stage, 'active');
    assert.equal(get.mock.calls.length, 1);

    await view.navigate(gardenPath);
    await waitFor(() => assert.match(view.container.textContent, /garden stage has changed/i));
    assert.doesNotMatch(view.container.textContent, /Move to Preparing/);
    assert.equal(patch.mock.calls.length, 1);
  });

  await t.test('a response lost after leaving Info starts a single check and releases its temporary read', async t => {
    const write = Promise.withResolvers();
    const checking = Promise.withResolvers();
    const patch = t.mock.method(Api.plots, 'update', () => write.promise);
    const get = t.mock.method(Api.plots, 'get', () => checking.promise);
    const view = await mountGarden(t);
    await confirmMove(view);
    await view.navigate('/photo-input');
    await interact(() => write.reject(new ApiError('Gateway error', { status: 502 })));
    await waitFor(() => assert.equal(get.mock.calls.length, 1));
    await view.navigate(gardenPath);
    await waitFor(() => assert.match(view.container.textContent, /Checking garden stage/));
    await interact(() => checking.resolve({ data: { ...garden, stage: 'preparing' } }));
    await waitFor(() => assert.match(view.container.textContent, /already Preparing/));
    assert.equal(patch.mock.calls.length, 1);
    await waitFor(() => assert.equal(view.client.getQueryState(['plot-stage-verification', admin.id, garden.id]), undefined));
  });

  for (const phase of ['move', 'check']) {
    await t.test(`account change during ${phase} drops recovery without starting another request`, async t => {
      const pending = Promise.withResolvers();
      const patch = t.mock.method(Api.plots, 'update', async () => {
        if (phase === 'move') return pending.promise;
        throw new ApiError('Conflict', { status: 409 });
      });
      const get = t.mock.method(Api.plots, 'get', () => pending.promise);
      const view = await mountGarden(t);
      await confirmMove(view);
      await waitFor(() => assert.equal(phase === 'move' ? patch.mock.calls.length : get.mock.calls.length, 1));
      await view.navigate('/photo-input');
      assert.equal(view.client.isMutating(), 1);
      clearAccountQueries(view.client);
      if (phase === 'move') {
        assert.equal(view.client.isMutating(), 1);
        await interact(() => pending.reject(new Error('Lost')));
      } else {
        assert.equal(get.mock.calls[0].arguments[1].aborted, true);
        await interact(() => pending.resolve({ data: { ...garden, stage: 'active' } }));
      }
      await waitFor(() => assert.equal(view.client.getMutationCache().getAll().length, 0));
      assert.equal(view.client.getQueryData(['plot', garden.id, admin.id]), undefined);
      assert.equal(patch.mock.calls.length, 1);
      assert.equal(get.mock.calls.length, phase === 'move' ? 0 : 1);
    });
  }

  await t.test('a forbidden stage change never starts verification or offers a repeat write', async t => {
    t.mock.method(Api.plots, 'update', async () => { throw new ApiError('Forbidden', { status: 403 }); });
    const get = t.mock.method(Api.plots, 'get', async () => ({ data: garden }));
    t.mock.method(Api.plots, 'stage', async () => ({ data: { stage: 'paused', pauseReason: 'Private info', allowedTransitions: ['active'] } }));
    const view = await mountGarden(t, admin, [[['plot', garden.id], { ...garden, stage: 'paused' }]]);
    await waitFor(() => assert.match(view.container.textContent, /Private info/));
    await view.click('Resume as Active');
    await interact(() => within(doc.querySelector('[role="dialog"]')).getByRole('button', { name: 'Resume as Active' }).click());
    await waitFor(() => assert.match(view.container.textContent, /no longer have access/));
    assert.doesNotMatch(view.container.textContent, /Private info|Resume as Active|Check garden stage/);
    assert.equal(get.mock.calls.length, 0);
  });

  await t.test('a forbidden stage info read shows the access error instead of a refresh prompt', async t => {
    t.mock.method(Api.plots, 'stage', async () => { throw new ApiError('Forbidden', { status: 403 }); });
    const view = await mountGarden(t);
    await waitFor(() => assert.match(view.container.textContent, /no longer have access/));
    assert.doesNotMatch(view.container.textContent, /Refresh garden|Move to Preparing/);
  });

  await t.test('a stage response cannot initialize the editor before its garden read finishes', async (t) => {
    const editorRead = Promise.withResolvers();
    const stageResponse = Promise.withResolvers();
    t.after(() => { editorRead.resolve(garden); stageResponse.resolve(garden); });
    const get = t.mock.method(Api.plots, 'get', async () => ({ data: await editorRead.promise }));
    const patch = t.mock.method(Api.plots, 'update', async () => ({ data: await stageResponse.promise }));
    const key = `pocket-gardens:plot-edit:v1:${admin.id}:${garden.id}`;
    const saved = { ...garden, 'Pocket Garden Name': 'Already saved', stage: 'preparing' };
    dom.window.sessionStorage.setItem(key, JSON.stringify({ 'Pocket Garden Name': saved['Pocket Garden Name'] }));
    const view = await mountGarden(t);

    await confirmMove(view);
    await waitFor(() => assert.equal(patch.mock.calls.length, 1));
    await view.click('Edit garden details');
    await waitFor(() => assert.equal(get.mock.calls.length, 1));
    await interact(() => stageResponse.resolve(saved));
    await waitFor(() => assert.equal(view.client.getQueryData(['plot', garden.id, admin.id]).stage, 'preparing'));
    assert.equal(view.container.querySelector('form'), null);

    await interact(() => editorRead.resolve(saved));
    await waitFor(() => assert.equal(view.field('Garden title').value, 'Already saved'));
    assert.equal(view.button('Save garden details').disabled, true);
    assert.equal(dom.window.sessionStorage.getItem(key), null);
  });

  await t.test('a late edit response merges its own fields across Info, aliases, and the map', async (t) => {
    const editResponse = Promise.withResolvers();
    const finalRead = Promise.withResolvers();
    let plot = garden;
    let delayReads = false;
    t.mock.method(Api.plots, 'get', async () => {
      if (delayReads) await finalRead.promise;
      return { data: plot };
    });
    const patch = t.mock.method(Api.plots, 'update', async (_id, { expectedStage, ...changes }) => {
      plot = { ...plot, ...changes };
      const saved = plot;
      if (!expectedStage) await editResponse.promise;
      return { data: saved };
    });
    const alias = '22222222-2222-4222-8222-222222222222';
    const detailKeys = [garden.id, alias, 'other-alias'].map(id => ['plot', id, admin.id]);
    const viewportKey = ['plots', 'viewport', { north: 10, south: 0, east: 10, west: 0 }, admin.id];
    const view = await mount(t, {
      initialEntry: `/plots/${alias}`,
      user: admin,
      showHome: true,
      queryData: [...detailKeys.map((key) => [key, garden]), [viewportKey, [garden]]],
    });

    try {
      await view.click('Edit garden details');
      await waitFor(() => view.field('Garden title'));
      await view.change('Garden title', 'Revised title');
      await view.change('Environmental notes', 'Revised note');
      await view.submit();
      await waitFor(() => assert.equal(patch.mock.calls.length, 1));
      await view.navigate(-1);
      await confirmMove(view);
      await waitFor(() => assert.match(view.container.textContent, /Garden moved to Preparing/));

      delayReads = true;
      await interact(() => editResponse.resolve());
      await waitFor(() => {
        for (const key of detailKeys) {
          assert.deepEqual(view.client.getQueryData(key), plot);
          assert.equal(view.client.getQueryState(key).isInvalidated, true);
        }
      });
      assert.deepEqual(view.client.getQueryData(viewportKey), [{ ...garden, stage: 'preparing', 'Pocket Garden Name': 'Revised title' }]);
      assert.equal(view.client.getQueryState(viewportKey).isInvalidated, true);
      assert.equal(view.client.getQueryState(['plot-capabilities']).isInvalidated, false);
      assert.match(view.container.textContent, /Garden moved to Preparing/);
    } finally {
      await interact(() => { editResponse.resolve(); finalRead.resolve(); });
    }
  });
});
