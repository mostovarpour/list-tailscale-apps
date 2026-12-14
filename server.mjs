import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { catalog, discover, edit, InputError } from './catalog.mjs';
import { demo } from './demo.mjs';

const run = promisify(execFile);
const macCLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const cli = process.env.TAILSCALE_BIN || (existsSync(macCLI) ? macCLI : 'tailscale');
const settings = join(homedir(), '.config', 'taildeck', 'apps.json');
const assets = new Map();
for (const [file, type] of Object.entries({
  'index.html': 'text/html', 'style.css': 'text/css', 'app.js': 'text/javascript',
  'mini.svg': 'image/svg+xml', 'icon.svg': 'image/svg+xml'
})) {
  const data = readFileSync(new URL('./public/' + file, import.meta.url));
  assets.set(file === 'index.html' ? '/' : '/' + file, { data, type });
}

async function readServe() {
  const { stdout } = await run(cli, ['serve', 'status', '--json'], {
    timeout: 5000, env: { ...process.env, TAILSCALE_BE_CLI: '1' }
  });
  return JSON.parse(stdout);
}

function discovery(read, port) {
  let last, pending;
  async function refresh() {
    try {
      return { ...discover(await read(), port), updated: Date.now() };
    } catch (err) {
      console.error('Tailscale discovery failed:', err.message);
      const warning = err.code === 'ENOENT'
        ? 'Tailscale CLI not found. Set TAILSCALE_BIN to its full path and restart Taildeck.'
        : 'Can’t read Serve routes. Check “tailscale serve status --json” on this machine.';
      return { routes: new Map(), warning, updated: Date.now() };
    }
  }
  // Concurrent opens share one subprocess. Shortcuts also work with no browser open.
  return async (force = false) => {
    if (last && Date.now() - last.updated < (force ? 1000 : 15000)) return last;
    pending ??= refresh();
    last = await pending;
    pending = undefined;
    return last;
  };
}

function save(file, items) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify(items, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, file);
}

async function body(req) {
  let text = '';
  req.setEncoding('utf8');
  for await (const part of req) {
    text += part;
    if (text.length > 8192) throw new InputError('Request too large.');
  }
  try { return JSON.parse(text); }
  catch { throw new InputError('Invalid JSON.'); }
}

export function launcher({ port, file = settings, read = readServe, owner, preview = false }) {
  const sample = preview && demo(port);
  const status = discovery(preview ? () => sample.config : read, port);
  let saved = preview ? sample.saved : existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

  return createServer(async (req, res) => {
    const send = (code, text, type = 'text/plain') => {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' });
      res.end(text);
    };
    const json = (code, data) => send(code, JSON.stringify(data), 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      const headers = req.headers;
      const forwarded = headers['x-forwarded-for'] || headers['x-forwarded-proto'];
      const local = !forwarded && ['127.0.0.1', 'localhost'].some(
        host => headers.host === host + (req.socket.localPort === 80 ? '' : ':' + req.socket.localPort)
      );
      if (!forwarded && !local) return send(403, 'Unexpected host');
      const canEdit = local || Boolean(forwarded && owner && headers['tailscale-user-login'] === owner);
      const path = req.url.split('?')[0];
      const get = req.method === 'GET' || req.method === 'HEAD';
      // Serve terminates TLS on the Mac. Keep short MagicDNS links as
      // redirects only, including when discovery is temporarily unavailable.
      if (!local && headers['x-forwarded-proto'] !== 'https') {
        if (!get) return send(403, 'Use HTTPS.');
        const { base } = await status();
        if (!base) return send(503, 'No HTTPS launcher configured.');
        if (!req.url.startsWith('/')) return send(400, 'Invalid path.');
        res.writeHead(307, { Location: base + req.url });
        return res.end();
      }
      if (get && assets.has(path)) {
        const { data, type } = assets.get(path);
        return send(200, data, type);
      }

      if (path === '/_apps') {
        if (!get && req.method !== 'POST') return send(405, 'Method not allowed');
        if (!get) {
          const origin = (headers['x-forwarded-proto'] || 'http') + '://' + headers.host;
          if (!canEdit || headers.origin !== origin || headers['content-type'] !== 'application/json')
            return json(403, { error: 'Open Taildeck on the host or use the configured owner account.' });
          const input = await body(req);
          const { routes } = await status();
          const next = edit(saved, routes, input);
          if (!preview) save(file, next);
          saved = next;
        }
        const { routes, host, base, updated, warning } = await status(req.url === '/_apps?refresh');
        return json(200, {
          apps: catalog(routes, saved), host: host || hostname().split('.')[0],
          base, canEdit, updated, warning, preview
        });
      }

      const alias = /^\/([a-z0-9-]+)\/?$/i.exec(path)?.[1].toLowerCase();
      if (get && alias) {
        const { routes, warning } = await status();
        const app = catalog(routes, saved).find(item => item.alias === alias);
        if (app) {
          res.writeHead(302, { Location: app.url });
          return res.end();
        }
        if (warning) return send(503, warning);
      }
      send(404, 'Shortcut not found. Return to Taildeck at /');
    } catch (err) {
      if (err instanceof InputError) return json(400, { error: err.message });
      console.error(err);
      json(500, { error: 'Could not complete that request. Check the Taildeck log.' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const preview = process.argv.includes('--demo');
  launcher({ port, preview, owner: process.env.TAILDECK_OWNER }).listen(port, '127.0.0.1', () => {
    console.log(`Taildeck${preview ? ' (demo)' : ''} listening at http://127.0.0.1:${port}`);
  });
}
