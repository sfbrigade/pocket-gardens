export function authDocsEnabled () {
  return ['development', 'test'].includes(process.env.NODE_ENV);
}
