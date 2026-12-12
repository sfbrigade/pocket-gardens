import { setupMapTests } from './helpers/map-harness.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interact, setupPlotTests, waitFor } from './helpers/plot-harness.js';

const garden = {
  id: 'recBalboa',
  'Pocket Garden Name': 'Balboa Garden',
  'Street Address': '10 Balboa Street',
  Latitude: 37.775,
  Longitude: -122.49,
  stage: 'active',
};

const unpinned = {
  id: 'recUnpinned',
  'Pocket Garden Name': 'Garden without a pin',
  'Street City Address (for Maps)': '20 Balboa Street, San Francisco',
};

test('Explore garden results and navigation', async (t) => {
  const { dom, Api, mount } = await setupPlotTests(t);
  setupMapTests(t);
  const plotResponse = (data, next) => ({ data, headers: next ? { 'x-next-offset': '25' } : {} });
  const result = (view, id) => {
    const link = view.container.querySelector(`a[data-explore-result="${id}"]`);
    assert.ok(link, `Missing search result ${id}`);
    return link;
  };
  const resultIds = (view) => [...view.container.querySelectorAll('a[data-explore-result]')].map((element) => element.dataset.exploreResult);
  const pinIds = (view) => [...view.container.querySelectorAll('.garden-pin[data-explore-result]')].map((element) => element.dataset.exploreResult);
  const params = (view) => Object.fromEntries(new URLSearchParams(view.location.search));
  const search = async (view, text) => {
    await view.change('Search gardens', text);
    await view.submit();
  };

  await t.test('keeps cached garden details visible and shows a retry when refreshing fails', async (t) => {
    const get = t.mock.method(Api.plots, 'get', async () => { throw new Error('Temporary connection failure'); });
    const queryKey = ['plot', garden.id];
    const view = await mount(t, {
      initialEntry: `/plots/${garden.id}`, showHome: true, user: null, queryData: [[queryKey, garden]],
    });

    await interact(() => view.client.invalidateQueries({ queryKey, exact: true }));
    await waitFor(() => view.button('Try again'));
    assert.match(view.container.querySelector('aside h1').textContent, /Balboa Garden/);

    get.mock.mockImplementation(async () => ({ data: garden }));
    await view.click('Try again');
    await waitFor(() => assert.doesNotMatch(view.container.textContent, /Unable to load garden/));
  });

  await t.test('lazy-loads the original garden photo and shows a placeholder if it fails', async (t) => {
    const photo = '/api/assets/plot_photos/11111111-1111-4111-8111-111111111111/file/garden.jpg';
    t.mock.method(Api.plots, 'index', async () => plotResponse([{ ...garden, Photos: [photo] }]));
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true });
    const card = await waitFor(() => result(view, garden.id));
    const image = card.querySelector('img');
    assert.equal(image.getAttribute('src'), photo);
    assert.equal(image.getAttribute('loading'), 'lazy');
    await interact(() => image.dispatchEvent(new dom.window.Event('error')));
    assert.equal(card.querySelector('img'), null);
    assert.ok(card.querySelector('.garden-leaf'));
  });

  await t.test('shares global results and paging between views and restores result focus', async (t) => {
    const next = { ...garden, id: 'recNext', 'Pocket Garden Name': 'Next Garden' };
    const index = t.mock.method(Api.plots, 'index', async ({ search, offset, north }) => {
      if (north !== undefined) return plotResponse([]);
      assert.equal(search, 'Balboa');
      return offset === 25 ? plotResponse([next]) : plotResponse([garden, unpinned], true);
    });
    t.mock.method(Api.plots, 'get', async () => ({ data: next }));
    const view = await mount(t, { initialEntry: '/', showHome: true, user: null, canCreatePlot: false });
    await search(view, '  Balboa  ');
    await waitFor(() => assert.deepEqual(pinIds(view), [garden.id]));
    assert.match(view.container.textContent, /1 without a map pin/);
    assert.doesNotMatch(view.container.textContent, /Start a Pocket Garden/);
    const searchCalls = () => index.mock.calls.filter(({ arguments: [query] }) => query.search);
    assert.deepEqual(searchCalls()[0].arguments[0], { search: 'Balboa', offset: 0, pageSize: 25, sort: 'name' });

    await interact(() => view.field('List').click());
    assert.deepEqual(resultIds(view), [garden.id, unpinned.id]);
    assert.match(view.container.textContent, /20 Balboa Street, San Francisco/);
    assert.equal(searchCalls().length, 1);

    await view.click('Next');
    await waitFor(() => assert.deepEqual(resultIds(view), [next.id]));
    assert.equal(searchCalls()[1].arguments[0].offset, 25);
    assert.deepEqual(params(view), { q: 'Balboa', view: 'list', page: '2' });
    const scroll = view.container.querySelector('.explore-list');
    scroll.scrollTop = 200;
    await interact(() => {
      result(view, next.id).focus();
      result(view, next.id).click();
    });
    await waitFor(() => assert.match(view.container.querySelector('aside h1')?.textContent ?? '', /Next Garden/));
    assert.equal(dom.window.document.activeElement, view.container.querySelector('aside'));
    assert.equal(view.path, '/plots/recNext');
    assert.equal(view.location.search, '');
    await view.click('Back to results');
    assert.deepEqual(params(view), { q: 'Balboa', view: 'list', page: '2' });
    assert.equal(view.container.querySelector('.explore-list').scrollTop, 200);
    assert.equal(dom.window.document.activeElement.dataset.exploreResult, next.id);

    await view.navigate(1);
    assert.equal(view.path, '/plots/recNext');
    await view.navigate(-1);
    assert.equal(dom.window.document.activeElement.dataset.exploreResult, next.id);

    await interact(() => view.field('Map').click());
    await waitFor(() => assert.deepEqual(pinIds(view), [next.id]));
    assert.deepEqual(params(view), { q: 'Balboa', page: '2' });
    assert.equal(searchCalls().length, 2);
    await view.click('Clear search');
    assert.deepEqual(params(view), {});
    const searchField = view.field('Search gardens');
    assert.equal(searchField.value, '');
    assert.equal(dom.window.document.activeElement, searchField);
    await waitFor(() => assert.ok(index.mock.calls.some(({ arguments: [query] }) => query.north !== undefined)));
  });

  await t.test('shows the same search results beside the desktop map and restores focus to the chosen control', async (t) => {
    const matchMedia = dom.window.matchMedia;
    t.mock.method(dom.window, 'matchMedia', (media) => ({ ...matchMedia(media), matches: media === '(min-width: 60em)' }));
    const index = t.mock.method(Api.plots, 'index', async () => plotResponse([garden, unpinned]));
    t.mock.method(Api.plots, 'get', async () => ({ data: garden }));
    const view = await mount(t, { initialEntry: '/?q=Balboa', showHome: true });
    await waitFor(() => assert.deepEqual(resultIds(view), [garden.id, unpinned.id]));
    await waitFor(() => assert.deepEqual(pinIds(view), [garden.id]));
    assert.equal(index.mock.calls.length, 1);

    await interact(() => result(view, garden.id).click());
    await view.click('Back to results');
    assert.equal(dom.window.document.activeElement, result(view, garden.id));

    const pin = () => view.container.querySelector('.garden-pin[data-explore-result]');
    await waitFor(() => assert.ok(pin()));
    await interact(() => pin().click());
    await view.click('View garden details');
    await view.click('Back to results');
    await waitFor(() => assert.equal(dom.window.document.activeElement, pin()));
  });

  await t.test('keeps focus on Next while the requested page loads', async (t) => {
    const pageTwo = Promise.withResolvers();
    const index = t.mock.method(Api.plots, 'index', async ({ offset }) => offset ? pageTwo.promise : plotResponse([garden], true));
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true });
    await waitFor(() => assert.deepEqual(resultIds(view), [garden.id]));
    const next = view.button('Next');
    await interact(() => next.focus());
    await view.click('Next');
    assert.equal(next.getAttribute('aria-disabled'), 'true');
    assert.equal(dom.window.document.activeElement, next);
    await view.click('Next');
    assert.deepEqual(index.mock.calls.map(({ arguments: [options] }) => options.offset), [0, 25]);
    await interact(() => pageTwo.resolve(plotResponse([unpinned], true)));
    await waitFor(() => assert.equal(next.getAttribute('aria-disabled'), 'false'));
    assert.equal(dom.window.document.activeElement, next);
  });

  await t.test('returns focus to the originating list result from the mobile detail screen', async (t) => {
    t.mock.method(Api.plots, 'index', async () => plotResponse([garden]));
    t.mock.method(Api.plots, 'get', async () => ({ data: garden }));
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true });
    await waitFor(() => assert.deepEqual(resultIds(view), [garden.id]));
    await interact(() => result(view, garden.id).click());
    await waitFor(() => assert.ok(dom.window.document.querySelector('.explore-details h2')));
    await interact(() => view.button('Back to results').focus());
    await view.click('Back to results');
    await waitFor(() => assert.equal(dom.window.document.activeElement, result(view, garden.id)));
    assert.deepEqual(params(view), { view: 'list' });

    await view.navigate(1);
    assert.equal(view.path, '/plots/recBalboa');
    await view.navigate(-1);
    await waitFor(() => assert.ok(dom.window.document.activeElement === result(view, garden.id)));
  });

  await t.test('restores the latest list selection after switching gardens in the details panel', async (t) => {
    t.mock.method(Api.plots, 'index', async () => plotResponse([garden, unpinned]));
    t.mock.method(Api.plots, 'get', async (id) => ({ data: id === garden.id ? garden : unpinned }));
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true });
    await waitFor(() => assert.deepEqual(resultIds(view), [garden.id, unpinned.id]));
    await interact(() => result(view, garden.id).click());
    const list = view.container.querySelector('.explore-list');
    list.scrollTop = 240;
    await interact(() => result(view, unpinned.id).click());
    assert.equal(view.path, `/plots/${unpinned.id}`);
    await view.click('Back to results');
    assert.deepEqual(params(view), { view: 'list' });
    assert.equal(list.scrollTop, 240);
    assert.equal(dom.window.document.activeElement.dataset.exploreResult, unpinned.id);
  });

  await t.test('keeps newer results through obsolete requests, retry, and empty results', async (t) => {
    const delayed = Promise.withResolvers();
    let attempts = 0;
    const index = t.mock.method(Api.plots, 'index', async ({ search }) => {
      if (!search) return plotResponse([]);
      if (search === 'old') return delayed.promise;
      if (search === 'error' && ++attempts === 1) throw new Error('Network failure');
      return plotResponse(search === 'empty' ? [] : [garden]);
    });
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true });
    await search(view, 'old');
    await waitFor(() => assert.ok(index.mock.calls.some(({ arguments: [params] }) => params.search === 'old')));
    const signal = index.mock.calls.find(({ arguments: [params] }) => params.search === 'old').arguments[1];
    await search(view, 'error');
    assert.equal(signal.aborted, true);
    await waitFor(() => assert.match(view.container.textContent, /Unable to load gardens/));
    await view.click('Try again');
    await waitFor(() => assert.deepEqual(resultIds(view), [garden.id]));
    await interact(() => delayed.resolve(plotResponse([unpinned])));
    assert.deepEqual(resultIds(view), [garden.id]);
    await search(view, 'empty');
    await waitFor(() => assert.match(view.container.textContent, /No gardens match your search/));
    assert.deepEqual(resultIds(view), []);
  });

  await t.test('keeps a truncated search URL valid for HTTP encoding', async (t) => {
    const prefix = 'x'.repeat(199);
    const search = new URLSearchParams({ view: 'list', q: `\0${prefix}🌱` });
    t.mock.method(Api.plots, 'index', async ({ search }) => {
      assert.equal(encodeURIComponent(search), prefix);
      return plotResponse([garden]);
    });
    const view = await mount(t, { initialEntry: `/?${search}`, showHome: true });
    await waitFor(() => assert.deepEqual(resultIds(view), [garden.id]));
    assert.equal(view.field('Search gardens').value, prefix);
  });

  await t.test('returns to viewport browsing from an unfiltered list page', async (t) => {
    const index = t.mock.method(Api.plots, 'index', async () => plotResponse([garden]));
    const view = await mount(t, { initialEntry: '/?view=list&page=2', showHome: true });
    await waitFor(() => assert.deepEqual(resultIds(view), [garden.id]));
    await interact(() => view.field('List').click());
    assert.deepEqual(params(view), { view: 'list', page: '2' });
    await interact(() => view.field('Map').click());
    assert.deepEqual(params(view), { page: '2' });
    await waitFor(() => assert.ok(index.mock.calls.some(({ arguments: [query] }) => query.north !== undefined)));
    await interact(() => view.field('List').click());
    assert.deepEqual(params(view), { view: 'list', page: '2' });
    assert.deepEqual(resultIds(view), [garden.id]);
  });

  await t.test('returns from editing to refreshed Explore results', async (t) => {
    const user = { id: 'editor', isAdmin: true, emailVerified: true, banned: false };
    let current = garden;
    t.mock.method(Api.plots, 'index', async ({ search }) => plotResponse(search && current !== garden ? [] : [current]));
    t.mock.method(Api.plots, 'get', async () => ({ data: current }));
    t.mock.method(Api.plots, 'update', async (_id, changes) => {
      current = { ...garden, ...changes };
      return { data: current };
    });
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true, user });
    await search(view, 'Balboa Garden');
    await waitFor(() => assert.deepEqual(resultIds(view), [garden.id]));
    await interact(() => result(view, garden.id).click());
    await waitFor(() => view.button('Edit garden details'));
    await view.click('Edit garden details');
    await waitFor(() => assert.equal(view.field('Garden title').value, 'Balboa Garden'));
    await view.change('Garden title', 'Renamed Garden');
    await view.submit();
    await waitFor(() => assert.match(view.container.textContent, /Garden details saved/));
    await view.click('Back to results');
    assert.deepEqual(params(view), { q: 'Balboa Garden', view: 'list' });
    await waitFor(() => assert.match(view.container.textContent, /No gardens match your search/));
    assert.deepEqual(resultIds(view), []);
    await view.navigate(-1);
    assert.equal(view.path, '/');
    assert.deepEqual(params(view), { view: 'list' });
    await waitFor(() => assert.match(view.container.textContent, /Renamed Garden/));
  });

  await t.test('returns through nested maintenance links to the original Explore entry', async (t) => {
    t.mock.method(Api.plots, 'index', async () => plotResponse([garden]));
    t.mock.method(Api.plots, 'get', async () => ({ data: garden }));
    t.mock.method(Api.maintenance, 'index', async () => ({ data: [], headers: {} }));
    const view = await mount(t, { initialEntry: '/?view=list', showHome: true });
    await search(view, 'Balboa');
    await waitFor(() => assert.deepEqual(resultIds(view), [garden.id]));
    await interact(() => result(view, garden.id).click());
    await waitFor(() => view.button('History'));
    await view.click('History');
    await waitFor(() => view.button('Add an update'));
    await view.click('Add an update');
    await waitFor(() => view.button('Cancel'));
    await view.click('Cancel');
    await view.click('Back to results');
    assert.deepEqual(params(view), { q: 'Balboa', view: 'list' });
    assert.equal(dom.window.document.activeElement.dataset.exploreResult, garden.id);
    await view.navigate(-1);
    assert.deepEqual(params(view), { view: 'list' });
  });
});
