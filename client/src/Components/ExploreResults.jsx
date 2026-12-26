import { useCallback, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { ActionIcon, Alert, Box, Button, Group, SegmentedControl, Stack, Text, TextInput, ThemeIcon, UnstyledButton } from '@mantine/core';
import { ChevronRight, Plus, Search } from 'lucide-react';
import { Link } from 'react-router';
import { MAX_EXPLORE_PAGE, MAX_SEARCH_LENGTH, plainLinkClick, readExploreSnapshot, saveExploreSnapshot } from '../explore';
import { EXPLORE_PAGE_SIZE } from '../plots';
import { useExploreLocation } from 'src/ExploreLocation';
import GardenIdentity from './GardenIdentity';
import formButton from 'src/GardenFormButton.module.css';
import classes from './ExploreResults.module.css';

export function ExploreToolbar ({ query, view, onSearch, onView, onClearArea, onLocationChange }) {
  const location = useExploreLocation();
  const [input, setInput] = useState(query);
  const inputRef = useRef(null);
  useLayoutEffect(() => setInput(query), [query]);

  return (
    <Group wrap='wrap' align='center' gap={8} px={14} py={10} className={classes.toolbar}>
      <Box
        component='form'
        role='search'
        flex='1 1 min(140px, 100%)'
        miw={0}
        onSubmit={(event) => {
          event.preventDefault();
          const value = input.trim();
          setInput(value);
          onSearch(value);
        }}
      >
        <TextInput
          ref={inputRef} aria-label='Search gardens' placeholder='Name, ID, plant, address…' title='Search by name, plant, address, landmark, neighborhood, or Garden ID'
          type='search' value={input} maxLength={MAX_SEARCH_LENGTH}
          classNames={{ input: classes.searchInput }}
          rightSectionWidth='var(--garden-tap-compact)'
          rightSectionPointerEvents='all'
          rightSection={(
            <ActionIcon type='submit' variant='subtle' c='var(--garden-ink)' size='var(--garden-tap-compact)' aria-label='Search'>
              <Search size={20} aria-hidden='true' />
            </ActionIcon>
          )}
          onChange={(event) => setInput(event.currentTarget.value)}
        />
      </Box>
      <SegmentedControl
        aria-label='Explore view' value={view} onChange={onView}
        data={[{ label: 'Map', value: 'map' }, { label: 'List', value: 'list' }]}
        size='sm' radius='md' p={3} bd='1px solid var(--garden-line)' bg='var(--garden-tint)'
        color='var(--garden-surface)' withItemsBorders={false}
        classNames={{ label: classes.viewLabel }}
      />
      {view === 'list' && (
        <Group gap='xs' flex='0 0 100%'>
          <Button variant='default' size='sm' loading={location.locating} onClick={() => location.locate({ onOriginChange: onLocationChange })}>Use my location</Button>
          {location.origin && <Button variant='subtle' size='sm' onClick={() => location.clear(onLocationChange)}>Clear location</Button>}
          {location.message && <Text size='sm' role='status'>{location.message}</Text>}
          {location.failed && (
            <Button size='sm' variant='light' classNames={formButton} onClick={() => onView('map')}>
              Choose location on map
            </Button>
          )}
        </Group>
      )}
      {(input || query || onClearArea) && (
        <Group gap='xs' flex='0 0 100%'>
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
    </Group>
  );
}

export function ExploreCreateLink (props) {
  return (
    <UnstyledButton
      component={Link}
      {...props}
      display='flex'
      p={{ base: 8, md: 14 }}
      mx={14}
      mt={{ base: 6, md: 12 }}
      mb={4}
      bdrs='lg'
      c='var(--garden-ink)'
      bd='1px dashed var(--garden-line-strong)'
      className={classes.card}
      aria-label='Start a Pocket Garden'
    >
      <Group wrap='nowrap' align='center' gap={12} w='100%'>
        <ThemeIcon size={30} radius='sm' bg='var(--garden-stage-potential-bg)' c='var(--garden-stage-potential-color)' flex='0 0 30px'>
          <Plus size={20} aria-hidden='true' />
        </ThemeIcon>
        <Box flex={1} miw={0}>
          <Text component='strong' display='block' fw={700}>Start a Pocket Garden</Text>
          <Text component='small' visibleFrom='md' display='block' fz='0.875rem' c='dimmed'>Put a spot on the map and tell us what you know.</Text>
        </Box>
        <Box display='flex' flex='0 0 auto' c='dimmed'>
          <ChevronRight size={16} aria-hidden='true' />
        </Box>
      </Group>
    </UnstyledButton>
  );
}

export function ExploreResultStatus ({ nearest, search, area, page, results, unmapped, onPage }) {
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
    <Group px={14} py={8} c='dimmed' justify='space-between' gap='xs'>
      {results.isError
        ? (
          <Alert color='red' role='alert'>
            Unable to load gardens. <Button variant='subtle' size='compact-sm' disabled={results.isFetching} onClick={() => results.refetch()}>Try again</Button>
          </Alert>
          )
        : <Text size='sm' role='status'>{message}{nearest && count > 0 && ' · Nearest first'}{unmapped > 0 && ` · ${unmapped} without a map pin`}</Text>}
      {onPage && (
        <Group className={classes.pagination} data-single-page={!(canGoBack || results.data?.hasNext) || undefined} role='group' aria-label='Result pages' gap='xs'>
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

export function ExploreGardenList ({ ref, plots, entryKey, active, plotLink, focusId, restoreFocus }) {
  const list = useRef(null);
  const pendingScroll = useRef(null);
  const ready = Boolean(plots);

  const cancelPendingScroll = useCallback(() => {
    const pending = pendingScroll.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingScroll.current = null;
    return pending;
  }, []);

  useImperativeHandle(ref, () => ({
    resetScroll () {
      cancelPendingScroll();
      if (list.current) list.current.scrollTop = 0;
    },
  }), [cancelPendingScroll]);

  const flushPendingScroll = useCallback(() => {
    const pending = cancelPendingScroll();
    if (pending) saveExploreSnapshot(entryKey, { scrollTop: pending.scrollTop });
  }, [entryKey, cancelPendingScroll]);

  useLayoutEffect(() => {
    if (!active || !ready) return;
    list.current.scrollTop = readExploreSnapshot(entryKey).scrollTop ?? 0;
    window.addEventListener('pagehide', flushPendingScroll);
    return () => {
      window.removeEventListener('pagehide', flushPendingScroll);
      flushPendingScroll();
    };
  }, [active, entryKey, ready, flushPendingScroll]);

  function onScroll (event) {
    if (!active || !ready) return;
    pendingScroll.current ??= { timer: setTimeout(flushPendingScroll, SCROLL_SAVE_DELAY_MS) };
    pendingScroll.current.scrollTop = event.currentTarget.scrollTop;
  }

  return (
    <Box ref={list} data-explore-scroll flex={1} mih={0} px={14} pt={4} pb={16} className={classes.list} onScroll={onScroll}>
      {!!plots?.length && (
        <Stack component='ul' gap={10} p={0} m={0} className={classes.gardens} role='list' aria-label='Gardens'>
          {plots.map((plot) => {
            const link = plotLink(plot.id);
            return (
              <li key={plot.id}>
                <UnstyledButton
                  component={Link}
                  ref={plot.id === focusId ? restoreFocus : undefined}
                  {...link}
                  data-explore-result={plot.id}
                  display='flex'
                  w='100%'
                  p={14}
                  bdrs='lg'
                  c='var(--garden-ink)'
                  bd='1px solid var(--garden-line)'
                  className={classes.card}
                  onClick={(event) => {
                    if (link.onClick && plainLinkClick(event)) cancelPendingScroll();
                    link.onClick?.(event, { scrollTop: list.current.scrollTop, source: 'list' });
                  }}
                >
                  <Group wrap='nowrap' align='flex-start' justify='space-between' gap={12} w='100%'>
                    <GardenIdentity plot={plot} />
                    <Box display='flex' flex='0 0 auto' c='dimmed' my='auto'>
                      <ChevronRight size={16} aria-hidden='true' />
                    </Box>
                  </Group>
                </UnstyledButton>
              </li>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}
