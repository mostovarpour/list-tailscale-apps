// Illustrative destinations only. Demo edits stay in memory.
export function demo(port) {
  const host = 'studio-mac-mini.example.ts.net';
  const apps = [
    ['Immich', 'photos', 2283], ['Jellyfin', 'tv', 8096],
    ['Grafana', 'stats', 3000], ['Home Assistant', 'home', 8123],
    ['Paperless', 'docs', 8000], ['Vaultwarden', 'vault', 8443]
  ];
  const web = { [host + ':9443']: { Handlers: { '/': { Proxy: 'http://127.0.0.1:' + port } } } };
  for (const [, , number] of apps) web[host + ':' + number] = { Handlers: { '/': { Proxy: 'http://localhost:9999' } } };
  return {
    config: { TCP: { 9443: { HTTPS: true } }, Web: web },
    saved: apps.map(([name, alias, number]) => ({ name, alias, url: 'https://' + host + ':' + number + '/', manual: false }))
  };
}
