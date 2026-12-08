// Cache hors ligne de l'application (la base de l'utilisateur vit dans IndexedDB, pas ici).
const VERSION = 'macroc-0.10';
const SDK = 'macroc-firebase-10.12.2';   // SDK Firebase gardé à part : il ne change pas avec l'appli
const FICHIERS = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/anim.js', 'js/db.js', 'js/nutrition.js', 'js/profil.js', 'js/rappels.js', 'js/reco.js', 'js/reflex.js', 'js/scan.js', 'js/stats.js', 'js/store.js', 'js/sync.js', 'js/util.js',
  'lib/sql-wasm.js', 'lib/sql-wasm.wasm', 'data/base.db',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];

self.addEventListener('install', e => {
  // cache: 'reload' : on ignore le cache HTTP du navigateur (GitHub Pages garde les fichiers 10 min),
  // sinon une nouvelle version pourrait enregistrer d'anciens fichiers.
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' })))
      // ta config Firebase : pas livrée avec l'appli, donc facultative
      .then(() => c.add(new Request('js/firebase-config.js', { cache: 'reload' })).catch(() => {})))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(cles => Promise.all(cles.filter(c => c !== VERSION && c !== SDK).map(c => caches.delete(c))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // SDK Firebase : gardé en cache pour que l'appli démarre aussi sans réseau
  if (url.origin === 'https://www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    e.respondWith(caches.open(SDK).then(c => c.match(e.request).then(r => r || fetch(e.request).then(rep => {
      if (rep.ok) c.put(e.request, rep.clone());
      return rep;
    }))));
    return;
  }
  if (url.origin !== location.origin) return; // Open Food Facts, Google : réseau direct
  if (url.pathname.endsWith('/js/firebase-config.js')) {
    // ajoutée après coup : on la garde dès qu'on l'a vue
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).then(rep => {
      if (rep.ok) { const copie = rep.clone(); caches.open(VERSION).then(c => c.put(e.request, copie)); }
      return rep;
    })));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});

// Rappels de saisie (relais Cloudflare « macroc-rappels ») : le message dépend de l'heure
self.addEventListener('push', e => {
  const matin = new Date().getHours() < 14;
  e.waitUntil(self.registration.showNotification('Macroc', {
    body: matin ? "Eh sac à bouffe, pense à me remplir aujourd'hui !" : 'Alors, bien mangé, flageolet ?! Raconte-moi tout !',
    icon: 'icons/icon-192.png',
    tag: 'macroc-rappel',
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(fenetres => {
    const f = fenetres.find(w => w.url.startsWith(self.registration.scope));
    return f ? f.focus() : self.clients.openWindow(self.registration.scope);
  }));
});
