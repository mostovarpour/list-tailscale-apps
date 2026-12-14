import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { launcher } from '../server.mjs';

function tempFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'taildeck-'));
  t.after(() => rmSync(dir, { recursive: true }));
  return join(dir, 'apps.json');
}

async function start(t, options) {
  const server = launcher({ port: 8787, read: () => null, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  return {
    get: (path, headers) => fetch(origin + path, { headers, redirect: 'manual' }),
    post: (value, headers) => fetch(origin + '/_apps', {
      method: 'POST', headers: {
        'Content-Type': 'application/json',
        origin: headers?.['x-forwarded-proto'] === 'https' ? origin.replace('http:', 'https:') : origin,
        ...headers
      },
      body: JSON.stringify(value)
    })
  };
}

test('served app edits persist across launches and redirect only to known routes', async t => {
  const file = tempFile(t);
  let calls = 0;
  const read = () => {
    calls++;
    return { Web: { 'mini.example.ts.net:8443': { Handlers: { '/': { Proxy: 'http://localhost:8000' } } } } };
  };
  const first = await start(t, { file, read });
  const url = 'https://mini.example.ts.net:8443/';
  const apps = await (await first.get('/_apps')).json();
  assert.equal(apps.apps[0].url, url);
  assert.equal(apps.canEdit, true);
  assert.equal((await first.post({ original: url, url, name: 'Media', alias: 'tv' })).status, 200);
  assert.equal((await first.get('/app-8443')).status, 404);
  assert.equal(calls, 1);
  const second = await start(t, { file, read });
  const link = await second.get('/TV/?url=https://wrong.example/');
  assert.equal(link.status, 302);
  assert.equal(link.headers.get('location'), url);
  assert.equal(link.headers.get('cache-control'), 'no-store');
  assert.equal((await second.get('/nope')).status, 404);
  const empty = await start(t, { file });
  assert.equal((await empty.get('/tv')).status, 404);
});

test('remote edits require the configured Serve identity and a matching origin', async t => {
  const { get, post } = await start(t, { file: tempFile(t), owner: 'alice@example.com' });
  const app = { name: 'Docs', alias: 'docs', url: 'https://docs/' };
  const forwarded = { 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.64.0.2' };
  assert.equal((await (await get('/_apps', forwarded)).json()).canEdit, false);
  assert.equal((await post(app, forwarded)).status, 403);
  assert.equal((await post(app, { ...forwarded, 'tailscale-user-login': 'bob@example.com' })).status, 403);
  assert.equal((await post(app, { origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await post(app, { ...forwarded, 'tailscale-user-login': 'alice@example.com' })).status, 200);
  assert.equal((await post(app)).status, 400);
  assert.equal((await get('/docs')).headers.get('location'), app.url);
});

test('manual apps remain available when the CLI is missing', async t => {
  const read = () => { throw Object.assign(new Error('No CLI'), { code: 'ENOENT' }); };
  const { post, get } = await start(t, { file: tempFile(t), read });
  const response = await post({ name: 'Docs', alias: 'docs', url: 'http://mini:8080/docs' });
  assert.match((await response.json()).warning, /TAILSCALE_BIN/);
  assert.equal((await get('/docs')).headers.get('location'), 'http://mini:8080/docs');
  assert.equal((await get('/unknown')).status, 503);
});

test('short HTTP links only redirect to the configured HTTPS launcher', async t => {
  const web = { Handlers: { '/': { Proxy: 'http://127.0.0.1:8787' } } };
  const read = () => ({
    TCP: { 80: { HTTP: true }, 9443: { HTTPS: true } },
    Web: { 'mini.example.ts.net:9443': web, 'mini.example.ts.net:80': web }
  });
  const { get, post } = await start(t, { file: tempFile(t), read, owner: 'alice@example.com' });
  const http = { 'x-forwarded-proto': 'http', 'tailscale-user-login': 'alice@example.com' };
  const base = 'https://mini.example.ts.net:9443';
  for (const path of ['/', '/photos', '/_apps?refresh', '/app.js']) {
    const response = await get(path, http);
    assert.equal(response.status, 307);
    assert.equal(response.headers.get('location'), base + path);
    assert.equal(await response.text(), '');
  }
  assert.equal((await post({}, http)).status, 403);
  const data = await (await get('/_apps', { 'x-forwarded-proto': 'https' })).json();
  assert.equal(data.base, base);
  assert.deepEqual(data.apps, []);
  assert.equal(data.canEdit, false);
  assert.equal((await get('/')).status, 200);
});

test('remote HTTP cannot serve the dashboard without a known HTTPS origin', async t => {
  const { get } = await start(t, { file: tempFile(t) });
  assert.equal((await get('/', { 'x-forwarded-proto': 'http' })).status, 503);
  assert.equal((await get('/_apps', { 'x-forwarded-for': '100.64.0.2' })).status, 503);
});
