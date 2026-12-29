import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const path = '/manifest.webmanifest';
const manifest = JSON.parse(read('public' + path));

test('standalone launch leaves rotation to the OS', () => {
  assert.ok(read('index.html').includes('rel="manifest" href="' + path + '"'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.orientation, undefined);
});

test('a warm cache cannot pin the old orientation, offline fallback stays JSON', async () => {
  const location = new URL('https://example.org');
  const request = new Request(new URL(path, location));
  let cached = Response.json({ orientation: 'landscape' });
  let online = true;
  const listeners = {};
  const caches = {
    match: async req => req === request ? cached.clone() : new Response('<html>'),
    open: async () => ({ put: async (_, response) => { cached = response; } }),
  };
  vm.runInNewContext(read('public/sw.js'), {
    Request, caches,
    self: { location, addEventListener: (name, callback) => { listeners[name] = callback; } },
    fetch: async req => {
      assert.equal(req.cache, 'no-cache');
      if (!online) throw new Error('offline');
      return Response.json(manifest);
    },
  });
  for (online of [true, false]) {
    let result;
    const writes = [];
    listeners.fetch({ request, respondWith: p => { result = p; }, waitUntil: p => writes.push(p) });
    assert.deepEqual(await (await result).json(), manifest);
    await Promise.all(writes);
  }
});
