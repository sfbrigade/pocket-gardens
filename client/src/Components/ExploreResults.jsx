import { useLayoutEffect, useRef, useState } from 'react';
import { Alert, Anchor, Box, Button, Group, Paper, Text, TextInput } from '@mantine/core';
import { Link } from 'react-router';
import { EXPLORE_PAGE_SIZE, MAX_EXPLORE_PAGE, MAX_SEARCH_LENGTH, readExploreSnapshot, saveExploreSnapshot } from '../explore';
import { plotAddress, plotDisplayName, plotStageLabel, publicPlotPath } from '../plots';

export function ExploreToolbar ({ query, view, onSearch, onView, onClearArea, createProps }) {
  const [input, setInput] = useState(query);
  const [previousQuery, setPreviousQuery] = useState(query);
  const inputRef = useRef(null);
  if (previousQuery !== query) {
    setPreviousQuery(query);
    setInput(query);
  }

  return (
    <Box className='explore-toolbar'>
      <form
        role='search' onSubmit={(event) => {
          event.preventDefault();
          const value = input.trim();
          setInput(value);
          onSearch(value);
        }}
      >
        <Group align='end' gap='xs'>
          <TextInput
            ref={inputRef} label='Search gardens' placeholder='Name, address, or Garden ID'
            type='search' value={input} maxLength={MAX_SEARCH_LENGTH}
            className='explore-search-input' onChange={(event) => setInput(event.currentTarget.value)}
          />
          <Button type='submit' color='blue.8'>Search</Button>
          {(input || query) && (
            <Button
              type='button' variant='subtle' c='var(--explore-link-color)' onClick={() => {
                setInput('');
                onSearch('');
                inputRef.current?.focus();
              }}
            >
              Clear search
            </Button>
          )}
        </Group>
      </form>
      <Group gap='xs' justify='space-between'>
        <Group role='group' aria-label='Explore view' gap='xs'>
          <Button color='blue.8' variant={view === 'map' ? 'filled' : 'default'} aria-pressed={view === 'map'} onClick={() => onView('map')}>Map</Button>
          <Button color='blue.8' variant={view === 'list' ? 'filled' : 'default'} aria-pressed={view === 'list'} onClick={() => onView('list')}>List</Button>
          {onClearArea && <Button variant='subtle' onClick={onClearArea}>Show all gardens</Button>}
        </Group>
        {createProps && <Button component={Link} {...createProps} color='green' autoContrast>Create a garden</Button>}
      </Group>
    </Box>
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

export function ExploreGardenList ({ plots, entryKey, active, plotLink, focusId, restoreFocus }) {
  const list = useRef(null);
  const ready = Boolean(plots);
  useLayoutEffect(() => {
    if (active && ready) list.current.scrollTop = readExploreSnapshot(entryKey).scrollTop ?? 0;
  }, [active, entryKey, ready]);

  return (
    <Box
      ref={list} className='explore-list' onScroll={(event) => {
        if (active && ready) saveExploreSnapshot(entryKey, { scrollTop: event.currentTarget.scrollTop });
      }}
    >
      {!!plots?.length && (
        <ul className='explore-gardens' role='list' aria-label='Gardens'>
          {plots.map((plot) => {
            const link = plotLink(plot.id);
            const address = plotAddress(plot);
            return (
              <li key={plot.id}>
                <Paper withBorder p='sm' radius='md'>
                  <Anchor
                    ref={plot.id === focusId ? restoreFocus : undefined} component={Link} to={publicPlotPath(plot.id)} {...link} data-explore-result={plot.id} fw={650} c='var(--explore-link-color)'
                    onClick={(event) => link?.onClick?.(event, list.current.scrollTop)}
                  >{plotDisplayName(plot)}
                  </Anchor>
                  {address && <Text size='sm'>{address}</Text>}
                  <Text size='sm' c='var(--explore-muted-color)'>{plotStageLabel(plot.stage)}</Text>
                  <Text size='xs' c='var(--explore-muted-color)'>Garden ID {plot.id}</Text>
                </Paper>
              </li>
            );
          })}
        </ul>
      )}
    </Box>
  );
}
