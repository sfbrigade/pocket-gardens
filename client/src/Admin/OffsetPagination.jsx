import { Link } from 'react-router';
import { Button, Group, Pagination, Text, useMantineTheme } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import table from 'src/Admin/AdminTable.module.css';

function PageButton ({ to, state, children }) {
  return to
    ? <Button component={Link} to={to} state={state} variant='default' radius='xl'>{children}</Button>
    : <Button disabled variant='default' radius='xl'>{children}</Button>;
}

function NumberedPagination ({ page, lastPage, disabled, getHref, linkState }) {
  const theme = useMantineTheme();
  const wide = useMediaQuery(`(min-width: ${theme.breakpoints.xs})`, false);

  if (page > 1 && page > lastPage) {
    const target = Math.max(1, lastPage);
    return (
      <Group mt='md'>
        <PageButton to={disabled ? null : getHref(target)} state={linkState}>Back to page {target}</PageButton>
      </Group>
    );
  }

  const controls = {
    first: ['First page', 1],
    previous: ['Previous page', page - 1],
    next: ['Next page', page + 1],
    last: ['Last page', lastPage],
  };
  const linkProps = target => disabled ? {} : { component: Link, to: getHref(target), state: linkState };

  return (
    <Pagination
      mt='md'
      size={wide ? 'md' : 'sm'}
      gap={4}
      siblings={wide ? 1 : 0}
      withEdges
      hideWithOnePage
      value={page}
      total={lastPage}
      disabled={disabled}
      onChange={() => window.scrollTo(0, 0)}
      getItemProps={linkProps}
      getControlProps={(control) => {
        const [label, target] = controls[control];
        return {
          'aria-label': label,
          ...(target >= 1 && target <= lastPage && target !== page && linkProps(target)),
        };
      }}
    />
  );
}

function OffsetPagination (props) {
  const { page, hasMore, lastPage, getHref, linkState } = props;
  if (lastPage != null) return <NumberedPagination {...props} />;
  if (page <= 1 && !hasMore) return null;

  return (
    <Group mt='md'>
      <PageButton to={page > 1 ? getHref(page - 1) : null} state={linkState}>
        Previous
      </PageButton>
      <Text size='sm' c='dimmed' className={table.count}>Page {page}</Text>
      <PageButton to={hasMore ? getHref(page + 1) : null} state={linkState}>
        Next
      </PageButton>
    </Group>
  );
}

export default OffsetPagination;
