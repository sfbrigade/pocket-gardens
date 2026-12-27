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

async function authResult (request) {
  try {
    const result = await request;
    if (result?.error) throw result.error;
    return result;
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    const { code, status } = error ?? {};
    const message = status === 429 ? 'Too many attempts. Please try again in a few minutes.' : error?.message;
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
    logout () {
      return authResult(authClient.signOut());
    },
    register ({ email, firstName, lastName, callbackURL }) {
      return authResult(authClient.signIn.magicLink({
        email,
        name: `${firstName.trim()}\n${lastName.trim()}`,
        callbackURL,
      }));
    },
    sendMagicLink (email, callbackURL) {
      return authResult(authClient.signIn.magicLink({ email, callbackURL }));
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
    update (id, data, signal) {
      return request(`/api/people/${encodeURIComponent(id)}`, { method: 'PATCH', data, signal });
    },
  },
  plots: {
    stage (id, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}/stage`, { signal });
    },
    history ({ plotId, ...params }, signal, credentials) {
      return request(`/api/plots/${encodeURIComponent(plotId)}/history`, { params, signal, credentials });
    },
    photos (id, signal, credentials) {
      return request(`/api/plots/${encodeURIComponent(id)}/photos`, { signal, credentials });
    },
    carers (params, signal) {
      return request('/api/plots/carers', { params, signal });
    },
    capabilities (signal) {
      return request('/api/plots/capabilities', { signal });
    },
    get (id, signal, credentials) {
      return request(`/api/plots/${encodeURIComponent(id)}`, { signal, credentials });
    },
    getPlant (plotId, plantId, signal, credentials) {
      return request(`/api/plots/${encodeURIComponent(plotId)}/plants/${encodeURIComponent(plantId)}`, { signal, credentials });
    },
    updatePlants (id, data, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}/plants`, { method: 'PATCH', data, signal });
    },
    getForEdit (id, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}/edit`, { signal });
    },
    editAccess (id, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}/edit-access`, { signal });
    },
    getCareOffer (id, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}/care-offer`, { signal });
    },
    createCareOffer (id, data, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}/care-offers`, { method: 'POST', data, signal });
    },
    withdrawCareOffer (id, offerId, signal) {
      return request(`/api/plots/${encodeURIComponent(id)}/care-offers/${encodeURIComponent(offerId)}/withdraw`, { method: 'POST', signal });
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
    nearby (data, signal, credentials) {
      return request('/api/plots/nearby', { method: 'POST', data, signal, credentials });
    },
    index ({ north, south, east, west, offset, search, sort, pageSize = 100 }, signal, credentials) {
      return request('/api/plots', {
        params: { north, south, east, west, offset, pageSize, search, sort },
        signal,
        credentials,
      });
    },
  },
  adminCareOffers: {
    index (params, signal) {
      return request('/api/admin/care-offers', { params, signal });
    },
    get (id, signal) {
      return request(`/api/admin/care-offers/${encodeURIComponent(id)}`, { signal });
    },
    review (id, decision, signal) {
      return request(`/api/admin/care-offers/${encodeURIComponent(id)}`, { method: 'PATCH', data: { decision }, signal });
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
  visitorReports: {
    create (data, signal, credentials) {
      return request('/api/visitor-reports', { method: 'POST', data, signal, credentials });
    },
  },
  adminVisitorReports: {
    index (params, signal) {
      return request('/api/admin/visitor-reports', { params, signal });
    },
    updateStatus (id, status, signal) {
      return request(`/api/admin/visitor-reports/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        data: { status },
        signal,
      });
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
