import { Center, Loader } from '@mantine/core';

export default function PageLoader ({ label }) {
  return (
    <Center mih='calc(100dvh - var(--app-shell-header-offset, 0px) - 2 * var(--app-shell-padding, 0px))'>
      <Loader role='status' aria-label={label} />
    </Center>
  );
}
