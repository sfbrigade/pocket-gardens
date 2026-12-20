import { Link } from 'react-router';
import { Button, Group, Text } from '@mantine/core';
import classes from './OffsetPagination.module.css';

function PageButton ({ to, state, children }) {
  return to
    ? <Button component={Link} to={to} state={state} variant='default' radius='xl'>{children}</Button>
    : <Button disabled variant='default' radius='xl'>{children}</Button>;
}

function OffsetPagination ({ page, hasMore, getHref, linkState }) {
  if (page <= 1 && !hasMore) return null;

  return (
    <Group mt='md'>
      <PageButton to={page > 1 ? getHref(page - 1) : null} state={linkState}>
        Previous
      </PageButton>
      <Text size='sm' c='dimmed' className={classes.page}>Page {page}</Text>
      <PageButton to={hasMore ? getHref(page + 1) : null} state={linkState}>
        Next
      </PageButton>
    </Group>
  );
}

export default OffsetPagination;
