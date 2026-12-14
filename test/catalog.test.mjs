import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog, discover, edit, InputError } from '../catalog.mjs';

const config = {
  TCP: { 80: { HTTP: true }, 443: { HTTPS: true }, 22: { TCPForward: 'localhost:22' } },
  Web: {
    'mini.example.ts.net:80': { Handlers: { '/': { Proxy: 'http://127.0.0.1:8787' } } },
    'mini.example.ts.net:443': { Handlers: {
      '/': { Proxy: 'http://127.0.0.1:3000' },
      '/my-photos/': { Path: '/private/photos' },
      '/more/photos': { Text: 'private contents' }
    } }
  },
  Foreground: {
    session: { TCP: { 8080: { HTTP: true } }, Web: {
      'mini.example.ts.net:8080': { Handlers: { '/': { Proxy: 'http://localhost:9000' } } }
    } }
  },
  Services: { 'svc:files': { TCP: { 8443: { HTTPS: true } }, Web: {
    'files.example.ts.net:8443': { Handlers: { '/': { Proxy: 'http://localhost:4000' } } }
  } } }
};

test('discovers Serve URLs, including paths, foreground and services, without exposing handler data', () => {
  const { routes, host, base } = discover(config, 8787);
  assert.equal(host, 'mini');
  assert.equal(base, undefined);
  const apps = catalog(routes, []);
  assert.deepEqual(Object.fromEntries(apps.map(a => [a.alias, a.url])), {
    'app-443': 'https://mini.example.ts.net/',
    'my-photos': 'https://mini.example.ts.net/my-photos/',
    'more-photos': 'https://mini.example.ts.net/more/photos',
    'app-8080': 'http://mini.example.ts.net:8080/',
    files: 'https://files.example.ts.net:8443/'
  });
  assert.doesNotMatch(JSON.stringify(apps), /private|localhost|127\.0\.0\.1/);
  assert.equal(discover(null, 8787).routes.size, 0);
});

test('HTTPS launcher shortcuts retain full DNS name and port', () => {
  const { base, routes } = discover({ Web: {
    'mini.example.ts.net:4443': { Handlers: { '/': { Proxy: 'http://localhost:8787/' } } }
  } }, 8787);
  assert.equal(base, 'https://mini.example.ts.net:4443');
  assert.equal(routes.size, 0);
});

test('customizations follow their route and reserve its alias while it is absent', () => {
  const { routes } = discover(config, 8787);
  const url = 'https://mini.example.ts.net/';
  const saved = edit([], routes, { original: url, name: 'Gallery', alias: 'gallery', url });
  assert.deepEqual(catalog(new Map(), saved), []);
  assert.equal(catalog(routes, saved).find(a => a.alias === 'gallery').url, url);
  assert.throws(() => edit(saved, routes, { original: url, remove: true }), InputError);
  assert.throws(() => edit(saved, routes, { original: url, name: 'Hi', alias: 'hi', url: 'https://elsewhere/' }), InputError);
  const duplicates = discover({ Web: {
    'mini.example.ts.net:443': { Handlers: { '/gallery': {}, '/gallery/': {} } }
  } }, 8787).routes;
  assert.deepEqual(catalog(duplicates, saved).map(a => a.alias), ['gallery-2', 'gallery-3']);
});

test('manual links validate URLs, aliases and collisions', () => {
  const { routes } = discover(config, 8787);
  const app = { name: 'Docs', alias: 'docs', url: 'https://docs' };
  for (const alias of ['my-photos', 'a/b', 'a b', '_apps', '-start', '✨', '']) {
    assert.throws(() => edit([], routes, { ...app, alias }), InputError);
  }
  for (const url of ['file:///tmp/file', 'javascript:1', 'http://secret@example.com', 'https://mini.example.ts.net']) {
    assert.throws(() => edit([], routes, { ...app, url }), InputError);
  }
  const saved = edit([], routes, app);
  assert.equal(catalog(new Map(), saved)[0].url, 'https://docs/');
  assert.deepEqual(edit(saved, routes, { original: 'https://docs/', remove: true }), []);
});
