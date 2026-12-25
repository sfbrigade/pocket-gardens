import { ApiError } from '../src/api-error.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftKey, newMaintenanceDraft } from '../src/Maintenance/maintenance-draft.js';
import { interact, setupPlotTests, waitFor } from './helpers/plot-harness.js';

const garden = { id: 'recGarden', stage: 'potential', 'Pocket Garden Name': 'Corner garden', permissionStatus: 'needed' };
const gardenPath = `/plots/${garden.id}`;
const admin = { id: 'admin', isAdmin: true, emailVerified: true, banned: false };
const transition = { stage: 'preparing', expectedStage: 'potential' };

test('garden stage changes are distinct from visits and recover from stale or lost responses', async (t) => {
  const { Api, dom, mount, clearAccountQueries } = await setupPlotTests(t);
  const doc = dom.window.document;
  const queryData = [[['plot', garden.id], garden]];
  const mountGarden = (t, user = admin, queries = queryData) => mount(t, { initialEntry: gardenPath, user, showHome: true, queryData: queries });

  async function confirmMove (view) {
    await view.click('Move to Preparing');
    const dialog = await waitFor(() => [...doc.querySelectorAll('[role="dialog"]')].find((dialog) => dialog.textContent.includes('Move this garden to Preparing?')) || assert.fail('Missing stage confirmation'));
    const confirm = [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Move to Preparing');
    await interact(() => confirm.click());
  }

  await t.test('a contributor records a visit and an administrator moves the same site in garden details', async (t) => {
    let plot = garden;
    t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
    t.mock.method(Api.maintenance, 'index', async () => ({
      data: [{ id: 'first-visit', date: '2026-11-15', credit: 'Contributor', activity: ['Watered'], observations: [], plants: [], photos: [], createdAt: '2026-11-15T18:00:00Z' }],
      headers: {},
    }));
    const patch = t.mock.method(Api.plots, 'update', async (id, body) => {
      assert.equal(id, garden.id);
      assert.deepEqual(body, transition);
      plot = { ...plot, stage: body.stage };
      return { data: plot };
    });

    const visitDraft = JSON.stringify({ ...newMaintenanceDraft('2026-11-15'), notes: 'Follow-up visit draft' });
    dom.window.sessionStorage.setItem(draftKey(admin.id, garden.id), visitDraft);
    const staff = await mountGarden(t);
    await waitFor(() => staff.button('Edit garden details'));
    await confirmMove(staff);
    await waitFor(() => assert.match(doc.body.textContent, /Garden moved to Preparing/));
    assert.equal(staff.client.getQueryData(['plot', garden.id]).permissionStatus, 'needed');
    assert.equal(patch.mock.calls.length, 1);
    assert.equal(dom.window.sessionStorage.getItem(draftKey(admin.id, garden.id)), visitDraft);
    await staff.click('History');
    staff.button('Resume update draft');
    await waitFor(() => assert.equal(doc.querySelectorAll('article').length, 1));
  });

  await t.test('an offline stage write fails immediately and verification can be retried without a second write', async (t) => {
    const { onlineManager } = await import('@tanstack/react-query');
    t.after(() => onlineManager.setOnline(true));
    const patch = t.mock.method(Api.plots, 'update', async () => { throw new Error('Response lost'); });
    t.mock.method(Api.maintenance, 'index', async () => ({ data: [], headers: {} }));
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
    view.client.setQueryData(['plot', otherGarden.id], otherGarden);
    await view.navigate(`/plots/${otherGarden.id}`);
    await waitFor(() => view.button('Move to Preparing'));
    assert.doesNotMatch(view.container.textContent, /Check garden stage/);
    await view.navigate(gardenPath);
    await waitFor(() => view.button('Check garden stage'));

    await view.click('Check garden stage');
    await waitFor(() => assert.match(doc.body.textContent, /already Preparing/));
    assert.equal(view.client.getQueryData(['plot', garden.id]).stage, 'preparing');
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
    await waitFor(() => assert.equal(view.client.getQueryData(['plot', alias]).stage, 'active'));
    assert.equal(view.client.getQueryData(['plot', garden.id]).stage, 'active');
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
      assert.equal(view.client.getQueryData(['plot', garden.id]).stage, 'potential');
      assert.equal(patch.mock.calls.length, 1);
      assert.equal(get.mock.calls.length, phase === 'move' ? 0 : 1);
    });
  }

  await t.test('a forbidden stage change never starts verification or offers a repeat write', async t => {
    t.mock.method(Api.plots, 'update', async () => { throw new ApiError('Forbidden', { status: 403 }); });
    const get = t.mock.method(Api.plots, 'get', async () => ({ data: garden }));
    const view = await mountGarden(t);
    await confirmMove(view);
    await waitFor(() => assert.match(view.container.textContent, /no longer have access/));
    assert.doesNotMatch(view.container.textContent, /Move to Preparing|Check garden stage/);
    assert.equal(get.mock.calls.length, 0);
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
    const detailKeys = [['plot', garden.id], ['plot', alias], ['plot', 'other-alias']];
    const viewportKey = ['plots', 'viewport', { north: 10, south: 0, east: 10, west: 0 }];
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
