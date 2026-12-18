import { authClient } from './auth-client.js';
import { ApiError } from './api-error.js';
import { request, upload } from './http.js';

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

const authMessages = {
  INVALID_EMAIL_OR_PASSWORD: 'Invalid email and/or password.',
  EMAIL_NOT_VERIFIED: 'Please verify your email before logging in.',
  BANNED_USER: 'Your account has been deactivated.',
  INVALID_TOKEN: 'This link is invalid or has expired. Please request a new one.',
  TOKEN_EXPIRED: 'This link is invalid or has expired. Please request a new one.',
};

async function authResult (request) {
  try {
    const result = await request;
    if (result?.error) throw result.error;
    return result;
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    const { code, status } = error ?? {};
    const message = authMessages[code] || (status === 429 ? 'Too many attempts. Please try again in a few minutes.' : error?.message);
    throw new ApiError(message, { code, status, cause: error });
  }
}

const Api = {
  calculateLastPage,
  assets: {
    create (data, signal) {
      return request('/api/assets', { method: 'POST', data, signal });
    },
    upload,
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
    index (page = 1, signal) {
      return request('/api/invites', { params: { page }, signal });
    },
    create (data, signal) {
      return request('/api/invites', { method: 'POST', data, signal });
    },
    get (id, signal) {
      return request(`/api/invites/${encodeURIComponent(id)}`, { signal });
    },
    resend (id, signal) {
      return request(`/api/invites/${encodeURIComponent(id)}/resend`, { method: 'PATCH', signal });
    },
    revoke (id, signal) {
      return request(`/api/invites/${encodeURIComponent(id)}`, { method: 'DELETE', signal });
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
    remove (id, version, signal) {
      return request(`/api/maintenance-records/${encodeURIComponent(id)}`, { method: 'DELETE', data: { version }, signal, allowMissing: true });
    },
    update (id, data, signal) {
      return request(`/api/maintenance-records/${encodeURIComponent(id)}`, { method: 'PATCH', data, signal });
    },
    create (data, signal) {
      return request('/api/maintenance-records', { method: 'POST', data, signal });
    },
    capabilities (signal) {
      return request('/api/maintenance-records/capabilities', { signal });
    },
    index (params, signal) {
      return request('/api/maintenance-records', { params, signal });
    },
    get (id, signal) {
      return request(`/api/maintenance-records/${encodeURIComponent(id)}`, { signal });
    },
  },
  people: {
    create (data, signal) {
      return request('/api/people', { method: 'POST', data, signal });
    },
    index (page = 1, search, signal) {
      return request('/api/people', { params: { page, search }, signal });
    },
    get (id, signal) {
      return request(`/api/people/${encodeURIComponent(id)}`, { signal });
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
      return request('/api/plots/carers', { params, signal });
    },
    capabilities (signal) {
      return request('/api/plots/capabilities', { signal });
    },
    get (id, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}`, { signal });
    },
    getForEdit (id, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}/edit`, { signal });
    },
    editAccess (id, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}/edit-access`, { signal });
    },
    getSubmission (id, signal) {
      return request(`/api/plots/submissions/${encodeURIComponent(id)}`, { signal }).catch((error) => {
        if (error.status === 404) {
          throw new ApiError('No saved garden was found for this draft. Re-enter the staff note or continue without it.', { status: 404 });
        }
        throw error;
      });
    },
    update (id, data, expectedValues, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}`, { method: 'PATCH', data: expectedValues ? { ...data, expectedValues } : data, signal });
    },
    create (data, signal) {
      return request('/api/plots', { method: 'POST', data, signal });
    },
    index ({ north, south, east, west, offset, search, sort, pageSize = 100 }, signal) {
      return request('/api/plots', {
        params: { north, south, east, west, offset, pageSize, search, sort },
        signal,
      });
    },
  },
  adminPlants: {
    create (data, signal) {
      return request('/api/admin/plants', { method: 'POST', data, signal });
    },
    update (id, data, signal) {
      return request(`/api/admin/plants/${encodeURIComponent(id)}`, { method: 'PATCH', data, signal });
    },
    index (params, signal) {
      return request('/api/admin/plants', { params, signal });
    },
    get (id, signal) {
      return request(`/api/admin/plants/${encodeURIComponent(id)}`, { signal });
    },
  },
  plants: {
    index (params, signal) {
      return request('/api/plants', { params, signal });
    },
  },
  users: {
    index (page = 1, signal) {
      return request('/api/users', { params: { page }, signal });
    },
    get (id, signal) {
      return request(`/api/users/${encodeURIComponent(id)}`, { signal });
    },
    update (id, { firstName, lastName, image }, signal) {
      const data = { firstName, lastName, image: image === '' ? null : image };
      return request(`/api/users/${encodeURIComponent(id)}`, { method: 'PATCH', data, signal });
    },
    setRole (id, role) {
      return authResult(authClient.admin.setRole({ userId: id, role }));
    },
  },
};

export default Api;
