// Offline start: the app's own files are cached so JARVIS opens without signal (maths, timers and reminders work
// offline). OpenAI requests are never cached or touched. VERSION changes on every release (see tests/version.test.mjs).
const VERSION = '0.10.0';
const CACHE = 'jarvis-' + VERSION;
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'js/app.js', 'js/store.js', 'js/vault.js', 'js/openai.js',
  'js/voice.js', 'js/commands.js', 'js/calc.js', 'js/calendartools.js', 'js/reminders.js', 'js/catalog.js', 'js/ics.js', 'js/alerts.js', 'js/laptop.js', 'js/music.js', 'js/core.js', 'js/images.js', 'js/search.js', 'js/graph.js', 'js/outlook.js', 'js/kinday.js', 'js/work.js', 'js/notes.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/icon-maskable-512.png'];

// cache: 'reload' and 'no-cache' skip the browser's own HTTP cache. Without them an update could pair a fresh index.html
// with an old app.css and app.js (v0.5.0 on Ben's iPhone: a tiny circle top-left instead of the core).
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('jarvis-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // OpenAI and everything else: straight to the network
  // Network first (so updates arrive), cache when offline.
  e.respondWith(fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then((m) => m || caches.match('index.html'))));
});
// Room watch alerts from the laptop JARVIS (js/alerts.js). iOS takes the permission away if a push shows nothing, so
// something is always shown, whatever arrives.
self.addEventListener('push', (e) => {
  let m = {}; try { m = e.data.json() || {}; } catch { /* unreadable: the plain text below */ }
  const text = (v, d) => (typeof v === 'string' && v ? v.slice(0, 200) : d);
  e.waitUntil(self.registration.showNotification(text(m.title, 'JARVIS'), { body: text(m.body, 'An alert from your laptop.'), tag: text(m.tag, 'laptop'), icon: 'icons/icon-192.png' }));
});
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow('./')))); });
