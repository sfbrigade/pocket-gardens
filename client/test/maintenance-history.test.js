import { plotPhotosOptions } from '../src/plots.js';
import { ApiError } from '../src/api-error.js';
import { test } from 'node:test';
import { plotPlantQueryOptions } from '../src/plots.js';
import assert from 'node:assert/strict';
import { maintenanceHistoryOptions } from '../src/Maintenance/maintenance-queries.js';
import { interact, setupPlotTests, testAccount, testViewerKey, waitFor } from './helpers/plot-harness.js';
import { draftKey, newMaintenanceDraft } from '../src/Maintenance/maintenance-draft.js';

test('garden history loads on the History tab and preserves the selected garden', async (t) => {
  const { Api, dom, mount, clearAccountQueries } = await setupPlotTests(t);
  const { within } = await import('@testing-library/react');
  await t.test('uses one capabilities request when switching garden tabs', async (t) => {
    const plot = { id: 'recPlotAlpha', stage: 'active' };
    t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
    t.mock.method(Api.maintenance, 'index', async () => ({ data: [], headers: {} }));
    const capabilities = t.mock.method(Api.maintenance, 'capabilities', async () => ({ data: { canCreate: true } }));
    const view = await mount(t, { initialEntry: `/plots/${plot.id}`, showHome: true, staleTime: 0 });

    await waitFor(() => view.button('Add an update'));
    await view.click('History');
    await waitFor(() => assert.match(view.container.textContent, /No updates recorded yet/));
    await view.click('Info');
    await view.click('History');
    await waitFor(() => assert.match(view.container.textContent, /No updates recorded yet/));
    assert.equal(capabilities.mock.calls.length, 1);
  });

  const incident = {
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

  await t.test('shows role and privacy labels even when the garden calendar is unavailable', async (t) => {
    const plot = { id: 'recHistory', stage: 'active' };
    t.mock.method(Api.maintenance, 'capabilities', async () => { throw new Error('Calendar unavailable'); });
    t.mock.method(Api.maintenance, 'index', async () => ({
      data: [
        { ...incident, id: 'ordinary', staffOnly: false, authorRole: 'community', observations: [], photos: [], notes: 'Weeded' },
        incident,
        { ...incident, id: 'admin', staffOnly: false, credit: 'Pocket Gardens team', authorRole: 'staff', observations: [], photos: [], notes: 'Watered' },
      ],
      headers: {},
    }));
    const view = await mount(t, {
      initialEntry: '/plots/recHistory?tab=updates', user: { id: testAccount, isAdmin: true }, showHome: true, queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => assert.match(view.container.textContent, /Nov 12, 2026/));
    const [ordinary, full, admin] = view.container.querySelectorAll('article');
    assert.ok(within(ordinary).getByText('Community'));
    assert.ok(within(ordinary).getByText('Community contributor'));
    assert.equal(within(ordinary).queryByText('Staff only'), null);
    assert.equal(full.querySelector('time').dateTime, incident.date);
    assert.ok(within(full).getByText('Carer'));
    assert.ok(within(full).getByText('Staff only'));
    assert.match(full.textContent, /Vandalism.*Staff evidence/s);
    assert.ok(full.querySelector('img[src="/private.jpg"]'));
    assert.ok(within(admin).getByText('Staff'));
    assert.ok(within(admin).getByText('Pocket Gardens team'));
  });

  await t.test('staff data disappears immediately on demotion or logout before fresh History arrives', async (t) => {
    const plot = { id: 'recPrivate', stage: 'active' };
    const index = t.mock.method(Api.maintenance, 'index', async () => ({ data: [incident], headers: {} }));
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

  await t.test('tabs', async (t) => {
    const plot = { id: 'recPlotAlpha', 'Pocket Garden Name': 'Alpha Garden', stage: 'active', plants: [] };
    const load = t.mock.method(Api.maintenance, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, { initialEntry: { pathname: '/plots/recPlotAlpha', search: '?source=map', hash: '#garden', state: { created: true } }, showHome: true, queryData: [[['plot', plot.id], plot]] });
    assert.equal(view.container.querySelector('h1')?.textContent, 'Alpha Garden');
    assert.equal(load.mock.calls.length, 0);
    await view.click('History');
    await waitFor(() => assert.match(view.container.textContent, /No updates recorded yet/));
    assert.equal(view.container.querySelector('h1')?.textContent, 'Alpha Garden');
    assert.equal(load.mock.calls[0].arguments[0].plotId, plot.id);
    assert.equal(view.location.search, '?source=map&tab=updates');
    assert.equal(view.location.hash, '#garden');
    assert.match(view.container.textContent, /Garden created/);
    await view.click('Info');
    assert.equal(view.path, '/plots/recPlotAlpha');
    assert.equal(view.location.search, '?source=map');
    assert.equal(view.location.hash, '#garden');
  });

  await t.test('keeps working History thumbnails accessible when the gallery is offline and recovers on retry', async (t) => {
    const plot = { id: 'recPlotAlpha', stage: 'active' };
    const record = {
      id: 'visit-with-photos',
      date: '2026-09-02',
      credit: 'Contributor',
      activity: [],
      observations: [],
      plants: [],
      photos: [{ id: 'missing-photo', url: '/missing.jpg' }, { id: 'available-photo', url: '/available.jpg' }],
      createdAt: '2026-09-02T12:00:00Z',
    };
    t.mock.method(Api.maintenance, 'index', async () => ({ data: [record], headers: {} }));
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
    t.mock.method(Api.maintenance, 'index', () => history.promise);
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

  await t.test('a later History page opens the exact photo and tracks its identity across refreshes', async (t) => {
    const plot = { id: 'recGallery', Photos: ['/cover.jpg'] };
    const other = { id: 'recOther', Photos: ['/cover.jpg'] };
    const visit = {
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
    t.mock.method(Api.maintenance, 'index', async ({ offset }) => Number(offset) === 0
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

  await t.test('retrying a failed next page appends older updates', async (t) => {
    const plot = { id: 'recPlotAlpha', plants: [] };
    const record = {
      date: null,
      credit: 'Contributor',
      activity: [],
      observations: [],
      plants: [],
      photos: [],
      createdAt: '2026-09-02T12:00:00Z',
    };
    let nextPageAttempts = 0;
    t.mock.method(Api.maintenance, 'index', async ({ offset }) => {
      if (Number(offset) === 0) {
        return { data: [{ ...record, id: 'newer', notes: 'Newer visit' }], headers: { 'x-next-offset': '20' } };
      }
      assert.equal(Number(offset), 20);
      if (++nextPageAttempts === 1) throw new Error('Older updates unavailable');
      return { data: [{ ...record, id: 'older', notes: 'Older visit' }], headers: {} };
    });
    const view = await mount(t, {
      initialEntry: '/plots/recPlotAlpha?tab=updates',
      showHome: true,
      queryData: [[['plot', plot.id], plot]],
    });

    await waitFor(() => assert.match(view.container.textContent, /Newer visit/));
    const [page] = view.client.getQueryData(maintenanceHistoryOptions(plot.id, testViewerKey).queryKey).pages;
    assert.deepEqual(page, { records: [{ ...record, id: 'newer', notes: 'Newer visit' }], nextOffset: '20' });
    assert.equal(view.container.querySelector('article time').dateTime, record.createdAt);
    await view.click('Load more updates');
    await waitFor(() => view.button('Try again'));
    assert.match(view.container.textContent, /Newer visit/);

    await view.click('Try again');
    await waitFor(() => assert.match(view.container.textContent, /Newer visit.*Older visit/s));
  });

  await t.test('an archived garden links back to its original save attempt', async (t) => {
    const plot = { id: 'recPlotArchived', stage: 'archived', plants: [] };
    const draft = { ...newMaintenanceDraft('2026-11-15'), notes: 'A visit before the garden closed' };
    const attempt = { submissionId: draft.submissionId, plotId: plot.id, date: draft.date, notes: draft.notes };
    t.mock.method(Api.maintenance, 'index', async () => ({ data: [], headers: {} }));
    const create = t.mock.method(Api.maintenance, 'create', async (payload) => ({ data: { id: 'saved', activity: [], observations: [], ...payload } }));
    dom.window.sessionStorage.setItem(draftKey(testAccount, plot.id), JSON.stringify({ ...draft, attempt }));
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}?tab=updates`, showHome: true, queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => assert.ok(view.button('Resume update draft')));
    await view.click('Resume update draft');
    await view.click('Try again');
    await waitFor(() => assert.match(view.container.textContent, /Update saved/));
    assert.deepEqual(create.mock.calls[0].arguments[0], attempt);
  });

  await t.test('restores focus to the edited visit after history reloads', async (t) => {
    const plot = { id: 'recPlotFocus', stage: 'active' };
    const record = { id: 'edited-visit', version: 1, plotId: plot.id, date: null, activity: [], observations: [], photos: [], plants: [], credit: 'Contributor', createdAt: '2026-11-15T00:00:00Z' };
    const history = { data: [record], headers: {} };
    const reload = Promise.withResolvers();
    const index = t.mock.method(Api.maintenance, 'index', async () => history);
    t.mock.method(Api.maintenance, 'get', async () => ({ data: record }));
    const view = await mount(t, {
      initialEntry: `/plots/${plot.id}?tab=updates`, showHome: true, queryData: [[['plot', plot.id], plot]],
    });
    await waitFor(() => view.button('Edit update'));
    await view.click('Edit update');
    await waitFor(() => view.button('Cancel'));

    index.mock.mockImplementation(() => reload.promise);
    view.client.removeQueries({ queryKey: maintenanceHistoryOptions(plot.id, testViewerKey).queryKey, exact: true });
    await view.click('Cancel');
    assert.equal(dom.window.document.activeElement, view.container.querySelector('aside'));
    await interact(() => reload.resolve(history));
    await waitFor(() => assert.equal(dom.window.document.activeElement, view.button('Edit update')));
  });

  await t.test('a deleted edit draft can be opened from history and discarded', async (t) => {
    const plot = { id: 'recPlotDeletedDraft', stage: 'active', plants: [] };
    const record = { id: 'deleted-record', version: 1, plotId: plot.id, date: null, notes: 'Original note', activity: [], observations: [], photos: [], plants: [], credit: 'Contributor', createdAt: '2026-11-15T00:00:00Z' };
    let deleted = false;
    t.mock.method(Api.maintenance, 'index', async () => ({ data: deleted ? [] : [record], headers: {} }));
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

  await t.test('soft deletion needs confirmation and refreshes the active history', async (t) => {
    const plot = { id: 'recPlotDelete', stage: 'active', plants: [] };
    const record = { id: 'record-delete', version: 3, date: '2026-09-02', credit: 'Pocket Gardens team', activity: [], observations: [], notes: 'A visit to remove', plants: [], photos: [{ id: 'removed', url: '/removed.jpg' }], createdAt: '2026-09-02T12:00:00Z' };
    let deleted = false;
    t.mock.method(Api.maintenance, 'index', async () => ({ data: deleted ? [] : [record], headers: {} }));
    const remove = t.mock.method(Api.maintenance, 'remove', async () => { deleted = true; return {}; });
    const refresh = Promise.withResolvers();
    t.after(() => refresh.resolve({ data: { visits: [] } }));
    const gallery = t.mock.method(Api.plots, 'photos', () => refresh.promise);
    const view = await mount(t, {
      initialEntry: '/plots/recPlotDelete?tab=updates',
      showHome: true,
      queryData: [[['plot', plot.id], plot], [plotPhotosOptions(plot.id, testViewerKey).queryKey, { visits: [record] }]],
    });
    assert.ok(view.button('View photo (1)'));
    await waitFor(() => assert.match(view.container.textContent, /A visit to remove/));
    await view.click('Delete update');
    await view.click('Keep update');
    assert.equal(remove.mock.calls.length, 0);
    await view.click('Delete update');
    await view.click('Delete this update');
    await waitFor(() => assert.match(view.container.textContent, /No updates recorded yet/));
    assert.deepEqual(remove.mock.calls[0].arguments, [record.id, 3]);
    await waitFor(() => assert.equal(gallery.mock.calls.length, 1));
    await waitFor(() => assert.doesNotMatch(view.container.textContent, /View photo/));
  });

  await t.test('conflict refresh and successful deletion preserve previously loaded pages', async (t) => {
    const plot = { id: 'recPlotPagedDelete', stage: 'active' };
    const record = { version: 1, date: null, credit: 'Contributor', activity: [], observations: [], plants: [], photos: [], createdAt: '2026-09-02T12:00:00Z' };
    const later = { ...record, id: 'later', notes: 'Later visit' };
    const earlier = { ...record, id: 'earlier', notes: 'Earlier visit' };
    const removed = { ...record, id: 'remove', notes: 'Remove this visit' };
    const original = { ...removed, photos: [{ id: 'old', url: '/old.jpg' }] };
    const refresh = Promise.withResolvers();
    let conflicted = false;
    let deleted = false;
    t.mock.method(Api.plots, 'photos', async () => ({ data: { visits: conflicted ? [] : [original] } }));
    const load = t.mock.method(Api.maintenance, 'index', async ({ offset }) => {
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
    const record = { id: 'record-delete-auth', version: 1, date: '2026-09-02', credit: 'Contributor', activity: [], observations: [], notes: 'A visit to remove', plants: [], photos: [], createdAt: '2026-09-02T12:00:00Z' };
    const deleting = Promise.withResolvers();
    t.after(() => deleting.resolve());
    let deleted = false;
    const getPlot = t.mock.method(Api.plots, 'get', async () => ({ data: plot }));
    t.mock.method(Api.maintenance, 'index', async () => ({ data: deleted ? [] : [record], headers: {} }));
    const remove = t.mock.method(Api.maintenance, 'remove', async () => { await deleting.promise; deleted = true; return {}; });
    const view = await mount(t, { initialEntry: `/plots/${plot.id}?tab=updates`, showHome: true, queryData: [[['plot', plot.id], plot]] });
    await waitFor(() => assert.match(view.container.textContent, /A visit to remove/));
    await view.click('Delete update');
    await view.click('Delete this update');
    await waitFor(() => assert.equal(remove.mock.calls.length, 1));
    await interact(() => clearAccountQueries(view.client));
    await view.switchAccount(null);
    await waitFor(() => assert.match(view.container.textContent, /A visit to remove/));
    assert.equal(getPlot.mock.calls.length, 0);
    const detailKey = plotPlantQueryOptions('legacy', 'plant').queryKey;
    view.client.setQueryData(detailKey, { garden: plot });
    await interact(() => deleting.resolve());
    await waitFor(() => assert.match(view.container.textContent, /No updates recorded yet/));
    await waitFor(() => assert.equal(view.client.getQueryState(detailKey).isInvalidated, true));
    await waitFor(() => assert.equal(getPlot.mock.calls.length, 1));
  });
});
