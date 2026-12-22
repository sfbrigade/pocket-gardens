export class ApiError extends Error {
  constructor (message, { status, code, issues = [], plotId, cause } = {}) {
    super(message || 'Request failed', { cause });
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.issues = issues;
    this.plotId = plotId;
  }
}

const genericCodes = new Set(['NETWORK_ERROR', 'INVALID_RESPONSE', 'HTTP_ERROR']);

export function errorMessage (error, fallback, separator = ' ') {
  return error?.issues?.map(({ message }) => message).join(separator) ||
    (error?.name === 'ApiError' && !genericCodes.has(error.code) && error.message) || fallback;
}

// Only field messages belong in Mantine. Keep status, codes and recovery IDs separate.
export function formErrors (error, fieldName = path => path, separator = ', ') {
  const fields = new Map();
  for (const { path, message } of error?.issues ?? []) {
    const key = path && path !== 'body' ? fieldName(path) : '_form';
    if (!fields.has(key)) fields.set(key, new Set());
    fields.get(key).add(message);
  }
  if (!fields.size) return { _form: error?.message || 'Request failed' };
  return Object.fromEntries([...fields].map(([key, messages]) => [key, [...messages].join(separator)]));
}
