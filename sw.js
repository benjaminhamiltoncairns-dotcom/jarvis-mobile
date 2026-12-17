// Offline start: the app's own files are cached so JARVIS opens without signal (maths, timers and reminders work
// offline). OpenAI requests are never cached or touched. VERSION changes on every release (see tests/version.test.mjs).
const VERSION = '0.5.0';
const CACHE = 'jarvis-' + VERSION;
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'js/app.js', 'js/store.js', 'js/vault.js', 'js/openai.js',
  'js/voice.js', 'js/commands.js', 'js/calc.js', 'js/reminders.js', 'js/catalog.js', 'js/ics.js', 'js/laptop.js', 'js/music.js', 'js/core.js', 'js/images.js', 'js/search.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/icon-maskable-512.png'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('jarvis-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // OpenAI and everything else: straight to the network
  // Network first (so updates arrive), cache when offline.
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then((m) => m || caches.match('index.html'))));
});
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow('./')))); });
