/* Carte 3D Bayeux & Saint-Vigor-le-Grand — travaux et événements en temps réel.
 * Données : data/travaux.geojson + data/evenements.geojson (polling avec ETag).
 * Logique pure (filtres, exports, échappement HTML…) : js/lib/commun.js, testée
 * par node --test tests/. Ce fichier ne fait que le câblage carte + DOM. */

import {
  COULEURS_CIRC, COUL_EVENEMENT, PRIO_CIRC,
  echap, normaliser, aujourdhuiISO, fmtDate, actifLe, correspond, filtrer, badgeClass,
  circParVoie, listeVoies, filtreVoiesExpression, couleurVoiesExpression,
  popupHTML, itemListeHTML, exporterCSV, construireICS,
  etatVersHash, hashVersEtat, nouveauxIds,
} from './lib/commun.js';

const CENTRE = [-0.6960, 49.2790]; // entre Bayeux et Saint-Vigor-le-Grand (au nord), décalé pour le panneau
const ZOOM = 14.6;
const POLL_MS = 5000;
const RECHERCHE_DEBOUNCE_MS = 140;

const DEFAUTS_COUCHES = { travaux: true, evenements: true, '3d': true, satellite: false, sombre: false, notif: false };
const COUCHES_SECONDAIRES_MOUVEMENT = [
  'poi-icons', 'highway-name-minor', 'highway-name-path',
  'highway-shield-non-us', 'highway-shield-us-interstate', 'road_shield_us',
  'waterway_line_label', 'water_name_point_label', 'water_name_line_label', 'label_other',
];

const state = {
  travaux: [],      // données brutes
  evenements: [],   // données brutes
  query: '',        // recherche texte (rue, place, événement…)
  date: aujourdhuiISO(), // date sélectionnée (null = tout)
  suivreDate: true, // true = la date suit le jour courant automatiquement
  focus: null,      // id de l'élément surligné au clic
  onglet: 'travaux', // seul l'onglet visible est reconstruit
  enMouvement: false, // allège les couches coûteuses pendant les gestes
  calMois: new Date(aujourdhuiISO() + 'T12:00:00'), // mois affiché dans le calendrier
  dernierHash: '',
  etags: {},        // ETag par URL (requêtes conditionnelles)
  paintOriginaux: {}, // opacités d'origine des aplats (mode satellite)
  paintOriginauxPret: false, // évite d'écraser le LOD avant sa capture au load
  couches: { ...DEFAUTS_COUCHES },
  idsConnus: new Set(),
  premiereCharge: true,
};

// Rayon en pixels d'un disque de `rayon` mètres (mètres/pixel ≈ 102130 / 2^zoom à 49.3°N)
const RAYON_PX = ['interpolate', ['linear'], ['zoom'],
  14, ['*', ['coalesce', ['get', 'rayon'], 40], 0.1604],
  15, ['*', ['coalesce', ['get', 'rayon'], 40], 0.3208],
  16, ['*', ['coalesce', ['get', 'rayon'], 40], 0.6417],
  17, ['*', ['coalesce', ['get', 'rayon'], 40], 1.2834],
  18, ['*', ['coalesce', ['get', 'rayon'], 40], 2.5668],
  19, ['*', ['coalesce', ['get', 'rayon'], 40], 5.1336]];

let map = null;
let minuteur = null;
let minuteurRecherche = null;

/* ============================ Initialisation ============================ */

function init() {
  restaurerEtatURL();

  const ratioNormal = Math.min(window.devicePixelRatio || 1, 1.5);
  map = new maplibregl.Map({
    container: 'map',
    center: CENTRE,
    zoom: ZOOM,
    pitch: 55,
    bearing: -20,
    maxZoom: 19,
    antialias: false, // le rendu des lignes reste net, sans le coût MSAA permanent
    pixelRatio: ratioNormal, // évite le ×4 sur écrans Retina
    fadeDuration: 0, // pas d'animation de fondu qui maintient des frames inutiles
    maxTileCacheSize: 256, // borne la mémoire sans gêner les allers-retours locaux
    maxTileCacheZoomLevels: 3,
    renderWorldCopies: false, // moins de tuiles à rendre = navigation plus fluide
    preserveDrawingBuffer: false, // le buffer est capturé dans l'événement render, à la demande
    style: window.STYLE_CLAIR,
    attributionControl: true,
  });

  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
  map.addControl(new maplibregl.ScaleControl(), 'bottom-left');

  // Exposition pour les tests E2E / debug (caméra, état)
  window.__carte = { map, state };

  map.on('load', auChargement);
  map.on('movestart', () => { state.enMouvement = true; appliquerCouches(); });
  map.on('moveend', () => { state.enMouvement = false; appliquerCouches(); });

  câblerInterface();
  appliquerCouches();
  enregistrerServiceWorker();
}

function moisDeDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return null;
  const [annee, mois, jour] = iso.split('-').map(Number);
  const date = new Date(annee, mois - 1, jour, 12);
  if (date.getFullYear() !== annee || date.getMonth() !== mois - 1 || date.getDate() !== jour) return null;
  return date;
}

function restaurerEtatURL() {
  clearTimeout(minuteurRecherche);
  minuteurRecherche = null;
  const e = hashVersEtat(location.hash);
  if (e.date === 'tout') { state.date = null; state.suivreDate = false; }
  else if (e.date) { state.date = e.date; state.suivreDate = false; }
  else { state.date = aujourdhuiISO(); state.suivreDate = true; }
  const moisSelectionne = moisDeDate(state.date);
  if (moisSelectionne) state.calMois = moisSelectionne;
  state.query = e.query ?? '';
  state.focus = e.focus ?? null;
  for (const k of Object.keys(DEFAUTS_COUCHES)) {
    state.couches[k] = e[k] !== undefined ? e[k] : DEFAUTS_COUCHES[k];
  }
  const champ = document.getElementById('recherche');
  if (champ) champ.value = state.query;
}

/** Répercute l'état courant dans le hash (URL partageable).
 *  Une date nulle (« Tout afficher ») n'est PAS sérialisée : au rechargement
 *  on retombe sur le défaut, c'est-à-dire la date du jour sélectionnée. */
let hashInterne = false;
function majHash() {
  const h = etatVersHash({
    date: state.suivreDate ? undefined : (state.date || undefined),
    query: state.query,
    focus: state.focus,
    ...state.couches,
  }, DEFAUTS_COUCHES);
  if (location.hash !== h) {
    hashInterne = true;
    try { history.replaceState(null, '', h || location.pathname); }
    catch { location.hash = h; }
    // replaceState ne déclenche pas hashchange ; le repli location.hash si,
    // d'où le garde-fou levé au tour de tâche suivant.
    setTimeout(() => { hashInterne = false; }, 0);
  }
}

/* ============================ Chargement de la carte ============================ */

