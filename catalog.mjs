// Serve's Web keys describe the public side of each route. The Proxy, Text
// and Path values are private to the host and never sent to the browser.
function isLauncher(proxy, port) {
  if (!proxy) return false;
  try {
    const url = new URL(proxy);
    return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && Number(url.port || (url.protocol === 'https:' ? 443 : 80)) === port;
  } catch {
    return false; // For example, a Unix socket.
  }
}

export function discover(config, port) {
  const routes = new Map();
  let host, base;
  function visit(section, service) {
    for (const [address, web] of Object.entries(section?.Web ?? {})) {
      const match = /^([a-z0-9.-]+):(\d+)$/i.exec(address);
      if (!match) continue;
      const [, hostname, number] = match;
      const tcp = section.TCP?.[number];
      const protocol = tcp?.HTTP ? 'http' : 'https';
      const machine = hostname.split('.')[0];
      if (!service) host ??= machine;
      for (const [path, handler] of Object.entries(web.Handlers ?? {})) {
        if (!path.startsWith('/')) continue;
        const url = new URL(`${protocol}://${address}`);
        url.pathname = path;
        if (isLauncher(handler?.Proxy, port)) {
          if (path === '/') {
            host = machine;
            // Only the complete HTTPS origin is valid for copied links and redirects.
            if (protocol === 'https') base ??= url.origin;
          }
          continue;
        }
        const parts = path.split('/').filter(Boolean);
        const label = parts.length ? parts.join(' ') : service ? machine : '';
        const name = label.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) || `App on ${number}`;
        const alias = slug(label) || `app-${number}`;
        routes.set(url.href, { url: url.href, name, alias });
      }
    }
    for (const svc of Object.values(section?.Services ?? {})) visit(svc, true);
    for (const fg of Object.values(section?.Foreground ?? {})) visit(fg, false);
  }
  visit(config, false);
  return { routes, host, base };
}

function slug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48).replace(/^-|-$/g, '');
}

export function catalog(routes, saved) {
  // Reserve custom aliases even while their corresponding routes are down.
  const taken = new Set(saved.map(item => item.alias));
  const apps = saved.filter(item => item.manual || routes.has(item.url));
  const customized = new Set(apps.map(item => item.url));
  for (const url of [...routes.keys()].sort()) {
    if (customized.has(url)) continue;
    const route = routes.get(url);
    let alias = route.alias;
    for (let i = 2; taken.has(alias); i++) alias = `${route.alias}-${i}`;
    taken.add(alias);
    apps.push({ ...route, alias, manual: false });
  }
  return apps.sort((a, b) => a.name.localeCompare(b.name));
}

export class InputError extends Error {}

export function edit(saved, routes, input) {
  const { original, name, alias, url, remove } = input ?? {};
  const previous = saved.find(item => item.url === original);
  if (remove) {
    if (!previous?.manual) throw new InputError('Only manually added apps can be removed.');
    return saved.filter(item => item !== previous);
  }
  if (original && !previous && !routes.has(original)) throw new InputError('Route no longer available.');
  const manual = original ? previous?.manual ?? false : true;
  if (!manual && url !== original) throw new InputError('Serve manages this destination.');
  if (typeof name !== 'string' || !name.trim() || name.length > 80)
    throw new InputError('Enter an app name up to 80 characters.');
  if (typeof alias !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(alias))
    throw new InputError('Use 1–63 lowercase letters, numbers or hyphens. Start with a letter or number.');
  let destination;
  try {
    destination = new URL(url);
    if (!['http:', 'https:'].includes(destination.protocol)
      || destination.username || destination.password || destination.href.length > 2048) throw new Error();
  } catch {
    throw new InputError('Enter an HTTP or HTTPS URL without credentials.');
  }
  const others = [...saved, ...catalog(routes, saved)].filter(item => item.url !== original);
  if (others.some(item => item.url === destination.href)) throw new InputError('This app URL is already listed.');
  if (others.some(item => item.alias === alias)) throw new InputError('That shortcut is already taken.');
  return [...saved.filter(item => item !== previous), { name: name.trim(), url: destination.href, alias, manual }];
}
