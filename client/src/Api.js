import axios from 'axios';
import { authPath } from './LoginDestination.js';
import { authClient } from './auth-client.js';

const instance = axios.create({
  headers: {
    Accept: 'application/json',
  },
});

instance.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && !error.config?.url?.startsWith('/api/auth/') && typeof window !== 'undefined') {
      window.location = authPath('/login', window.location);
    }
    return Promise.reject(error);
  }
);

function parseLinkHeader (response) {
  const link = response.headers?.link;
  if (link) {
    const linkRe = /<([^>]+)>; rel="([^"]+)"/g;
    const urls = {};
    let m;
    while ((m = linkRe.exec(link)) !== null) {
      const url = m[1];
      urls[m[2]] = url;
    }
    return urls;
  }
  return null;
}

function calculateLastPage (response, page) {
  const linkHeader = parseLinkHeader(response);
  let newLastPage = page;
  if (linkHeader?.last) {
    const match = linkHeader.last.match(/page=(\d+)/);
    if (match) newLastPage = parseInt(match[1], 10);
  } else if (linkHeader?.next) {
    newLastPage = page + 1;
  }
  return newLastPage;
}

function capitalize (value) {
  return value ? value[0].toUpperCase() + value.slice(1).toLowerCase() : '';
}

function formError (errors) {
  const message = errors._form || Object.values(errors)[0] || 'Request failed';
  return Object.assign(new Error(message), errors);
}

function handleError (error) {
  const errors = {};
  if (error.response?.status === 422 && Array.isArray(error.response.data?.errors)) {
    for (const err of error.response.data.errors) {
      errors[err.path] ||= new Set();
      errors[err.path].add(err.message);
    }
    for (const key of Object.keys(errors)) {
      errors[key] = capitalize([...errors[key]].join(', '));
    }
  } else {
    errors._form = error.message;
  }
  throw formError(errors);
}

function handleAuthError (error) {
  const code = error.code;
  if (code === 'INVALID_EMAIL_OR_PASSWORD') throw formError({ _form: 'Invalid email and/or password.' });
  if (code === 'EMAIL_NOT_VERIFIED') throw formError({ _form: 'Please verify your email before logging in.', _code: code });
  if (code === 'BANNED_USER') throw formError({ _form: 'Your account has been deactivated.' });
  if (code === 'INVALID_TOKEN' || code === 'TOKEN_EXPIRED') throw formError({ _form: 'This link is invalid or has expired. Please request a new one.' });
  if (error.status === 429) throw formError({ _form: 'Too many attempts. Please try again in a few minutes.' });
  throw formError({ _form: error.message });
}

async function authResult (request) {
  const result = await request.catch(handleAuthError);
  if (result.error) handleAuthError(result.error);
  return result;
}