async function auChargement() {
  // Capturer le LOD d'origine avant tout geste ou changement de couche.
  state.paintOriginaux = {};
  for (const id of ['landcover_wood', 'landuse_residential', 'park', 'water', 'building']) {
    if (map.getLayer(id)) state.paintOriginaux[id] = map.getPaintProperty(id, 'fill-opacity');
  }
  state.paintOriginauxPret = true;
  map.jumpTo({ pitch: 55, bearing: -20 });

  map.addSource('travaux', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addSource('evenements', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });

  // --- Travaux : la rue/voie concernée elle-même est repeinte
  // (couche sur les routes OSM, filtrée dynamiquement sur les noms de voies) ---
  map.addLayer({
    id: 'travaux-voies',
    type: 'line', source: 'osm', 'source-layer': 'transportation_name',
    filter: ['==', ['get', 'name'], '__aucune__'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': COULEURS_CIRC.fermee,
      'line-opacity': 0.95,
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 9, 19, 16],
    },
  }, 'highway-name-path'); // au-dessus des routes, sous les étiquettes de rues

  map.addLayer({
    id: 'travaux-disques',
    type: 'circle', source: 'travaux',
    filter: ['!=', ['geometry-type'], 'LineString'],
    paint: {
      'circle-radius': RAYON_PX,
      'circle-color': ['match', ['get', 'circulation'],
        'fermee', COULEURS_CIRC.fermee, 'sens_unique', COULEURS_CIRC.sens_unique,
        'partielle', COULEURS_CIRC.partielle, 'info', COULEURS_CIRC.info, COULEURS_CIRC.fermee],
      'circle-opacity': 0.22,
      'circle-stroke-color': ['match', ['get', 'circulation'],
        'fermee', COULEURS_CIRC.fermee, 'sens_unique', COULEURS_CIRC.sens_unique,
        'partielle', COULEURS_CIRC.partielle, 'info', COULEURS_CIRC.info, COULEURS_CIRC.fermee],
      'circle-stroke-width': 1.5,
      'circle-stroke-opacity': 0.6,
    },
  });
  map.addLayer({
    id: 'travaux-points',
    type: 'circle', source: 'travaux',
    filter: ['==', ['geometry-type'], 'Point'], // seules les adresses ont un point ; les rues sont surlignées via travaux-voies
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 5, 18, 11],
      'circle-color': ['match', ['get', 'circulation'],
        'fermee', COULEURS_CIRC.fermee, 'sens_unique', COULEURS_CIRC.sens_unique,
        'partielle', COULEURS_CIRC.partielle, 'info', COULEURS_CIRC.info, COULEURS_CIRC.fermee],
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 2.5,
    },
  });
  map.addLayer({
    id: 'travaux-labels',
    type: 'symbol', source: 'travaux',
    minzoom: 13.5,
    layout: { 'text-field': ['get', 'titre'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.8], 'text-anchor': 'top' },
    paint: {
      'text-color': ['match', ['get', 'circulation'],
        'fermee', '#b71c1c', 'sens_unique', '#e65100', 'partielle', '#b28704', 'info', '#616161', '#b71c1c'],
      'text-halo-color': '#fff', 'text-halo-width': 1.5,
    },
  });

  // Tronçons zonés (LineString des travaux) : surlignage fidèle au périmètre de l'arrêté
  map.addLayer({
    id: 'travaux-segments',
    type: 'line', source: 'travaux',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'etendue'], 'tronçon']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['match', ['get', 'circulation'],
        'fermee', COULEURS_CIRC.fermee, 'sens_unique', COULEURS_CIRC.sens_unique,
        'partielle', COULEURS_CIRC.partielle, 'info', COULEURS_CIRC.info, COULEURS_CIRC.fermee],
      'line-opacity': 0.95,
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 9, 19, 16],
    },
  });

  // --- Événements : disque violet + point + étiquette ---
  map.addLayer({
    id: 'evenements-disques',
    type: 'circle', source: 'evenements',
    paint: {
      'circle-radius': RAYON_PX,
      'circle-color': COUL_EVENEMENT,
      'circle-opacity': 0.20,
      'circle-stroke-color': COUL_EVENEMENT,
      'circle-stroke-width': 1.5,
      'circle-stroke-opacity': 0.55,
    },
  });
  map.addLayer({
    id: 'evenements-points',
    type: 'circle', source: 'evenements',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 6, 18, 12],
      'circle-color': COUL_EVENEMENT,
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 2.5,
    },
  });
  map.addLayer({
    id: 'evenements-labels',
    type: 'symbol', source: 'evenements',
    minzoom: 13.5,
    layout: { 'text-field': ['get', 'titre'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.8], 'text-anchor': 'top' },
    paint: { 'text-color': '#6a1b9a', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
  });

  // Clic sur une rue surlignée : popup du travaux le plus restrictif (cohérent avec la couleur)
  map.on('click', 'travaux-voies', (e) => {
    const nom = e.features[0].properties.name;
    const candidats = state.travaux.filter(t =>
      (t.properties.voies || []).includes(nom) && actifLe(t, state.date) && correspond(t, state.query));
    const f = candidats.sort((a, b) =>
      (PRIO_CIRC[b.properties.circulation] || 0) - (PRIO_CIRC[a.properties.circulation] || 0))[0];
    if (!f) return;
    new maplibregl.Popup().setLngLat(e.lngLat).setHTML(popupHTML(f, 'travaux')).addTo(map);
  });
  map.on('mouseenter', 'travaux-voies', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'travaux-voies', () => { map.getCanvas().style.cursor = ''; });

  // Clic sur un tronçon zoné : même popup
  map.on('click', 'travaux-segments', (e) => {
    new maplibregl.Popup().setLngLat(e.lngLat).setHTML(popupHTML(e.features[0], 'travaux')).addTo(map);
  });
  map.on('mouseenter', 'travaux-segments', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'travaux-segments', () => { map.getCanvas().style.cursor = ''; });

  // Popups au clic sur les points
  for (const [layer, kind] of [['travaux-points', 'travaux'], ['evenements-points', 'evenements']]) {
    map.on('click', layer, (e) => {
      new maplibregl.Popup().setLngLat(e.lngLat).setHTML(popupHTML(e.features[0], kind)).addTo(map);
    });
    map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
  }

  // Chemin critique : les données utiles s'affichent avant le décor 3D et les
  // limites communales, chargés ensuite en parallèle sans bloquer le polling.
  appliquerCouches();
  await rafraichirDonnees();
  demarrerPolling();
  void Promise.allSettled([chargerMonuments(), restreindreZone()]).then(() => appliquerCouches());
}

