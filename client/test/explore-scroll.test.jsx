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

function gardenList (entryKey, props) {
  const plotLink = (id) => ({
    to: `/plots/${id}`,
    onClick: (_event, { scrollTop, source }) => {
      saveExploreSnapshot(entryKey, { focusId: id, source, scrollTop });
    },
  });
  return (
    <MemoryRouter>
      <MantineProvider>
        <ExploreGardenList entryKey={entryKey} plotLink={plotLink} plots={plots} active {...props} />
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
  const { container } = render(gardenList('entry-1'));
  const list = container.querySelector('.explore-list');

  for (let i = 1; i <= 50; i++) {
    list.scrollTop = i * 10;
    fireEvent.scroll(list);
  }
  expect(setItemSpy).not.toHaveBeenCalled();

  act(() => { vi.advanceTimersByTime(149); });
  list.scrollTop = 510;
  fireEvent.scroll(list);
  expect(setItemSpy).not.toHaveBeenCalled();

  act(() => { vi.advanceTimersByTime(1); });
  expect(setItemSpy).toHaveBeenCalledTimes(1);
  expect(readExploreSnapshot('entry-1').scrollTop).toBe(510);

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
  const { container } = render(gardenList('entry-click'));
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

it('flushes the previous entry before restoring the next one', () => {
  const { container, rerender } = render(gardenList('entry-a'));
  const list = container.querySelector('.explore-list');
  fireEvent.scroll(list, { target: { scrollTop: 310 } });
  rerender(gardenList('entry-b'));
  expect(readExploreSnapshot('entry-a').scrollTop).toBe(310);
  expect(list.scrollTop).toBe(0);

  fireEvent.scroll(list, { target: { scrollTop: 140 } });
  rerender(gardenList('entry-a'));
  expect(readExploreSnapshot('entry-b').scrollTop).toBe(140);
  expect(list.scrollTop).toBe(310);
});

it.each([{ active: false }, { plots: undefined }])('flushes and stops tracking while unavailable (%o)', props => {
  const { container, rerender } = render(gardenList('entry'));
  const list = container.querySelector('.explore-list');
  fireEvent.scroll(list, { target: { scrollTop: 420 } });
  rerender(gardenList('entry', props));
  expect(readExploreSnapshot('entry').scrollTop).toBe(420);

  fireEvent.scroll(list, { target: { scrollTop: 0 } });
  act(() => { vi.advanceTimersByTime(150); });
  rerender(gardenList('entry'));
  expect(list.scrollTop).toBe(420);
});

it('flushes on pagehide and unmount', () => {
  const { container, unmount } = render(gardenList('entry'));
  const list = container.querySelector('.explore-list');
  fireEvent.scroll(list, { target: { scrollTop: 530 } });
  window.dispatchEvent(new window.Event('pagehide'));
  expect(readExploreSnapshot('entry').scrollTop).toBe(530);

  fireEvent.scroll(list, { target: { scrollTop: 640 } });
  unmount();
  expect(readExploreSnapshot('entry').scrollTop).toBe(640);
});
