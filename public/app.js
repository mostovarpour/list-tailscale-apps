const $ = id => document.getElementById(id);
const search = $('search');
const editor = $('editor');
let state, editing, customAlias, favoritesOnly = false, toastTimer, loading = false;

function preference(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
function remember(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { toast('Browser storage unavailable. Changes last until the page closes.'); }
}
const favorites = new Set(preference('favorites', []));
let list = preference('list', false);
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').hidden = true, 2800);
}

// Keep artwork local. Fetching third-party favicons would disclose app names.
const artwork = [
  [/grafana|stat|metric|analytics|monitor/i, 'orange', '<rect x="3" y="15" width="6" height="12" rx="2" opacity=".62"/><rect x="12" y="9" width="6" height="18" rx="2"/><rect x="21" y="3" width="6" height="24" rx="2" opacity=".8"/>'],
  [/home|house/i, 'blue', '<path d="M2 13 13 3q2-2 4 0l11 10v2l-3 1v9q0 2-2 2h-6v-9h-4v9H7q-2 0-2-2v-9l-3-1Z"/>'],
  [/immich|photo|gallery|image/i, 'pink', '<rect x="2" y="3" width="26" height="24" rx="6" opacity=".32"/><path d="M2 21 9 13l6 6 5-5 8 8q-1 5-6 5H8q-6 0-6-6"/><circle cx="19" cy="10" r="3"/>'],
  [/jellyfin|plex|video|film|movie|media|\btv\b/i, 'purple', '<path d="M5 5q0-4 4-2l17 10q3 2 0 4L9 27q-4 2-4-2Z"/><path d="m10 10 9 5-9 5Z" fill="white"/>'],
  [/paperless|doc|files?|drive|storage/i, 'teal', '<path d="M2 7q0-3 3-3h7l3 4h10q3 0 3 3v12H2Z" opacity=".55"/><path d="M2 12h26v11q0 3-3 3H5q-3 0-3-3Z"/>'],
  [/vault|pass|auth|secure|lock/i, 'indigo', '<path d="M15 2 27 6v8q0 9-12 15Q3 23 3 14V6Z"/><circle cx="15" cy="13" r="3" fill="white"/><path d="M15 14v5" stroke="white" stroke-width="3"/>'],
  [/code|git|dev|term/i, 'teal', '<path d="m4 7 8 8-8 8m11 0h11" stroke="currentColor" stroke-width="4" fill="none"/>'],
  [/music|audio|sound/i, 'pink', '<path d="M10 6 26 3v18h-3V10l-10 2v11h-3Z"/><circle cx="8" cy="23" r="5"/><circle cx="21" cy="21" r="5"/>']
];
function drawArt(node, app) {
  const art = artwork.find(([pattern]) => pattern.test(app.name + ' ' + app.alias));
  if (!art && /^app-\d+$/.test(app.alias)) {
    node.classList.add('teal');
    node.innerHTML = '<svg viewBox="0 0 30 30"><rect x="2" y="4" width="26" height="22" rx="5" opacity=".3"/><path d="M2 12V9q0-5 5-5h16q5 0 5 5v3Z"/><circle cx="7" cy="8" r="1.5" fill="white"/><circle cx="12" cy="8" r="1.5" fill="white"/></svg>';
  } else if (art) {
    node.classList.add(art[1]);
    node.innerHTML = '<svg viewBox="0 0 30 30">' + art[2] + '</svg>';
  } else {
    const color = [...app.url].reduce((n, c) => n + c.charCodeAt(0), 0);
    node.classList.add(artwork[color % 6][1]);
    node.textContent = Array.from(app.name)[0].toUpperCase();
  }
  node.setAttribute('aria-hidden', 'true');
}

async function copyLink(link) {
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(link);
    else {
      // Short MagicDNS links use HTTP, where the Clipboard API isn't available.
      const field = document.createElement('textarea');
      field.value = link;
      document.body.append(field);
      field.select();
      try {
        if (!document.execCommand('copy')) throw new Error();
      } finally { field.remove(); }
    }
    toast('Shortcut copied · ' + link);
  } catch { prompt('Copy this shortcut', link); }
}

function button(node, label, action) {
  node.title = label;
  node.setAttribute('aria-label', label);
  node.onclick = action;
}

function card(app) {
  const node = $('card').content.firstElementChild.cloneNode(true);
  const find = selector => node.querySelector(selector);
  const url = new URL(app.url);
  find('.open').href = app.url;
  find('.open').title = app.url;
  find('strong').textContent = app.name;
  find('.address').textContent = app.manual ? url.host + url.pathname.replace(/\/$/, '')
    : url.protocol.slice(0, -1).toUpperCase() + '  ·  Port ' + (url.port || (url.protocol === 'https:' ? '443' : '80'))
      + (url.pathname === '/' ? '' : '  ·  ' + url.pathname);
  drawArt(find('.art'), app);
  const star = find('.star');
  star.setAttribute('aria-pressed', favorites.has(app.url));
  button(star, 'Favorite ' + app.name, () => {
    if (!favorites.delete(app.url)) favorites.add(app.url);
    remember('favorites', [...favorites]);
    star.setAttribute('aria-pressed', favorites.has(app.url));
    if (favoritesOnly) render();
  });
  const link = (state.base || location.origin) + '/' + app.alias;
  find('code').textContent = '/' + app.alias;
  button(find('.copy'), 'Copy ' + link, () => copyLink(link));
  find('.edit').hidden = !state.canEdit;
  button(find('.edit'), 'Edit ' + app.name, () => editApp(app));
  return node;
}