/** Monuments 3D détaillés (cathédrale) + masque de l'extrusion OSM générique dessous. */
async function chargerMonuments() {
  try {
    const mon = await fetch('data/monuments.geojson').then(r => r.json());
    map.addSource('monuments', { type: 'geojson', data: mon });
    map.addLayer({
      id: 'monuments-3d',
      type: 'fill-extrusion',
      source: 'monuments',
      minzoom: 13,
      paint: {
        'fill-extrusion-color': ['get', 'couleur'],
        'fill-extrusion-height': ['get', 'hauteur'],
        'fill-extrusion-base': ['get', 'base'],
        'fill-extrusion-opacity': 1,
      },
    }, 'highway-name-path');
    // Masque l'extrusion OSM générique sous les monuments (ex. cathédrale à 76,5 m)
    const ring = mon.masque.coordinates[0];
    const cx = ring.reduce((s, c) => s + c[0], 0) / ring.length;
    const cy = ring.reduce((s, c) => s + c[1], 0) / ring.length;
    const marge = 0.00012; // ~10 m : dilate le contour depuis le centroïde
    const dilate = ring.map(c => {
      const dx = c[0] - cx, dy = c[1] - cy;
      const d = Math.hypot(dx, dy) || 1;
      return [c[0] + dx / d * marge, c[1] + dy / d * marge];
    });
    map.setFilter('building-3d', ['all',
      ['!', ['has', 'hide_3d']],
      ['!', ['within', { type: 'Polygon', coordinates: [dilate] }]],
      ['!=', ['coalesce', ['get', 'name:fr'], ['get', 'name']], 'Cathédrale Notre-Dame-de-l\'Assomption'],
    ]);
  } catch (err) {
    console.error('Impossible de charger les monuments 3D', err);
  }
}

/* --- Découpe de la carte sur les limites des deux communes (aplat blanc hors zone) --- */
async function restreindreZone() {
  try {
    const locales = await fetch('data/communes.geojson').then(res => {
      if (!res.ok) throw new Error(`HTTP ${res.status} sur data/communes.geojson`);
      return res.json();
    });
    const geometries = locales.features.map(f => ({ nom: f.properties.nom, geometry: f.geometry }));
    const rings = [];
    for (const g of geometries) {
      const polys = g.geometry.type === 'Polygon' ? [g.geometry.coordinates] : g.geometry.coordinates;
      for (const poly of polys) rings.push(poly[0]);
    }
    const big = [[-5, 40], [15, 40], [15, 55], [-5, 55], [-5, 40]];
    const holes = rings.map(r => (signedArea(r) > 0 ? [...r].reverse() : r));
    map.addSource('decoupe', {
      type: 'geojson',
      data: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [big, ...holes] }, properties: {} },
    });
    map.addLayer({
      id: 'decoupe-hors-zone', type: 'fill', source: 'decoupe',
      paint: { 'fill-color': '#ffffff', 'fill-opacity': 1 },
    }, 'travaux-disques');

    map.addSource('contours-communes', {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: geometries.flatMap(g =>
          (g.geometry.type === 'Polygon' ? [g.geometry.coordinates] : g.geometry.coordinates)
            .map(poly => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: poly[0] }, properties: { nom: g.nom } }))
        ),
      },
    });
    map.addLayer({
      id: 'contours-communes-ligne', type: 'line', source: 'contours-communes',
      paint: { 'line-color': '#1a3d7c', 'line-width': 1.5, 'line-opacity': 0.6 },
    }, 'travaux-disques');
  } catch (err) {
    console.error('Impossible de charger les limites des communes', err);
  }
}

function signedArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a / 2;
}

/* ============================ Temps réel (ETag + visibilité) ============================ */

async function fetchGeoJSON(url) {
  const headers = {};
  if (state.etags[url]) headers['If-None-Match'] = state.etags[url];
  const r = await fetch(url, { headers, cache: 'no-cache' });
  if (r.status === 304) return null; // inchangé depuis le dernier poll
  if (!r.ok) throw new Error(`HTTP ${r.status} sur ${url}`);
  const etag = r.headers.get('ETag');
  if (etag) state.etags[url] = etag;
  return r.json();
}

async function rafraichirDonnees() {
  try {
    const [travaux, events] = await Promise.all([
      fetchGeoJSON('data/travaux.geojson'),
      fetchGeoJSON('data/evenements.geojson'),
    ]);
    if (!travaux && !events) return; // 304 des deux côtés : rien n'a changé
    if (travaux) state.travaux = travaux.features;
    if (events) state.evenements = events.features;
    if (state.suivreDate) {
      const jour = aujourdhuiISO();
      // Ne changer de mois qu'au vrai changement de jour : ne pas interrompre
      // l'utilisateur qui consulte un autre mois entre deux polls.
      if (state.date !== jour) {
        state.date = jour;
        state.calMois = moisDeDate(jour) || state.calMois;
      }
    }
    document.getElementById('maj').textContent = new Date().toLocaleTimeString('fr-FR');
    masquerErreur();
    notifierNouveautes();
    appliquerFiltres();
    majHash();
  } catch (err) {
    console.error('Erreur de rafraîchissement', err);
    afficherErreur('⚠️ Connexion impossible : les données affichées peuvent être anciennes. Nouvelle tentative automatique dans ' + (POLL_MS / 1000) + ' s.');
  }
}

