import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { MantineProvider } from '@mantine/core';

import { ExploreGardenList } from '../src/Components/ExploreResults';
import { readExploreSnapshot, saveExploreSnapshot } from '../src/explore';

const plots = [
  { id: 'recAlpha', 'Pocket Garden Name': 'Alpha Garden', 'Street Address': '1 Alpha St' },
  { id: 'recBeta', 'Pocket Garden Name': 'Beta Garden', 'Street Address': '2 Beta St' },
];

function makePlotLink (entryKey) {
  return (id) => ({
    to: `/plots/${id}`,
    onClick: (_event, { scrollTop, source }) => {
      saveExploreSnapshot(entryKey, { focusId: id, source, scrollTop });
    },
  });
}

function renderList (props) {
  return render(
    <MemoryRouter>
      <MantineProvider>
        <ExploreGardenList plots={plots} active {...props} />
      </MantineProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

it('throttles rapid scroll bursts to one trailing storage write with the latest position', () => {
  const setItemSpy = vi.spyOn(window.Storage.prototype, 'setItem');
  const { container } = renderList({ entryKey: 'entry-1', plotLink: makePlotLink('entry-1') });
  const list = container.querySelector('.explore-list');

  for (let i = 1; i <= 50; i++) {
    list.scrollTop = i * 10;
    fireEvent.scroll(list);
  }
  expect(setItemSpy).not.toHaveBeenCalled();

  act(() => { vi.advanceTimersByTime(149); });
  expect(setItemSpy).not.toHaveBeenCalled();

  act(() => { vi.advanceTimersByTime(1); });
  expect(setItemSpy).toHaveBeenCalledTimes(1);
  expect(readExploreSnapshot('entry-1').scrollTop).toBe(500);

  // Subsequent continuous scroll burst triggers another bounded trailing write.
  list.scrollTop = 620;
  fireEvent.scroll(list);
  list.scrollTop = 740;
  fireEvent.scroll(list);
  expect(setItemSpy).toHaveBeenCalledTimes(1);

  act(() => { vi.advanceTimersByTime(150); });
  expect(setItemSpy).toHaveBeenCalledTimes(2);
  expect(readExploreSnapshot('entry-1').scrollTop).toBe(740);
});

it('persists immediately on result click before the throttle timer fires and cancels the superseded timer', () => {
  const setItemSpy = vi.spyOn(window.Storage.prototype, 'setItem');
  const { container } = renderList({ entryKey: 'entry-click', plotLink: makePlotLink('entry-click') });
  const list = container.querySelector('.explore-list');

  list.scrollTop = 180;
  fireEvent.scroll(list);
  expect(setItemSpy).not.toHaveBeenCalled();

  // Scroll moves slightly before clicking a card; click should save the latest scrollTop immediately.
  list.scrollTop = 215;
  fireEvent.click(container.querySelector('a[data-explore-result="recBeta"]'));
  expect(setItemSpy).toHaveBeenCalledTimes(1);
  expect(readExploreSnapshot('entry-click')).toEqual({
    focusId: 'recBeta',
    source: 'list',
    scrollTop: 215,
  });

  // Advancing past the original throttle window must not perform a stale write.
  act(() => { vi.advanceTimersByTime(200); });
  expect(setItemSpy).toHaveBeenCalledTimes(1);
  expect(readExploreSnapshot('entry-click').scrollTop).toBe(215);
});

it('flushes pending scroll to the original entry on entry change, deactivation, ready loss, unmount, and pagehide', () => {
  const { container, rerender, unmount } = renderList({ entryKey: 'entry-a', plotLink: makePlotLink('entry-a') });
  const list = container.querySelector('.explore-list');

  // 1. Entry change isolates scroll positions per history entry.
  list.scrollTop = 310;
  fireEvent.scroll(list);
  rerender(
    <MemoryRouter>
      <MantineProvider>
        <ExploreGardenList plots={plots} active entryKey='entry-b' plotLink={makePlotLink('entry-b')} />
      </MantineProvider>
    </MemoryRouter>
  );
  expect(readExploreSnapshot('entry-a').scrollTop).toBe(310);
  expect(readExploreSnapshot('entry-b').scrollTop).toBeUndefined();
  expect(list.scrollTop).toBe(0);

  // 2. Deactivation flushes pending scroll and returning restores it.
  list.scrollTop = 140;
  fireEvent.scroll(list);
  rerender(
    <MemoryRouter>
      <MantineProvider>
        <ExploreGardenList plots={plots} active={false} entryKey='entry-b' plotLink={makePlotLink('entry-b')} />
      </MantineProvider>
    </MemoryRouter>
  );
  expect(readExploreSnapshot('entry-b').scrollTop).toBe(140);

  rerender(
    <MemoryRouter>
      <MantineProvider>
        <ExploreGardenList plots={plots} active entryKey='entry-a' plotLink={makePlotLink('entry-a')} />
      </MantineProvider>
    </MemoryRouter>
  );
  expect(list.scrollTop).toBe(310);

  // 3. Losing ready results (plots=undefined) flushes pending scroll.
  list.scrollTop = 420;
  fireEvent.scroll(list);
  rerender(
    <MemoryRouter>
      <MantineProvider>
        <ExploreGardenList plots={undefined} active entryKey='entry-a' plotLink={makePlotLink('entry-a')} />
      </MantineProvider>
    </MemoryRouter>
  );
  expect(readExploreSnapshot('entry-a').scrollTop).toBe(420);

  // 4. pagehide flushes pending scroll immediately.
  rerender(
    <MemoryRouter>
      <MantineProvider>
        <ExploreGardenList plots={plots} active entryKey='entry-a' plotLink={makePlotLink('entry-a')} />
      </MantineProvider>
    </MemoryRouter>
  );
  list.scrollTop = 530;
  fireEvent.scroll(list);
  window.dispatchEvent(new window.Event('pagehide'));
  expect(readExploreSnapshot('entry-a').scrollTop).toBe(530);

  // 5. Unmount flushes pending scroll immediately.
  list.scrollTop = 640;
  fireEvent.scroll(list);
  unmount();
  expect(readExploreSnapshot('entry-a').scrollTop).toBe(640);
});