const Api = {
  calculateLastPage,
  assets: {
    create (data, signal) {
      return instance.post('/api/assets', data, { signal });
    },
    upload (url, headers, file, signal) {
      return instance.put(url, file, { headers, signal });
    },
  },
  auth: {
    login (email, password) {
      return authResult(authClient.signIn.email({ email, password }));
    },
    logout () {
      return authResult(authClient.signOut());
    },
    register ({ registrationMethod = 'password', password, ...data }) {
      if (registrationMethod === 'magic-link') {
        const { email, firstName, lastName, inviteId, callbackURL } = data;
        return authResult(authClient.signIn.magicLink({ email, callbackURL, metadata: { registration: { firstName, lastName, inviteId } } }));
      }
      return authResult(authClient.signUp.email({ ...data, name: `${data.firstName} ${data.lastName}`, password }));
    },
    sendVerificationEmail (email, callbackURL) {
      return authResult(authClient.sendVerificationEmail({ email, callbackURL }));
    },
    verifyEmail (token) {
      return authResult(authClient.verifyEmail({ query: { token } }));
    },
    sendMagicLink (email, callbackURL) {
      return authResult(authClient.signIn.magicLink({ email, callbackURL }));
    },
  },
  invites: {
    index (page = 1) {
      return instance.get('/api/invites', { params: { page } });
    },
    create (data) {
      return instance.post('/api/invites', data).catch((error) => {
        if (error.response?.data?.message && [404, 409, 503].includes(error.response.status)) {
          throw formError({ _form: error.response.data.message });
        }
        return handleError(error);
      });
    },
    get (id) {
      return instance.get(`/api/invites/${id}`);
    },
    accept (id, data) {
      return instance.post(`/api/invites/${id}/accept`, data);
    },
    resend (id) {
      return instance.patch(`/api/invites/${id}/resend`);
    },
    revoke (id) {
      return instance.delete(`/api/invites/${id}`);
    },
  },
  passwords: {
    reset (email, redirectTo) {
      return authResult(authClient.requestPasswordReset({ email, redirectTo }));
    },
    update (token, password) {
      return authResult(authClient.resetPassword({ token, newPassword: password }));
    },
  },
  maintenance: {
    remove (id, version) {
      return instance.delete(`/api/maintenance-records/${id}`, {
        data: { version },
        validateStatus: (status) => (status >= 200 && status < 300) || status === 404,
      });
    },
    update (id, data) {
      return instance.patch(`/api/maintenance-records/${id}`, data);
    },
    create (data) {
      return instance.post('/api/maintenance-records', data);
    },
    capabilities (signal) {
      return instance.get('/api/maintenance-records/capabilities', { signal });
    },
    index (params, signal) {
      return instance.get('/api/maintenance-records', { params, signal });
    },
    get (id, signal) {
      return instance.get(`/api/maintenance-records/${id}`, { signal });
    },
  },
  people: {
    create (data) {
      return instance.post('/api/people', data).catch(handleError);
    },
    index (page = 1, search) {
      return instance.get('/api/people', { params: { page, search } });
    },
    get (id) {
      return instance.get(`/api/people/${id}`);
    },
    update (id, data) {
      return instance.patch(`/api/people/${id}`, data).catch((error) => {
        if (error.response?.status === 409) {
          throw formError({
            _form: error.response.data?.message || 'Person information has changed. Review the latest information before saving again.',
          });
        }
        return handleError(error);
      });
    },
  },
  plots: {
    carers (params, signal) {
      return instance.get('/api/plots/carers', { params, signal });
    },
    capabilities (signal) {
      return instance.get('/api/plots/capabilities', { signal });
    },
    get (id, signal) {
      return instance.get(`/api/plots/${encodeURIComponent(id)}`, { signal });
    },
    getForEdit (id, signal) {
      return instance.get(`/api/plots/${encodeURIComponent(id)}/edit`, { signal });
    },
    editAccess (id, signal) {
      return instance.get(`/api/plots/${encodeURIComponent(id)}/edit-access`, { signal });
    },
    getSubmission (id) {
      return instance.get(`/api/plots/submissions/${encodeURIComponent(id)}`).catch((error) => {
        if (error.response?.status === 404) {
          throw formError({ _form: 'No saved garden was found for this draft. Re-enter the staff note or continue without it.' });
        }
        return handleError(error);
      });
    },
    update (id, data, expectedValues) {
      return instance.patch(`/api/plots/${encodeURIComponent(id)}`, expectedValues ? { ...data, expectedValues } : data);
    },
    create (data) {
      return instance.post('/api/plots', data).catch((error) => {
        if (error.response?.status === 409) {
          throw formError({ _form: error.response.data.message, plotId: error.response.data.plotId });
        }
        return handleError(error);
      });
    },
    index ({ north, south, east, west, offset, search, sort, pageSize = 100 }, signal) {
      return instance.get('/api/plots', {
        params: { north, south, east, west, offset, pageSize, search, sort },
        signal,
      });
    },
  },
  adminPlants: {
    create (data) {
      return instance.post('/api/admin/plants', data);
    },
    update (id, data) {
      return instance.patch(`/api/admin/plants/${encodeURIComponent(id)}`, data);
    },
    index (params, signal) {
      return instance.get('/api/admin/plants', { params, signal });
    },
    get (id, signal) {
      return instance.get(`/api/admin/plants/${encodeURIComponent(id)}`, { signal });
    },
  },
  plants: {
    index (params, signal) {
      return instance.get('/api/plants', { params, signal });
    },
  },
  users: {
    index (page = 1) {
      return instance.get('/api/users', { params: { page } });
    },
    me (signal) {
      return instance.get('/api/users/me', { signal });
    },
    get (id) {
      return instance.get(`/api/users/${id}`);
    },
    update (id, { firstName, lastName, picture }) {
      const data = { firstName, lastName, ...(picture === undefined ? {} : { picture: picture || null }) };
      return instance.patch(`/api/users/${id}`, data).catch(handleError);
    },
    setRole (id, role) {
      return authResult(authClient.admin.setRole({ userId: id, role }));
    },
  },
};

export default Api;
