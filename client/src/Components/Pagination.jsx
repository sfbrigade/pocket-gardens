import { Group, Pagination as MPagination } from '@mantine/core';
import { Link } from 'react-router';

function Pagination ({ page, lastPage, otherParams = {}, disabled = false }) {
  function linkProps (page) {
    if (disabled) return { disabled: true };
    return { component: Link, to: `?${new URLSearchParams({ ...otherParams, page })}` };
  }

  return (
    <MPagination.Root
      value={page}
      onChange={() => window.scrollTo(0, 0)}
      total={lastPage}
      disabled={disabled}
      getItemProps={linkProps}
    >
      <Group gap={7} mt='xl'>
        <MPagination.First {...linkProps(1)} />
        <MPagination.Previous {...linkProps(Math.max(1, page - 1))} />
        <MPagination.Items />
        <MPagination.Next {...linkProps(Math.min(lastPage, page + 1))} />
        <MPagination.Last {...linkProps(lastPage)} />
      </Group>
    </MPagination.Root>
  );
}

export default Pagination;
