import { ApiError } from './api-error.js';
import { authPath } from './LoginDestination.js';

async function send (url, options) {
  try {
    options.signal?.throwIfAborted();
    const response = await fetch(url, options);
    options.signal?.throwIfAborted();
    return response;
  } catch (cause) {
    if (options.signal?.aborted || cause?.name === 'AbortError') throw cause;
    throw new ApiError('Unable to connect. Please try again.', { code: 'NETWORK_ERROR', cause });
  }
}

export async function request (path, { method = 'GET', params, data, signal, credentials = 'same-origin', allowMissing = false } = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value != null) query.set(key, value);
  }
  const headers = { Accept: 'application/json' };
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  const response = await send(query.size ? `${path}?${query}` : path, {
    method, headers, signal, credentials, body: JSON.stringify(data),
  });
  const { status, statusText } = response;
  if (status === 401 && !path.startsWith('/api/auth/') && typeof window !== 'undefined') {
    window.location = authPath('/login', window.location);
  }
  let body = null;
  try {
    const text = await response.text();
    if (text) body = JSON.parse(text);
  } catch (cause) {
    if (signal?.aborted || cause?.name === 'AbortError') throw cause;
    if (response.ok) throw new ApiError('Unable to read the server response.', { code: 'INVALID_RESPONSE', cause });
    // A proxy can return HTML for an HTTP failure. Keep the original status.
  }
  signal?.throwIfAborted();
  if (!response.ok && !(allowMissing && status === 404)) {
    const issues = status === 422 && Array.isArray(body?.errors)
      ? body.errors.filter(issue => typeof issue?.message === 'string')
      : [];
    const message = typeof body?.message === 'string' && body.message ? body.message : issues[0]?.message;
    throw new ApiError(message || statusText || 'Request failed', {
      status,
      issues,
      code: body?.code ?? (message ? undefined : 'HTTP_ERROR'),
      plotId: body?.plotId,
    });
  }
  return { data: body, status, headers: Object.fromEntries(response.headers) };
}

// A presigned storage URL uses its own headers and has no application session.
export async function upload (url, headers, file, signal) {
  const response = await send(url, { method: 'PUT', body: file, headers, signal, credentials: 'omit' });
  if (!response.ok) throw new ApiError('Photo upload failed.', { status: response.status, code: 'HTTP_ERROR' });
  return { data: null, status: response.status, headers: Object.fromEntries(response.headers) };
}
