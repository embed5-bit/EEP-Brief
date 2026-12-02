const CACHE = 'eep-brief-v1';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'ofp.js', 'core.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'pdf.min.mjs', 'pdf.worker.min.mjs'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