function demarrerPolling() {
  arreterPolling();
  minuteur = setInterval(() => { if (!document.hidden) rafraichirDonnees(); }, POLL_MS);
}
function arreterPolling() {
  if (minuteur) clearInterval(minuteur);
  minuteur = null;
}

function afficherErreur(msg) {
  const b = document.getElementById('bandeau-erreur');
  if (b) { b.textContent = msg; b.classList.remove('hidden'); }
}
function masquerErreur() {
  const b = document.getElementById('bandeau-erreur');
  if (b) b.classList.add('hidden');
}

/* --- Notifications de nouveautés --- */
function notifierNouveautes() {
  const tous = [...state.travaux, ...state.evenements];
  const ids = tous.map(f => f.id ?? (f.properties || {}).id);
  if (state.premiereCharge) {
    ids.forEach(id => state.idsConnus.add(id));
    state.premiereCharge = false;
    return;
  }
  const nouveaux = tous.filter(f => !state.idsConnus.has(f.id ?? (f.properties || {}).id));
  ids.forEach(id => state.idsConnus.add(id));
  if (!nouveaux.length || !state.couches.notif) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const titres = nouveaux.slice(0, 3).map(f => (f.properties || {}).titre).filter(Boolean);
  new Notification('Nouveautés sur la carte de Bayeux', {
    body: titres.join(' · ') + (nouveaux.length > 3 ? ` (+${nouveaux.length - 3})` : ''),
    icon: 'icon.svg',
  });
}

/* ============================ Filtres & rendu ============================ */

function appliquerFiltres() {
  const options = { date: state.date, query: state.query };
  const ft = filtrer(state.travaux, options);
  const fe = filtrer(state.evenements, options);

  if (map.getLayer('travaux-voies')) {
    const circ = circParVoie(ft);
    map.setFilter('travaux-voies', filtreVoiesExpression(listeVoies(ft)));
    map.setPaintProperty('travaux-voies', 'line-color', couleurVoiesExpression(circ));
  }

  const hash = JSON.stringify([ft, fe, state.focus]);
  if (hash !== state.dernierHash) {
    state.dernierHash = hash;
    if (map.getSource('travaux')) {
      map.getSource('travaux').setData({ type: 'FeatureCollection', features: ft });
      map.getSource('evenements').setData({ type: 'FeatureCollection', features: fe });
    }
    remplirListes(ft, fe);
    if (state.onglet === 'calendrier') remplirCalendrier();
    majFiltreActif();
    appliquerFocus();
  }
}

function majFiltreActif() {
  const el = document.getElementById('filtre-actif');
  const parts = [];
  if (state.date) parts.push('📅 ' + fmtDate(state.date));
  if (state.query) parts.push('🔍 « ' + state.query + ' »');
  el.textContent = parts.length ? 'Filtre actif : ' + parts.join(' · ') + ' — cliquez « Tout afficher » pour tout voir' : '';
  el.classList.toggle('hidden', parts.length === 0);
  // Indicateur de date TOUJOURS visible dans l'en-tête : on voit d'un coup
  // d'œil quelle date est sélectionnée (aujourd'hui par défaut).
  const d = document.getElementById('date-affichage');
  if (d) {
    d.textContent = state.date
      ? (state.suivreDate
          ? `📅 Date affichée : aujourd'hui — ${fmtDate(state.date)}`
          : `📅 Date affichée : ${fmtDate(state.date)}`)
      : '📅 Date affichée : toutes les dates';
    d.classList.toggle('toutes', !state.date);
  }
}

/** Bouton « Aujourd'hui » : revient à la date du jour sélectionnée. */
function allerAujourdhui() {
  state.date = aujourdhuiISO();
  state.calMois = moisDeDate(state.date) || state.calMois;
  state.suivreDate = true;
  state.focus = null;
  state.dernierHash = '';
  appliquerFiltres();
  majHash();
}

/* --- Listes latérales --- */
function remplirListes(ft, fe) {
  document.getElementById('count-travaux').textContent = ft.length;
  document.getElementById('count-evenements').textContent = fe.length;
  const ulT = document.getElementById('liste-travaux');
  const ulE = document.getElementById('liste-evenements');
  const ulC = document.getElementById('cal-items');
  ulT.innerHTML = '';
  ulE.innerHTML = '';
  ulC.innerHTML = '';
  for (const f of ft) ulT.appendChild(itemListe(f, 'travaux'));
  for (const f of fe) ulE.appendChild(itemListe(f, 'evenement'));
  const duJour = [...ft, ...fe];
  for (const f of duJour) {
    ulC.appendChild(itemListe(f, f.properties.statut ? 'travaux' : 'evenement'));
  }
  if (!duJour.length) {
    ulC.innerHTML = '<li class="carte-item"><div class="detail">Rien à cette date / pour cette recherche.</div></li>';
  }
}

