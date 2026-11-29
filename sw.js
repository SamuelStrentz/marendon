// Cache hors ligne de l'application (la base de l'utilisateur vit dans IndexedDB, pas ici).
const VERSION = 'marendon-lot5';
const FICHIERS = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/anim.js', 'js/db.js', 'js/nutrition.js', 'js/profil.js', 'js/reco.js', 'js/scan.js', 'js/stats.js', 'js/util.js',
  'lib/sql-wasm.js', 'lib/sql-wasm.wasm', 'data/base.db',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];

self.addEventListener('install', e => {
  // cache: 'reload' : on ignore le cache HTTP du navigateur (GitHub Pages garde les fichiers 10 min),
  // sinon une nouvelle version pourrait enregistrer d'anciens fichiers.
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(cles => Promise.all(cles.filter(c => c !== VERSION).map(c => caches.delete(c))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Open Food Facts : réseau direct
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