function render() {
  if (!state) return;
  $('all').setAttribute('aria-pressed', !favoritesOnly);
  $('favorites').setAttribute('aria-pressed', favoritesOnly);
  $('grid').setAttribute('aria-pressed', !list);
  $('list').setAttribute('aria-pressed', list);
  $('apps').classList.toggle('list', list);
  const term = search.value.trim().toLowerCase();
  const visible = state.apps.filter(app => (!favoritesOnly || favorites.has(app.url))
    && [app.name, '/' + app.alias, app.url].some(field => field.toLowerCase().includes(term)));
  $('apps').replaceChildren(...visible.map(card));
  $('empty').hidden = visible.length > 0;
  if (!visible.length) {
    const [title, hint] = term ? ['No matching apps', 'Try a different name, shortcut or URL.']
      : favoritesOnly ? ['No favorites yet', 'Select the star on an app to save it here on this device.']
      : ['No apps yet', 'Serve an app with Tailscale or add a link from the host.'];
    $('empty').querySelector('h2').textContent = title;
    $('empty').querySelector('p').textContent = hint;
  }
}

function editApp(app) {
  editing = app;
  customAlias = Boolean(app);
  $('title').textContent = app ? 'Edit app' : 'Add app';
  $('name').value = app?.name ?? '';
  $('url').value = app?.url ?? '';
  $('url').readOnly = Boolean(app && !app.manual);
  $('alias').value = app?.alias ?? '';
  $('base').textContent = (state.base || location.origin) + '/';
  $('remove').hidden = !app?.manual;
  $('error').textContent = '';
  editor.showModal();
}
$('alias').oninput = () => { customAlias = true; };
$('name').oninput = () => {
  if (!customAlias) $('alias').value = $('name').value.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 63).replace(/^-|-$/g, '');
};
$('add').onclick = () => editApp(null);
$('close').onclick = $('cancel').onclick = () => editor.close();
$('remove').onclick = () => {
  if (confirm('Remove ' + editing.name + ' from Taildeck?')) update({ original: editing.url, remove: true });
};
editor.querySelector('form').onsubmit = event => {
  event.preventDefault();
  update({ original: editing?.url, name: $('name').value, url: $('url').value, alias: $('alias').value });
};

function age() {
  if (!state || state.warning) return;
  const minutes = Math.floor((Date.now() - state.updated) / 60000);
  $('updated').textContent = minutes > 0 ? 'Updated ' + minutes + 'm ago' : 'Updated just now';
}
async function update(change, refresh = false) {
  if (loading) return;
  loading = true;
  $('refresh').disabled = $('save').disabled = $('remove').disabled = true;
  try {
    const response = await fetch(refresh ? '/_apps?refresh' : '/_apps', change ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change)
    } : {});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    if (change) {
      editor.close();
      search.value = '';
      favoritesOnly = false;
      toast(change.remove ? 'App removed' : 'App saved');
    } else if (refresh && !data.warning) toast('Apps refreshed');
    const changed = !state || ['apps', 'canEdit', 'base'].some(key => JSON.stringify(state[key]) !== JSON.stringify(data[key]));
    state = data;
    $('add').hidden = !state.canEdit;
    $('host').textContent = state.host;
    const size = state.apps.length;
    $('count').textContent = size + (size === 1 ? ' app' : ' apps');
    $('source').textContent = state.preview ? 'Demo · Tailscale Serve' : state.warning ? 'Serve unavailable' : 'Tailscale Serve';
    $('light').classList.toggle('off', !!state.warning);
    $('warning').hidden = !state.warning;
    $('warning').textContent = state.warning || '';
    $('updated').textContent = '';
    age();
    let hint = state.base ? 'Shortcuts start with ' + state.base + '/' : '';
    if (!state.canEdit) hint += (hint ? ' · ' : '') + 'Manage apps on the host.';
    else if (!state.base) hint = 'Shortcuts are local until you publish Taildeck with Tailscale Serve.';
    $('hint').textContent = state.preview ? 'Demo destinations are examples. Changes last until restart.' : hint;
    if (changed || change) render();
  } catch (err) {
    if (change) $('error').textContent = err.message;
    else {
      $('warning').textContent = 'Couldn’t reach Taildeck. Check the connection and refresh.';
      $('warning').hidden = false;
      $('light').classList.add('off');
      if (!state) $('host').textContent = 'Disconnected';
    }
  } finally {
    loading = false;
    $('refresh').disabled = $('save').disabled = $('remove').disabled = false;
  }
}

$('all').onclick = () => { favoritesOnly = false; render(); };
$('favorites').onclick = () => { favoritesOnly = true; render(); };
$('list').onclick = $('grid').onclick = event => {
  list = event.currentTarget.id === 'list';
  remember('list', list);
  render();
};
$('refresh').onclick = () => update(null, true);
search.oninput = render;
document.addEventListener('keydown', event => {
  if (editor.open || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === '/' && document.activeElement !== search) {
    event.preventDefault();
    search.focus();
  }
  if (event.key === 'Enter' && document.activeElement === search) document.querySelector('.open')?.click();
});
update();
setInterval(() => {
  age();
  if (!document.hidden && !editor.open) update();
}, 30000);