function itemListe(f, classe) {
  const li = document.createElement('li');
  li.className = `carte-item ${classe}`;
  li.innerHTML = itemListeHTML(f, classe);
  li.tabIndex = 0;
  li.setAttribute('role', 'button');
  li.setAttribute('aria-label', (f.properties || {}).titre || 'élément');
  const activer = () => {
    state.focus = state.focus === f.id ? null : f.id;
    appliquerFiltres();
    majHash();
    volerVers(f.geometry.coordinates);
  };
  li.addEventListener('click', activer);
  li.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activer(); }
  });
  // Bouton fiche détaillée (ⓘ) — ne déclenche pas le focus
  const btn = document.createElement('button');
  btn.className = 'btn-fiche';
  btn.textContent = 'ⓘ';
  btn.title = 'Fiche détaillée';
  btn.setAttribute('aria-label', 'Ouvrir la fiche détaillée de ' + ((f.properties || {}).titre || ''));
  btn.addEventListener('click', (e) => { e.stopPropagation(); ouvrirModale(f, classe); });
  li.appendChild(btn);
  return li;
}

function volerVers(coords) {
  // LineString (rue entière) -> on vise le milieu de la rue ; Point -> l'adresse exacte
  const center = Array.isArray(coords[0]) ? coords[Math.floor(coords.length / 2)] : coords;
  map.flyTo({ center, zoom: 17, pitch: 60, speed: 1.1 });
}

/* --- Focus : seul l'élément cliqué reste bien visible, les autres sont estompés --- */
function appliquerFocus() {
  const layers = ['travaux-segments', 'travaux-disques', 'travaux-points', 'travaux-labels',
    'evenements-disques', 'evenements-points', 'evenements-labels'];
  for (const id of layers) {
    if (!map.getLayer(id)) continue;
    const estTravaux = id.includes('travaux');
    const prop = id.includes('labels') ? 'text-opacity' : id.includes('voies') || id.includes('segments') ? 'line-opacity' : 'circle-opacity';
    const base = id.includes('disques') ? (estTravaux ? 0.22 : 0.20) : id.includes('labels') ? 1 : (id.includes('voies') || id.includes('segments')) ? 0.95 : 0.9;
    if (state.focus) {
      map.setPaintProperty(id, prop, ['match', ['get', 'id'], state.focus, base, base * 0.12]);
    } else {
      map.setPaintProperty(id, prop, base);
    }
  }
}

/* --- Calendrier --- */
function remplirCalendrier() {
  const m = state.calMois;
  const avisToutesDates = document.getElementById('cal-aucune-date');
  if (avisToutesDates) avisToutesDates.classList.toggle('hidden', Boolean(state.date));
  document.getElementById('cal-titre').textContent =
    m.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const grille = document.getElementById('cal-grille');
  grille.innerHTML = '';
  const annee = m.getFullYear(), mois = m.getMonth();
  const premier = new Date(annee, mois, 1);
  const offset = (premier.getDay() + 6) % 7; // lundi = 0
  for (let i = 0; i < offset; i++) {
    const c = document.createElement('span');
    c.className = 'cal-jour vide';
    grille.appendChild(c);
  }
  const joursDansMois = new Date(annee, mois + 1, 0).getDate();
  const aujourdhui = aujourdhuiISO();
  for (let j = 1; j <= joursDansMois; j++) {
    const iso = `${annee}-${String(mois + 1).padStart(2, '0')}-${String(j).padStart(2, '0')}`;
    const c = document.createElement('span');
    c.className = 'cal-jour';
    c.textContent = j;
    c.tabIndex = 0;
    c.setAttribute('role', 'button');
    c.setAttribute('aria-label', fmtDate(iso));
    if (iso === aujourdhui) c.classList.add('aujourdhui');
    if (state.date === iso) c.classList.add('selectionne');
    const options = { date: iso, query: state.query };
    const nbT = filtrer(state.travaux, options).length;
    const nbE = filtrer(state.evenements, options).length;
    if (nbT || nbE) {
      const pts = document.createElement('span');
      pts.className = 'points';
      if (nbT) { const i = document.createElement('i'); i.className = 't'; pts.appendChild(i); }
      if (nbE) { const i = document.createElement('i'); i.className = 'e'; pts.appendChild(i); }
      c.appendChild(pts);
    }
    const choisir = () => {
      state.date = state.date === iso ? null : iso;
      state.suivreDate = false;
      appliquerFiltres();
      majHash();
    };
    c.addEventListener('click', choisir);
    c.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choisir(); }
    });
    grille.appendChild(c);
  }
}

