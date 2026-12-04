// Usta service worker: uygulama kabuğu çevrimdışı açılır; /api istekleri asla önbelleğe alınmaz.
const V = 'usta-v1';
const SHELL = ['/', '/index.html', '/k.html', '/usta-client.js', '/logo.jpg', '/icon-192.png', '/icon-512.png', '/manifest.json', '/gizlilik.html'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/_blob/') || u.pathname.startsWith('/d/')) return;
  if (e.request.mode === 'navigate') { // önce ağ, yoksa önbellek
    const key = u.pathname.startsWith('/k/') ? '/k.html' : u.pathname === '/' ? '/index.html' : u.pathname;
    e.respondWith(fetch(e.request).then((r) => { if (r.ok && SHELL.includes(key)) { const cp = r.clone(); caches.open(V).then((c) => c.put(key, cp)); } return r; }).catch(() => caches.match(key).then((r) => r || caches.match('/index.html'))));
    return;
  }
  e.respondWith(caches.match(u.pathname).then((r) => r || fetch(e.request)));
});
