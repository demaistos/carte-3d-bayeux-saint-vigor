/* Service worker — Carte 3D Bayeux.
 * - Coquille (HTML/CSS/JS/vendors) : cache d'abord, réseau en secours.
 * - Données (data/*.geojson) : réseau d'abord (temps réel), repli cache hors-ligne.
 * - Tuiles/ CDN externes : réseau direct (jamais cachés ici).
 * NB : le fetch des données est fait par URL (sans en-têtes conditionnels) pour
 * éviter les réponses 304 inexploitables via respondWith ; l'ETag côté page
 * reste actif quand le SW ne contrôle pas la page. */
const CACHE = 'bayeux-v2';
const COQUILLE = [
  './',
  'index.html',
  'css/style.css',
  'js/maplibre-loader.js',
  'js/app.js',
  'js/lib/commun.js',
  'js/style-clair.js',
  'vendor/maplibre/maplibre-gl.mjs',
  'vendor/maplibre/maplibre-gl-worker.mjs',
  'vendor/maplibre/maplibre-gl.css',
  'data/travaux.geojson',
  'data/evenements.geojson',
  'data/monuments.geojson',
  'manifest.webmanifest',
  'icon.svg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(COQUILLE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // tuiles, glyphes, API externes : réseau direct
  if (e.request.method !== 'GET') return;

  if (url.pathname.includes('/data/')) {
    // Réseau d'abord ; le cache ne sert qu'en cas d'échec (hors-ligne)
    e.respondWith(
      fetch(url.href)
        .then((r) => {
          if (r.ok) {
            const copie = r.clone();
            caches.open(CACHE).then((c) => c.put(url.href, copie));
          }
          return r;
        })
        .catch(() => caches.match(url.href))
    );
    return;
  }

  // Statique : cache d'abord
  e.respondWith(
    caches.match(e.request).then((r) => r || fetch(e.request))
  );
});
