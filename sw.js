/* Service worker — Carte 3D Bayeux v4.
 * - HTML : réseau d'abord (toujours la bonne version), repli cache hors-ligne.
 * - Statique : cache immédiat + revalidation réseau en arrière-plan.
 * - Données sans ETag : réseau d'abord, repli cache hors-ligne.
 * - Données avec If-None-Match : réseau direct afin de préserver les 304 et
 *   éviter de retélécharger les GeoJSON à chaque polling de 5 s.
 */
const CACHE = 'bayeux-v4';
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
  'data/communes.geojson',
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

async function mettreEnCache(requete, reponse) {
  if (reponse.ok) {
    const cache = await caches.open(CACHE);
    await cache.put(requete, reponse.clone());
  }
  return reponse;
}

async function fetchAvecRevalidation(requete) {
  const reponse = await fetch(requete);
  if (reponse.status !== 304) return mettreEnCache(requete, reponse);
  const cache = await caches.match(requete, { ignoreSearch: true });
  if (cache) return cache;
  // Le cache HTTP du navigateur a une réponse, mais pas encore CacheStorage.
  const frais = await fetch(requete.url, { cache: 'reload' });
  return mettreEnCache(requete, frais);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // tuiles, glyphes, API externes : réseau direct
  if (e.request.method !== 'GET') return;

  const estDonnee = url.pathname.includes('/data/');
  if (estDonnee && e.request.headers.has('If-None-Match')) {
    // Ne pas passer par respondWith : le navigateur doit recevoir le vrai 304.
    // Hors-ligne, l'erreur est affichée par l'app et les dernières données restent visibles.
    return;
  }

  if (estDonnee) {
    e.respondWith((async () => {
      try {
        return await fetchAvecRevalidation(e.request);
      } catch (erreur) {
        const cache = await caches.match(e.request, { ignoreSearch: true });
        if (cache) return cache;
        throw erreur;
      }
    })());
    return;
  }

  if (e.request.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        return await fetchAvecRevalidation(e.request);
      } catch (erreur) {
        return (await caches.match(e.request, { ignoreSearch: true }))
          || (await caches.match('index.html'))
          || Promise.reject(erreur);
      }
    })());
    return;
  }

  // Stale-while-revalidate sur l'URL exacte (les ?v= changent donc bien de cache).
  const reseau = fetchAvecRevalidation(e.request);
  e.waitUntil(reseau.then(() => undefined).catch(() => undefined));
  e.respondWith((async () => {
    const cache = await caches.match(e.request);
    if (cache) return cache;
    try {
      return await reseau;
    } catch (erreur) {
      return (await caches.match(e.request, { ignoreSearch: true })) || Promise.reject(erreur);
    }
  })());
});
