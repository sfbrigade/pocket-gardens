import { plotPhotosOptions, plotPlantQueryOptions } from '../src/plots.js';
import { ApiError } from '../src/api-error.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interact, setupPlotTests, testAccount, testViewerKey, waitFor } from './helpers/plot-harness.js';
import { draftKey, newMaintenanceDraft } from '../src/Maintenance/maintenance-draft.js';

test('garden history loads on the History tab and preserves the selected garden', async (t) => {
  const { Api, dom, mount, clearAccountQueries } = await setupPlotTests(t);
  const { within } = await import('@testing-library/react');

  const incident = {
    kind: 'visit',
    id: 'restricted',
    date: '2026-11-12',
    credit: 'Community contributor',
    authorRole: 'carer',
    createdAt: '2026-11-15T18:00:00Z',
    staffOnly: true,
    observations: ['Vandalism'],
    activity: [],
    plants: [],
    photos: [{ id: 'photo', url: '/private.jpg' }],
    notes: 'Staff evidence',
    publicSummary: null,
  };

  await t.test('staff data disappears immediately on demotion or logout before fresh History arrives', async (t) => {
    const plot = { id: 'recPrivate', stage: 'active' };
    t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
    const index = t.mock.method(Api.plots, 'history', async () => ({ data: [incident], headers: {} }));
    for (const next of [testAccount, null]) {
      const refresh = Promise.withResolvers();
      const view = await mount(t, {
        initialEntry: `/plots/${plot.id}?tab=updates`,
        user: { id: testAccount, isAdmin: true },
        showHome: true,
        queryData: [[['plot', plot.id], plot]],
      });
      await waitFor(() => assert.match(view.container.textContent, /Staff evidence/));
      index.mock.mockImplementationOnce(() => refresh.promise);
      await view.switchAccount(next);
      assert.equal(view.container.querySelector('article'), null);
      const summary = 'Garden damage reported. Attention needed.';
      const redacted = { ...incident, staffOnly: undefined, observations: [], notes: null, photos: [], publicSummary: summary };
      await interact(() => refresh.resolve({ data: [redacted], headers: {} }));
      await waitFor(() => assert.ok(view.container.textContent.includes(summary)));
      const entry = view.getByRole('article');
      assert.match(entry.textContent, /Community contributor.*Carer.*3 days ago · Nov 12, 2026/s);
      assert.doesNotMatch(entry.textContent, /Staff evidence|Vandalism|Staff only|Edit update|Delete update/);
      assert.equal(entry.querySelector('img'), null);
      await view.unmount();
    }
  });

  await t.test('keeps working History thumbnails accessible when the gallery is offline and recovers on retry', async (t) => {
    const plot = { id: 'recPlotAlpha', stage: 'active' };
    const record = {
      kind: 'visit',
      id: 'visit-with-photos',
      date: '2026-09-02',
      credit: 'Contributor',
      activity: [],
      observations: [],
      plants: [],
      photos: [{ id: 'missing-photo', url: '/missing.jpg' }, { id: 'available-photo', url: '/available.jpg' }],
      createdAt: '2026-09-02T12:00:00Z',
    };
    t.mock.method(Api.plots, 'history', async () => ({ data: [record], headers: {} }));
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}?tab=updates`,
      showHome: true,
      queryData: [[['plot', plot.id], plot]],
    });

    await waitFor(() => assert.ok(view.client.getQueryData(plotPhotosOptions(plot.id, testViewerKey).queryKey)));
    const load = t.mock.method(Api.plots, 'photos', async () => { throw new Error('Offline'); });
    const missing = await waitFor(() => {
      const image = view.container.querySelector('img[src="/missing.jpg"]');
      assert.ok(image);
      return image;
    });
    await interact(() => missing.dispatchEvent(new dom.window.Event('error')));

    assert.match(view.container.textContent, /Photo unavailable/);
    assert.equal(view.container.querySelectorAll('article button[aria-haspopup="dialog"]').length, 1);
    assert.equal(view.container.querySelector('article a[target="_blank"]'), null);
    const available = view.container.querySelector('button img[src="/available.jpg"]');
    assert.ok(available);
    await interact(() => available.click());
    await waitFor(() => assert.ok(dom.window.document.querySelector('[role="dialog"] img[src="/available.jpg"]')));
    await waitFor(() => view.button('Retry visit photos'));
    assert.ok(dom.window.document.querySelector('[role="dialog"] img[src="/available.jpg"]'));
    await view.click('Close photo gallery');
    load.mock.mockImplementation(async () => ({ data: { visits: [record] } }));
    await view.click('Retry visit photos');
    await waitFor(() => view.button('View photos (2)'));
    assert.doesNotMatch(view.container.textContent, /Unable to load visit photos/);
  });

  await t.test('a redacted History entry withdraws its cached gallery photos even if the photo request fails', async (t) => {
    const plot = { id: 'recRedacted' };
    const visit = { ...incident, observations: [], staffOnly: false };
    const summary = 'Garden damage reported. Attention needed.';
    const history = Promise.withResolvers();
    t.mock.method(Api.plots, 'history', () => history.promise);
    t.mock.method(Api.plots, 'photos', async () => { throw new Error('Offline'); });
    const view = await mount(t, {
      initialEntry: '/plots/recRedacted?tab=updates',
      showHome: true,
      queryData: [[['plot', plot.id], plot], [plotPhotosOptions(plot.id, testViewerKey).queryKey, { visits: [visit] }]],
    });
    await interact(() => view.client.invalidateQueries({ queryKey: plotPhotosOptions(plot.id, testViewerKey).queryKey }));
    await waitFor(() => view.button('Retry visit photos'));
    await view.click('View photo (1)');
    await waitFor(() => assert.ok(dom.window.document.querySelector('[role="dialog"] img[src="/private.jpg"]')));
    await interact(() => history.resolve({ data: [{ ...visit, notes: null, photos: [], publicSummary: summary }] }));
    await waitFor(() => assert.ok(view.container.textContent.includes(summary)));
    assert.doesNotMatch(view.container.textContent, /View photo/);
    await waitFor(() => assert.ok(!dom.window.document.querySelector('[role="dialog"]')));
  });

  for (const endpoint of ['history', 'photos']) {
    await t.test(`a denied ${endpoint} refresh hides the guest garden, its visits and its gallery`, async t => {
      const plot = { id: 'garden', stage: 'active', 'Pocket Garden Name': 'Before archive' };
      const visit = { ...incident, notes: 'Earlier visit', staffOnly: false, observations: [] };
      t.mock.method(Api.plots, 'history', async () => ({ data: [visit], headers: {} }));
      t.mock.method(Api.plots, 'photos', async () => ({ data: { visits: [visit] } }));
      const view = await mount(t, {
        initialEntry: '/plots/alias?tab=updates',
        account: null,
        showHome: true,
        queryData: [[['plot', 'alias'], plot], [['plot', plot.id], plot]],
      });
      await waitFor(() => assert.match(view.container.textContent, /Earlier visit/));
      await waitFor(() => view.button('View photo (1)'));
      Api.plots[endpoint].mock.mockImplementation(async () => { throw new ApiError('Unavailable', { status: 404 }); });
      await interact(() => view.client.invalidateQueries({ queryKey: ['plot-' + endpoint, plot.id] }));
      await waitFor(() => assert.match(view.container.textContent, /This garden link is unavailable/));
      assert.doesNotMatch(view.container.textContent, /Before archive|Earlier visit|View photo/);
      assert.equal(view.client.getQueryData(['plot', plot.id, 'anonymous']), null);
    });
  }

  await t.test('a later History page opens the exact photo and tracks its identity across refreshes', async (t) => {
    const plot = { id: 'recGallery', Photos: ['/cover.jpg'] };
    const other = { id: 'recOther', Photos: ['/cover.jpg'] };
    const visit = {
      kind: 'visit',
      id: 'older',
      date: '2026-08-12',
      credit: 'Lee',
      activity: [],
      observations: [],
      plants: [],
      photos: [{ id: 'a', url: '/a.jpg' }, { id: 'b', url: '/b.jpg' }],
      createdAt: '2026-09-02T12:00:00Z',
    };
    const newer = { ...visit, id: 'newer', photos: [], date: '2026-08-13' };
    t.mock.method(Api.plots, 'history', async ({ offset }) => Number(offset) === 0
      ? { data: [newer], headers: { 'x-next-offset': '20' } }
      : { data: [visit], headers: {} });
    const photoKey = plotPhotosOptions(plot.id, testViewerKey).queryKey;
    const refresh = Promise.withResolvers();
    const load = t.mock.method(Api.plots, 'photos', () => refresh.promise);
    const earlierVisit = { ...visit, photos: [visit.photos[0]] };
    const view = await mount(t, {
      initialEntry: '/plots/recGallery?tab=updates',
      showHome: true,
      queryData: [[['plot', plot.id], plot], [['plot', other.id], other], [photoKey, { visits: [earlierVisit] }]],
    });
    const dialog = () => dom.window.document.querySelector('[role="dialog"]');
    await waitFor(() => view.button('Load more updates'));
    assert.ok(view.button('View photos (2)'));
    await view.click('Load more updates');
    const label = 'View visit photo 2, Aug 12, 2026';
    await waitFor(() => view.button(label));
    await view.click(label);
    await waitFor(() => assert.equal(dialog().querySelector('img').getAttribute('src'), '/b.jpg'));
    assert.match(dialog().textContent, /1 of 1/);
    await interact(() => refresh.resolve({ data: { visits: [visit] } }));
    await waitFor(() => assert.match(dialog().textContent, /3 of 3/));
    assert.equal(dialog().querySelector('img').getAttribute('src'), '/b.jpg');
    assert.match(dialog().textContent, /Aug 12, 2026 · Lee/);
    await interact(() => view.client.setQueryData(photoKey, { visits: [{ ...visit, photos: [visit.photos[1]] }] }));
    await waitFor(() => assert.match(dialog().textContent, /2 of 2/));
    assert.equal(dialog().querySelector('img').getAttribute('src'), '/b.jpg');
    await interact(() => view.client.setQueryData(photoKey, { visits: [] }));
    await waitFor(() => assert.ok(!dialog()));
    assert.equal(view.location.search, '?tab=updates');

    const removed = Promise.withResolvers();
    load.mock.mockImplementationOnce(() => removed.promise);
    await view.click(label);
    await waitFor(() => assert.ok(dialog()?.querySelector('img[src="/b.jpg"]')));
    await interact(() => removed.resolve({ data: { visits: [] } }));
    await waitFor(() => assert.ok(!dialog()));

    await view.click('View photo (1)');
    await waitFor(() => assert.ok(dialog()));
    await view.navigate('/plots/recOther');
    await waitFor(() => assert.ok(!dialog()));
  });

  await t.test('archived History is read-only for staff, including both visits and private stage changes', async t => {
    const plot = { id: 'recArchive', stage: 'archived', gardenCareNote: 'Public instructions' };
    const change = {
      kind: 'stageChange',
      id: 'paused',
      fromStage: 'active',
      toStage: 'paused',
      staffPauseReason: 'Private reason',
      date: '2026-11-12',
      credit: 'Pocket Gardens team',
      authorRole: 'staff',
      createdAt: incident.createdAt,
    };
    t.mock.method(Api.plots, 'history', async () => ({ data: [change, incident], headers: {} }));
    const view = await mount(t, {
      initialEntry: '/plots/recArchive?tab=updates',
      user: { id: testAccount, emailVerified: true, isAdmin: true },
      showHome: true,
      queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => assert.match(view.container.textContent, /Active → Paused/));
    assert.match(view.container.textContent, /Staff only.*Private reason/s);
    assert.match(view.container.textContent, /Staff evidence/);
    assert.doesNotMatch(view.container.textContent, /Edit update|Delete update|Photo update|Add an update/);
    await view.click('Info');
    assert.match(view.container.textContent, /Archived garden/);
    assert.doesNotMatch(view.container.textContent, /Manage this garden|Edit care note|Private reason/);
    assert.equal(view.container.querySelector('[data-garden-action="edit"]'), null);
  });

  await t.test('an archived garden links back to its original save attempt', async (t) => {
    const plot = { id: 'recPlotArchived', stage: 'archived', plants: [] };
    const draft = { ...newMaintenanceDraft('2026-11-15'), notes: 'A visit before the garden closed' };
    const attempt = { submissionId: draft.submissionId, plotId: plot.id, date: draft.date, notes: draft.notes };
    t.mock.method(Api.plots, 'history', async () => ({ data: [], headers: {} }));
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => ({ data: { id: 'saved', activity: [], observations: [], ...payload } }));
    dom.window.sessionStorage.setItem(draftKey(testAccount, plot.id), JSON.stringify({ ...draft, attempt }));
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}?tab=updates`, showHome: true, queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => assert.ok(view.button('Check previous save')));
    await view.click('Check previous save');
    await waitFor(() => assert.match(view.container.textContent, /Archived gardens are read-only/));
    await view.click('Check previous save');
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.deepEqual(create.mock.calls[0].arguments[0], attempt);
  });

  await t.test('an archived garden lets a user discard a failed previous save attempt', async (t) => {
    const plot = { id: 'recPlotArchivedFail', stage: 'archived', plants: [] };
    const draft = { ...newMaintenanceDraft('2026-11-15'), notes: 'Uncommitted draft' };
    const attempt = { submissionId: draft.submissionId, plotId: plot.id, date: draft.date, notes: draft.notes };
    const key = draftKey(testAccount, plot.id);
    t.mock.method(Api.plots, 'history', async () => ({ data: [], headers: {} }));
    t.mock.method(Api.maintenance, 'create', async () => {
      throw new ApiError('Archived gardens are read-only.', { status: 422, issues: [{ path: 'plotId', message: 'Archived gardens are read-only.' }] });
    });
    dom.window.sessionStorage.setItem(key, JSON.stringify({ ...draft, attempt }));
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}/updates/new`, showHome: true, queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => assert.ok(view.button('Check previous save')));
    await view.click('Check previous save');
    await waitFor(() => assert.match(view.container.textContent, /Archived gardens are read-only/));
    await waitFor(() => assert.equal(view.container.textContent.includes('Check previous save'), false));
    await view.click('Discard local draft');
    await view.click('Discard draft');
    await waitFor(() => assert.equal(dom.window.sessionStorage.getItem(key), null));
  });

  await t.test('a deleted edit draft can be opened from history and discarded', async (t) => {
    const plot = { id: 'recPlotDeletedDraft', stage: 'active', plants: [] };
    const record = { kind: 'visit', id: 'deleted-record', version: 1, plotId: plot.id, date: null, notes: 'Original note', activity: [], observations: [], photos: [], plants: [], credit: 'Contributor', createdAt: '2026-11-15T00:00:00Z' };
    let deleted = false;
    t.mock.method(Api.plots, 'history', async () => ({ data: deleted ? [] : [record], headers: {} }));
    t.mock.method(Api.maintenance, 'get', async () => {
      if (deleted) throw new ApiError('Deleted', { status: 404 });
      return { data: record };
    });
    t.mock.method(Api.maintenance, 'remove', async () => { deleted = true; });
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}?tab=updates`, showHome: true, queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => assert.ok(view.button('Edit update')));
    await view.click('Edit update');
    await waitFor(() => assert.ok(view.field('Anything to add?')));
    await view.change('Anything to add?', 'Note to recover');
    await view.click('Cancel');
    await view.click('Return to updates');
    await view.click('Delete update');
    await view.click('Delete this update');
    await waitFor(() => assert.ok(view.button('Resume edit draft · Date not recorded')));
    await view.click('Resume edit draft · Date not recorded');
    await waitFor(() => assert.match(view.container.textContent, /Note to recover/));
    await view.click('Discard local draft');
    await view.click('Discard draft');
    await view.click('Back to updates');
    assert.doesNotMatch(view.container.textContent, /Resume edit draft/);
  });

  await t.test('conflict refresh and successful deletion preserve previously loaded pages', async (t) => {
    const plot = { id: 'recPlotPagedDelete', stage: 'active' };
    const record = { kind: 'visit', version: 1, date: null, credit: 'Contributor', activity: [], observations: [], plants: [], photos: [], createdAt: '2026-09-02T12:00:00Z' };
    const later = { ...record, id: 'later', notes: 'Later visit' };
    const earlier = { ...record, id: 'earlier', notes: 'Earlier visit' };
    const removed = { ...record, id: 'remove', notes: 'Remove this visit' };
    const original = { ...removed, photos: [{ id: 'old', url: '/old.jpg' }] };
    const refresh = Promise.withResolvers();
    let conflicted = false;
    let deleted = false;
    t.mock.method(Api.plots, 'photos', async () => ({ data: { visits: conflicted ? [] : [original] } }));
    const load = t.mock.method(Api.plots, 'history', async ({ offset }) => {
      if (deleted) await refresh.promise;
      if (Number(offset) === 0) return { data: [later], headers: { 'x-next-offset': '20' } };
      return { data: deleted ? [earlier] : [earlier, conflicted ? { ...removed, version: 2 } : original], headers: {} };
    });
    const remove = t.mock.method(Api.maintenance, 'remove', async (_id, version) => {
      if (version === 1) {
        conflicted = true;
        throw new ApiError('Conflict', { status: 409 });
      }
      deleted = true;
    });
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}?tab=updates`, showHome: true, queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => assert.ok(view.button('Load more updates')));
    await view.click('Load more updates');
    await waitFor(() => assert.match(view.container.textContent, /Remove this visit/));
    assert.ok(view.button('View photo (1)'));
    const openDelete = () => interact(() => {
      const entry = within(view.container).getByText('Remove this visit').closest('article');
      within(entry).getByRole('button', { name: 'Delete update' }).click();
    });
    await openDelete();
    await view.click('Delete this update');
    await waitFor(() => assert.ok(view.button('Refresh history to review')));
    await view.click('Refresh history to review');
    await waitFor(() => assert.equal(load.mock.calls.length, 4));
    await waitFor(() => assert.doesNotMatch(view.container.textContent, /View photo/));
    assert.match(view.container.textContent, /Later visit.*Earlier visit.*Remove this visit/s);
    await openDelete();
    await view.click('Delete this update');
    await waitFor(() => assert.doesNotMatch(view.container.textContent, /Remove this visit/));
    assert.match(view.container.textContent, /Later visit.*Earlier visit/s);
    assert.deepEqual(remove.mock.calls.map(({ arguments: args }) => args), [['remove', 1], ['remove', 2]]);
    await interact(() => refresh.resolve());
    await waitFor(() => assert.equal(load.mock.calls.length, 6));
  });

  await t.test('confirmed deletion still refreshes public history and garden details after an account change', async (t) => {
    const plot = { id: 'recPlotDeleteAccountChange', stage: 'active', plants: [] };
    const record = { kind: 'visit', id: 'record-delete-auth', version: 1, date: '2026-09-02', credit: 'Contributor', activity: [], observations: [], notes: 'A visit to remove', plants: [], photos: [], createdAt: '2026-09-02T12:00:00Z' };
    const deleting = Promise.withResolvers();
    t.after(() => deleting.resolve());
    let deleted = false;
    const getPlot = t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
    t.mock.method(Api.plots, 'history', async () => ({ data: deleted ? [] : [record], headers: {} }));
    const remove = t.mock.method(Api.maintenance, 'remove', async () => { await deleting.promise; deleted = true; return {}; });
    const view = await mount(t, { initialEntry: `/plots/${plot.id}?tab=updates`, showHome: true, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.match(view.container.textContent, /A visit to remove/));
    await view.click('Delete update');
    await view.click('Delete this update');
    await waitFor(() => assert.equal(remove.mock.calls.length, 1));
    await interact(() => clearAccountQueries(view.client));
    await view.switchAccount(null);
    await waitFor(() => assert.match(view.container.textContent, /A visit to remove/));
    assert.equal(getPlot.mock.calls.length, 1);
    const detailKey = plotPlantQueryOptions('legacy', 'plant').queryKey;
    view.client.setQueryData(detailKey, { garden: plot });
    await interact(() => deleting.resolve());
    await waitFor(() => assert.match(view.container.textContent, /No updates recorded yet/));
    await waitFor(() => assert.equal(view.client.getQueryState(detailKey).isInvalidated, true));
    await waitFor(() => assert.equal(getPlot.mock.calls.length, 2));
  });
});
