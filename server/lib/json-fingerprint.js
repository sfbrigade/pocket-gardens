import { hash } from 'node:crypto';

export function jsonFingerprint (body) {
  const serialized = JSON.stringify(body, (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  });
  return hash('sha256', serialized, 'hex');
}
