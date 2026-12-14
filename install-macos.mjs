import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

if (process.platform !== 'darwin') {
  console.error('Run this installer on the Mac mini. For a local preview use node server.mjs --demo.');
  process.exit(1);
}

const label = 'local.taildeck.launcher';
const domain = 'gui/' + process.getuid();
const library = join(homedir(), 'Library');
const app = join(library, 'Application Support', 'Taildeck');
const log = join(library, 'Logs', 'Taildeck.log');
const plist = join(library, 'LaunchAgents', label + '.plist');
const source = fileURLToPath(new URL('.', import.meta.url));

function stop() {
  if (spawnSync('launchctl', ['print', domain + '/' + label]).status === 0)
    execFileSync('launchctl', ['bootout', domain + '/' + label]);
}

if (process.argv.includes('--uninstall')) {
  stop();
  rmSync(plist, { force: true });
  console.log('Removed the login agent. App files, preferences and Serve routes are unchanged.');
  process.exit(0);
}

const port = process.env.PORT || '8787';
if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error('Invalid PORT');
const bundled = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const cli = process.env.TAILSCALE_BIN || (existsSync(bundled) ? bundled
  : spawnSync('/usr/bin/which', ['tailscale'], { encoding: 'utf8' }).stdout.trim());
if (!cli.startsWith('/') || !existsSync(cli))
  throw new Error('Install Tailscale or set TAILSCALE_BIN to its absolute path.');

// Homebrew replaces the versioned Cellar directory on upgrades. Prefer
// the formula's stable path when it points to the Node we are running.
const brewNode = process.execPath.replace(/\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/, '/opt/$1/bin/node');
const node = existsSync(brewNode) && realpathSync(brewNode) === process.execPath ? brewNode : process.execPath;
const agent = {
  Label: label,
  ProgramArguments: [node, join(app, 'server.mjs')],
  EnvironmentVariables: { PORT: port, TAILSCALE_BIN: cli, TAILDECK_OWNER: process.env.TAILDECK_OWNER || '' },
  RunAtLoad: true, KeepAlive: true,
  StandardOutPath: log, StandardErrorPath: log
};

for (const dir of [app, join(library, 'LaunchAgents'), join(library, 'Logs')])
  mkdirSync(dir, { recursive: true });
stop();
for (const item of ['server.mjs', 'demo.mjs', 'catalog.mjs', 'public'])
  cpSync(join(source, item), join(app, item), { recursive: true });
execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', plist, '--', '-'], { input: JSON.stringify(agent) });
execFileSync('launchctl', ['bootstrap', domain, plist]);

const url = 'http://127.0.0.1:' + port;
for (let attempt = 0; attempt < 20; attempt++) {
  await wait(250);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
    if ((await response.text()).includes('<title>Taildeck</title>')) {
      console.log('Taildeck is running at ' + url + ' and will start at login.');
      console.log('Check your existing routes first:\n  "' + cli + '" serve status');
      console.log('If HTTPS port 9443 is free, publish on your tailnet with:\n  "' + cli + '" serve --bg --https=9443 ' + url);
      process.exit(0);
    }
  } catch { /* launchd may still be starting Node. */ }
}
throw new Error('Taildeck did not start. Check for a port conflict and see ' + log);
