export function mockPhoton (t, respond = async () => Response.json({ features: [] })) {
  const lookup = t.mock.fn(respond);
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, options) => String(url).startsWith('https://photon.komoot.io/reverse?')
    ? lookup(url, options)
    : fetch(url, options));
  return lookup;
}
