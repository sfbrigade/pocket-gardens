import { useNavigate } from 'react-router';
import { useMutation } from '@tanstack/react-query';

import Api from './Api';
import { authPath } from './LoginDestination';

export default function useRegistration ({ from }) {
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (values) => Api.auth.register({
      ...values,
      callbackURL: from,
    }),
    onSuccess: (_, values) => navigate(authPath('/login', from), {
      state: {
        email: values.email,
        flash: 'Check your inbox for a link to complete registration and log in. If you already have an account, the link will log you in.',
      },
    }),
    onError: () => window.scrollTo(0, 0),
  });
}