/* --- Fiche détaillée (modale) --- */
function ouvrirModale(f, classe) {
  const p = f.properties || {};
  const kind = classe === 'travaux' ? 'travaux' : 'evenements';
  const lignes = [popupHTML(f, kind)];
  if (Array.isArray(p.voies) && p.voies.length) {
    lignes.push(`<p>🛣️ Voies concernées : <strong>${p.voies.map(echap).join(', ')}</strong></p>`);
  }
  if (p.etendue) {
    const txt = { voie: 'rue entière', 'tronçon': 'tronçon zoné', adresse: 'adresse précise' }[p.etendue] || p.etendue;
    lignes.push(`<p>📐 Étendue : ${echap(txt)}</p>`);
  }
  const contenu = document.getElementById('modale-contenu');
  contenu.innerHTML = lignes.join('\n') +
    `<div class="modale-actions"><button id="modale-voir">📍 Voir sur la carte</button></div>`;
  document.getElementById('modale').classList.remove('hidden');
  document.getElementById('modale-fermer').focus();
  document.getElementById('modale-voir').addEventListener('click', () => {
    fermerModale();
    state.focus = f.id;
    appliquerFiltres();
    majHash();
    volerVers(f.geometry.coordinates);
  });
}
function fermerModale() {
  document.getElementById('modale').classList.add('hidden');
}

/* --- Couches d'affichage (toggles) --- */
function appliquerCouches() {
  if (!map) return;
  const v = (on) => (on ? 'visible' : 'none');
  for (const l of ['travaux-voies', 'travaux-segments', 'travaux-disques', 'travaux-points', 'travaux-labels']) {
    if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', v(state.couches.travaux));
  }
  for (const l of ['evenements-disques', 'evenements-points', 'evenements-labels']) {
    if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', v(state.couches.evenements));
  }
  for (const l of ['building-3d', 'monuments-3d']) {
    // Les quelques monuments restent visibles ; l'extrusion générique est
    // allégée pendant le geste et restaurée à la fin.
    const visible = state.couches['3d'] && (l === 'monuments-3d' || !state.enMouvement);
    if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', v(visible));
  }
  if (state.paintOriginauxPret && map.getLayer('building')) {
    // Ne jamais laisser les bâtiments disparaître : pendant un geste ou quand
    // la 3D est désactivée, leurs empreintes 2D restent pleinement visibles.
    const empreintesSeules = state.enMouvement || !state.couches['3d'];
    const opaciteLOD = state.paintOriginaux.building ?? 1;
    map.setPaintProperty('building', 'fill-opacity', empreintesSeules ? 1 : opaciteLOD);
  }
  for (const l of COUCHES_SECONDAIRES_MOUVEMENT) {
    if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', v(!state.enMouvement));
  }
  if (map.getLayer('satellite')) {
    map.setLayoutProperty('satellite', 'visibility', v(state.couches.satellite));
    // En mode satellite, on estompe les aplats de couleur pour laisser voir l'imagerie.
    // Les opacités d'origine du style sont restaurées au retour en mode vectoriel.
    const op = state.couches.satellite;
    for (const [l, sat] of [['landcover_wood', 0], ['landuse_residential', 0], ['park', 0.25], ['water', 0.55]]) {
      if (map.getLayer(l)) {
        const origine = state.paintOriginaux[l];
        map.setPaintProperty(l, 'fill-opacity', op ? sat : (origine !== undefined ? origine : 1));
      }
    }
  }
  // Mode sombre : filtre CSS sur le canvas vectoriel (pas sur l'imagerie satellite)
  document.body.classList.toggle('sombre', state.couches.sombre);
  document.body.classList.toggle('sombre-satellite', state.couches.sombre && state.couches.satellite);
  // Cases à cocher synchronisées (restauration depuis l'URL)
  for (const [id, k] of [['toggle-travaux', 'travaux'], ['toggle-evenements', 'evenements'],
    ['toggle-3d', '3d'], ['toggle-satellite', 'satellite'], ['toggle-sombre', 'sombre'], ['toggle-notif', 'notif']]) {
    const el = document.getElementById(id);
    if (el) el.checked = state.couches[k];
  }
}

