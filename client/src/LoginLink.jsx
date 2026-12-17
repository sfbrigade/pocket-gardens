import { Anchor } from '@mantine/core';
import { Link } from 'react-router';

import { authPath } from './LoginDestination';

export default function LoginLink ({ from, state, children = 'Back to login' }) {
  return <Anchor component={Link} w='fit-content' to={authPath('/login', from)} state={state}>{children}</Anchor>;
}
