import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Group, SegmentedControl, Text, TextInput } from '@mantine/core';
import { ChevronRight, Search } from 'lucide-react';
import { Link } from 'react-router';
import { MAX_EXPLORE_PAGE, MAX_SEARCH_LENGTH, plainLinkClick, readExploreSnapshot, saveExploreSnapshot } from '../explore';
import { EXPLORE_PAGE_SIZE } from '../plots';
import GardenIdentity from './GardenIdentity';

export function ExploreToolbar ({ query, view, onSearch, onView, onClearArea }) {
  const [input, setInput] = useState(query);
  const inputRef = useRef(null);
  useLayoutEffect(() => setInput(query), [query]);

  return (
    <Box className='explore-toolbar'>
      <form
        role='search' className='explore-search' onSubmit={(event) => {
          event.preventDefault();
          const value = input.trim();
          setInput(value);
          onSearch(value);
        }}
      >
        <TextInput
          ref={inputRef} aria-label='Search gardens' placeholder='Name, address, or Garden ID'
          type='search' value={input} maxLength={MAX_SEARCH_LENGTH}
          className='explore-search-input'
          onChange={(event) => setInput(event.currentTarget.value)}
        />
        <Button type='submit' variant='default' aria-label='Search' className='explore-search-submit'>
          <Search size={20} aria-hidden='true' />
        </Button>
      </form>
      <SegmentedControl
        aria-label='Explore view' value={view} onChange={onView}
        data={[{ label: 'Map', value: 'map' }, { label: 'List', value: 'list' }]}
        size='sm' radius='md' p={3} bd='1px solid var(--garden-line)' bg='var(--garden-tint)'
        color='var(--garden-surface)' withItemsBorders={false}
        classNames={{ label: 'explore-view-label' }}
      />
      {(input || query || onClearArea) && (
        <Group gap='xs' className='explore-search-actions'>
          {(input || query) && (
            <Button
              type='button' variant='subtle' onClick={() => {
                setInput('');
                if (query) onSearch('');
                inputRef.current?.focus();
              }}
            >Clear search
            </Button>
          )}
          {onClearArea && <Button variant='subtle' onClick={onClearArea}>Show all gardens</Button>}
        </Group>
      )}
    </Box>
  );
}

export function ExploreCreateLink (props) {
  return (
    <Link {...props} className='explore-create' aria-label='Start a Pocket Garden'>
      <span className='explore-create-icon' aria-hidden='true'>+</span>
      <span><strong>Start a Pocket Garden</strong><small>Put a spot on the map and tell us what you know.</small></span>
      <ChevronRight size={16} className='garden-chevron' aria-hidden='true' />
    </Link>
  );
}

export function ExploreResultStatus ({ search, area, page, results, unmapped, onPage }) {
  const plots = results.data?.plots;
  const count = plots?.length ?? 0;
  const start = (page - 1) * EXPLORE_PAGE_SIZE + 1;
  const canGoBack = page > 1;
  const canGoNext = !results.isError && Boolean(results.data?.hasNext) && page < MAX_EXPLORE_PAGE;
  let message;
  if (results.isPending) message = 'Loading gardens…';
  else if (!count) message = page > 1 ? 'No gardens on this page.' : search ? 'No gardens match your search.' : area ? 'No gardens in this map area.' : 'No gardens recorded.';
  else message = `${search ? 'Search results' : area ? 'Gardens in this map area' : 'All gardens'} · Showing ${count === 1 ? start : `${start}–${start + count - 1}`}${results.data.hasNext ? ' · More results available' : ''}`;
  return (
    <Group className='explore-result-status' justify='space-between' gap='xs'>
      {results.isError
        ? (
          <Alert color='red' role='alert'>
            Unable to load gardens. <Button variant='subtle' size='compact-sm' disabled={results.isFetching} onClick={() => results.refetch()}>Try again</Button>
          </Alert>
          )
        : <Text size='sm' role='status'>{message}{unmapped > 0 && ` · ${unmapped} without a map pin`}</Text>}
      {onPage && (
        <Group className='explore-pagination' data-single-page={!(canGoBack || results.data?.hasNext) || undefined} role='group' aria-label='Result pages' gap='xs'>
          <Button
            variant='default' size='sm' aria-disabled={!canGoBack} data-disabled={!canGoBack || undefined}
            tabIndex={canGoBack ? undefined : -1} onClick={() => { if (canGoBack) onPage(page - 1); }}
          >
            Previous
          </Button>
          <Text size='sm'>Page {page}</Text>
          <Button
            variant='default' size='sm' aria-disabled={!canGoNext} data-disabled={!canGoNext || undefined}
            tabIndex={canGoNext ? undefined : -1} onClick={() => { if (canGoNext) onPage(page + 1); }}
          >
            Next
          </Button>
        </Group>
      )}
    </Group>
  );
}

const SCROLL_SAVE_DELAY_MS = 150;

export function ExploreGardenList ({ plots, entryKey, active, plotLink, focusId, restoreFocus }) {
  const list = useRef(null);
  const pendingScroll = useRef(null);
  const ready = Boolean(plots);

  const cancelPendingScroll = useCallback(() => {
    const pending = pendingScroll.current;
    if (!pending) return;
    clearTimeout(pending.timerId);
    pendingScroll.current = null;
  }, []);

  const flushPendingScroll = useCallback(() => {
    const pending = pendingScroll.current;
    if (!pending) return;
    clearTimeout(pending.timerId);
    pendingScroll.current = null;
    saveExploreSnapshot(pending.entryKey, { scrollTop: pending.scrollTop });
  }, []);

  useLayoutEffect(() => {
    if (active && ready) list.current.scrollTop = readExploreSnapshot(entryKey).scrollTop ?? 0;
    return flushPendingScroll;
  }, [active, entryKey, ready, flushPendingScroll]);

  useEffect(() => {
    window.addEventListener('pagehide', flushPendingScroll);
    return () => window.removeEventListener('pagehide', flushPendingScroll);
  }, [flushPendingScroll]);

  return (
    <Box
      ref={list} className='explore-list' onScroll={(event) => {
        if (!active || !ready) return;
        const scrollTop = event.currentTarget.scrollTop;
        if (pendingScroll.current && pendingScroll.current.entryKey !== entryKey) {
          flushPendingScroll();
        }
        if (pendingScroll.current) {
          pendingScroll.current.scrollTop = scrollTop;
          return;
        }
        const pending = {
          entryKey,
          scrollTop,
          timerId: setTimeout(() => {
            if (pendingScroll.current !== pending) return;
            pendingScroll.current = null;
            saveExploreSnapshot(pending.entryKey, { scrollTop: pending.scrollTop });
          }, SCROLL_SAVE_DELAY_MS),
        };
        pendingScroll.current = pending;
      }}
    >
      {!!plots?.length && (
        <ul className='explore-gardens' role='list' aria-label='Gardens'>
          {plots.map((plot) => {
            const link = plotLink(plot.id);
            return (
              <li key={plot.id}>
                <Link
                  ref={plot.id === focusId ? restoreFocus : undefined} {...link} data-explore-result={plot.id}
                  className='garden-result-card'
                  onClick={(event) => {
                    if (link.onClick && plainLinkClick(event)) cancelPendingScroll();
                    link.onClick?.(event, { scrollTop: list.current.scrollTop, source: 'list' });
                  }}
                >
                  <GardenIdentity plot={plot} />
                  <ChevronRight size={16} className='garden-chevron' aria-hidden='true' />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Box>
  );
}