/* --- Exports --- */
function featuresVisibles() {
  const options = { date: state.date, query: state.query };
  return [...filtrer(state.travaux, options), ...filtrer(state.evenements, options)];
}
function telecharger(nom, contenu, type) {
  const blob = new Blob([contenu], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nom;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function exporterGeoJSON() {
  telecharger('bayeux-export.geojson',
    JSON.stringify({ type: 'FeatureCollection', features: featuresVisibles() }, null, 1),
    'application/geo+json');
}
function exporterCSVf() {
  telecharger('bayeux-export.csv', exporterCSV(featuresVisibles()), 'text/csv;charset=utf-8');
}
function exporterICSf() {
  telecharger('bayeux-export.ics', construireICS(featuresVisibles()), 'text/calendar;charset=utf-8');
}
function exporterPNG() {
  // Avec preserveDrawingBuffer:false, la capture doit avoir lieu dans le même
  // tour que le dessin WebGL. On demande une frame puis on exporte dans render.
  map.once('render', () => {
    const url = map.getCanvas().toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bayeux-carte.png';
    a.click();
  });
  map.triggerRepaint();
}

/* ============================ Câblage de l'interface ============================ */

function câblerInterface() {
  document.getElementById('cal-prec').addEventListener('click', () => {
    state.calMois = new Date(state.calMois.getFullYear(), state.calMois.getMonth() - 1, 1);
    remplirCalendrier();
  });
  document.getElementById('cal-suiv').addEventListener('click', () => {
    state.calMois = new Date(state.calMois.getFullYear(), state.calMois.getMonth() + 1, 1);
    remplirCalendrier();
  });

  document.getElementById('recherche').addEventListener('input', (e) => {
    const valeur = e.target.value.trim();
    clearTimeout(minuteurRecherche);
    minuteurRecherche = setTimeout(() => {
      state.query = valeur;
      appliquerFiltres();
      majHash();
      minuteurRecherche = null;
    }, RECHERCHE_DEBOUNCE_MS);
  });

  document.getElementById('tout-afficher').addEventListener('click', () => {
    clearTimeout(minuteurRecherche);
    minuteurRecherche = null;
    state.query = '';
    state.date = null;
    state.suivreDate = false;
    state.focus = null;
    document.getElementById('recherche').value = '';
    state.dernierHash = '';
    appliquerFiltres();
    majHash();
  });

  const basculer = (id, cle, apres) => {
    document.getElementById(id).addEventListener('change', (e) => {
      state.couches[cle] = e.target.checked;
      appliquerCouches();
      if (apres) apres(e.target.checked);
      majHash();
    });
  };
  basculer('toggle-travaux', 'travaux');
  basculer('toggle-evenements', 'evenements');
  basculer('toggle-3d', '3d', (on) => map.easeTo({ pitch: on ? 55 : 0 }));
  basculer('toggle-satellite', 'satellite');
  basculer('toggle-sombre', 'sombre');
  basculer('toggle-notif', 'notif', async (on) => {
    if (on && 'Notification' in window && Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch { /* refusé */ }
    }
  });

  document.getElementById('refresh').addEventListener('click', rafraichirDonnees);
  document.getElementById('btn-aujourdhui').addEventListener('click', allerAujourdhui);

  // Exports
  document.getElementById('export-geojson').addEventListener('click', exporterGeoJSON);
  document.getElementById('export-csv').addEventListener('click', exporterCSVf);
  document.getElementById('export-ics').addEventListener('click', exporterICSf);
  document.getElementById('export-png').addEventListener('click', exporterPNG);

  // Modale
  document.getElementById('modale-fermer').addEventListener('click', fermerModale);
  document.getElementById('modale-fond').addEventListener('click', fermerModale);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') fermerModale();
  });

  // Panneau repliable (mobile)
  const toggle = document.getElementById('panel-toggle');
  if (toggle) {
    toggle.addEventListener('click', () => {
      const panel = document.getElementById('panel');
      panel.classList.toggle('replie');
      const replie = panel.classList.contains('replie');
      document.body.classList.toggle('panel-replie', replie);
      toggle.setAttribute('aria-expanded', String(!replie));
      toggle.setAttribute('aria-label', replie ? 'Afficher le panneau' : 'Masquer le panneau');
      if (replie) toggle.focus();
    });
  }

  // Polling : pause onglet caché, reprise à la visibilité
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) arreterPolling();
    else { rafraichirDonnees(); demarrerPolling(); }
  });

  // Coller / modifier le hash dans un onglet déjà ouvert : réapplique l'état
  window.addEventListener('hashchange', () => {
    if (hashInterne) return;
    restaurerEtatURL();
    state.dernierHash = '';
    appliquerCouches();
    appliquerFiltres();
  });

  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => {
      state.onglet = tab.dataset.tab;
      document.querySelectorAll('.tab').forEach(t => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');
      document.getElementById('liste-travaux').classList.toggle('hidden', state.onglet !== 'travaux');
      document.getElementById('liste-evenements').classList.toggle('hidden', state.onglet !== 'evenements');
      document.getElementById('liste-calendrier').classList.toggle('hidden', state.onglet !== 'calendrier');
      if (state.onglet === 'calendrier') remplirCalendrier();
    });
  }
}

/* --- PWA : service worker (hors-ligne + installable) --- */
function enregistrerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(location.hostname)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service worker non enregistré :', err));
  });
}

init();
