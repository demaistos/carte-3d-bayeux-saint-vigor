/* Carte 3D Bayeux & Saint-Vigor-le-Grand — travaux et événements en temps réel.
 * Données : data/travaux.geojson + data/evenements.geojson (polling toutes les 5 s).
 * Fonctions : surbrillance des rues/places concernées, calendrier filtrable par date,
 * recherche par rue, focus sur un élément au clic. */

const CENTRE = [-0.6960, 49.2790]; // entre Bayeux et Saint-Vigor-le-Grand (au nord), décalé pour le panneau
const ZOOM = 14.6;
const POLL_MS = 5000;
const CODES_INSEE = ['14047', '14663']; // Bayeux, Saint-Vigor-le-Grand
const AUJOURDHUI = new Date().toISOString().slice(0, 10);

const state = {
  travaux: [],      // données brutes
  evenements: [],   // données brutes
  query: '',        // recherche texte (rue, place, événement…)
  date: AUJOURDHUI, // date sélectionnée dans le calendrier (null = tout)
  focus: null,      // id de l'élément surligné au clic
  calMois: new Date(AUJOURDHUI + 'T12:00:00'), // mois affiché dans le calendrier
  dernierHash: '',
};

// Rayon en pixels d'un disque de `rayon` mètres (mètres/pixel ≈ 102130 / 2^zoom à 49.3°N)
// zoom n'est utilisé qu'en entrée du interpolate de premier niveau, avec le facteur 2^z par palier
const RAYON_PX = ['interpolate', ['linear'], ['zoom'],
  14, ['*', ['coalesce', ['get', 'rayon'], 40], 0.1604],
  15, ['*', ['coalesce', ['get', 'rayon'], 40], 0.3208],
  16, ['*', ['coalesce', ['get', 'rayon'], 40], 0.6417],
  17, ['*', ['coalesce', ['get', 'rayon'], 40], 1.2834],
  18, ['*', ['coalesce', ['get', 'rayon'], 40], 2.5668],
  19, ['*', ['coalesce', ['get', 'rayon'], 40], 5.1336]];

// Carte 100 % vectorielle : rendu net comme du SVG à tous les zooms (overzoom jusqu'à 19).
const map = new maplibregl.Map({
  container: 'map',
  center: CENTRE,
  zoom: ZOOM,
  pitch: 55,
  bearing: -20,
  maxZoom: 19,
  antialias: true,
  renderWorldCopies: false, // moins de tuiles à rendre = navigation plus fluide
  style: window.STYLE_CLAIR,
  attributionControl: true,
});

map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
map.addControl(new maplibregl.ScaleControl(), 'bottom-left');

map.on('load', async () => {
  map.jumpTo({ pitch: 55, bearing: -20 });

  map.addSource('travaux', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addSource('evenements', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });

  // --- Travaux : la rue/voie concernée elle-même est repeinte en rouge
  // (couche sur les routes OSM, filtrée dynamiquement sur les noms de voies) ---
  map.addLayer({
    id: 'travaux-voies',
    type: 'line', source: 'osm', 'source-layer': 'transportation_name',
    filter: ['==', ['get', 'name'], '__aucune__'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#e53935',
      'line-opacity': 0.95,
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 9, 19, 16],
    },
  }, 'limites');
  // Couleur selon l'accessibilité (comme le surlignage des rues) : fermée=rouge, sens unique=orange, partielle=jaune, info=gris
  const COUL_CIRC = ['match', ['get', 'circulation'],
    'fermee', '#d32f2f', 'sens_unique', '#ef6c00', 'partielle', '#f9a825', 'info', '#9e9e9e',
    '#d32f2f'];
  map.addLayer({
    id: 'travaux-disques',
    type: 'circle', source: 'travaux',
    filter: ['!=', ['geometry-type'], 'LineString'],
    paint: {
      'circle-radius': RAYON_PX,
      'circle-color': COUL_CIRC,
      'circle-opacity': 0.22,
      'circle-stroke-color': COUL_CIRC,
      'circle-stroke-width': 1.5,
      'circle-stroke-opacity': 0.6,
    },
  });
  map.addLayer({
    id: 'travaux-points',
    type: 'circle', source: 'travaux',
    filter: ['==', ['geometry-type'], 'Point'], // seules les adresses numérotées ont un point ; les rues sont surlignées via travaux-voies
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 5, 18, 11],
      'circle-color': COUL_CIRC,
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 2.5,
    },
  });
  map.addLayer({
    id: 'travaux-labels',
    type: 'symbol', source: 'travaux',
    minzoom: 13.5,
    layout: { 'text-field': ['get', 'titre'], 'text-size': 12, 'text-offset': [0, 1.8], 'text-anchor': 'top' },
    paint: {
      'text-color': ['match', ['get', 'circulation'],
        'fermee', '#b71c1c', 'sens_unique', '#e65100', 'partielle', '#b28704', 'info', '#616161', '#b71c1c'],
      'text-halo-color': '#fff', 'text-halo-width': 1.5,
    },
  });

  // Tronçons zonés (géométrie LineString des travaux) : surlignage fidèle au périmètre de l'arrêté
  map.addLayer({
    id: 'travaux-segments',
    type: 'line', source: 'travaux',
    filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['match', ['get', 'circulation'],
        'fermee', '#d32f2f', 'sens_unique', '#ef6c00', 'partielle', '#f9a825', 'info', '#9e9e9e', '#d32f2f'],
      'line-opacity': 0.95,
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 9, 19, 16],
    },
  });

  // --- Événements : disque violet sur toute la place concernée + point + étiquette ---
  map.addLayer({
    id: 'evenements-disques',
    type: 'circle', source: 'evenements',
    paint: {
      'circle-radius': RAYON_PX,
      'circle-color': '#8e24aa',
      'circle-opacity': 0.20,
      'circle-stroke-color': '#8e24aa',
      'circle-stroke-width': 1.5,
      'circle-stroke-opacity': 0.55,
    },
  });
  map.addLayer({
    id: 'evenements-points',
    type: 'circle', source: 'evenements',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 6, 18, 12],
      'circle-color': '#8e24aa',
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 2.5,
    },
  });
  map.addLayer({
    id: 'evenements-labels',
    type: 'symbol', source: 'evenements',
    minzoom: 13.5,
    layout: { 'text-field': ['get', 'titre'], 'text-size': 12, 'text-offset': [0, 1.8], 'text-anchor': 'top' },
    paint: { 'text-color': '#6a1b9a', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
  });

  // Clic sur une rue surlignée : ouvre la fiche du travaux correspondant
  map.on('click', 'travaux-voies', (e) => {
    const nom = e.features[0].properties.name;
    // Plusieurs travaux peuvent toucher la rue : on affiche celui à la restriction la plus forte
    // (la rue est colorée selon cette même priorité, donc popup et couleur restent cohérents)
    const prio = { fermee: 4, sens_unique: 3, partielle: 2, info: 1 };
    const candidats = state.travaux.filter(t => (t.properties.voies || []).includes(nom) && actifLe(t, state.date) && correspond(t));
    const f = candidats.sort((a, b) => (prio[b.properties.circulation] || 0) - (prio[a.properties.circulation] || 0))[0];
    if (!f) return;
    const p = f.properties;
    const badgeClass = p.statut === 'fermee' ? 'fermee' : p.statut === 'partielle' ? 'partielle' : 'info';
    new maplibregl.Popup()
      .setLngLat(e.lngLat)
      .setHTML(`<span class="badge ${badgeClass}">${p.statut}</span><h3>${p.titre}</h3>
        <p>${p.description || ''}</p><p><em>${p.lieu || ''}</em></p>
        ${p.circulation ? `<p>🚗 Circulation : <strong>${{ fermee: 'fermée (deux sens)', sens_unique: 'sens unique (un seul sens accessible)', partielle: 'maintenue mais aménagée', info: 'pas d\'impact sur la circulation' }[p.circulation] || p.circulation}</strong></p>` : ''}
        ${p.debut ? `<p>📅 du ${fmtDate(p.debut)}${p.fin ? ' au ' + fmtDate(p.fin) : ''}</p>` : ''}`)
      .addTo(map);
  });
  map.on('mouseenter', 'travaux-voies', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'travaux-voies', () => { map.getCanvas().style.cursor = ''; });

  // Clic sur un tronçon zoné (piétonisation, chantier linéaire…) : même popup que les rues
  map.on('click', 'travaux-segments', (e) => {
    const f = e.features[0];
    const p = f.properties;
    const badgeClass = p.statut === 'fermee' ? 'fermee' : p.statut === 'partielle' ? 'partielle' : 'info';
    new maplibregl.Popup()
      .setLngLat(e.lngLat)
      .setHTML(`<span class="badge ${badgeClass}">${p.statut}</span><h3>${p.titre}</h3>
        <p>${p.description || ''}</p><p><em>${p.lieu || ''}</em></p>
        ${p.circulation ? `<p>🚗 Circulation : <strong>${{ fermee: 'fermée (deux sens)', sens_unique: 'sens unique (un seul sens accessible)', partielle: 'maintenue mais aménagée', info: 'pas d\'impact sur la circulation' }[p.circulation] || p.circulation}</strong></p>` : ''}
        ${p.debut ? `<p>📅 du ${fmtDate(p.debut)}${p.fin ? ' au ' + fmtDate(p.fin) : ''}</p>` : ''}`)
      .addTo(map);
  });
  map.on('mouseenter', 'travaux-segments', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'travaux-segments', () => { map.getCanvas().style.cursor = ''; });

  // Popups au clic
  for (const [layer, kind] of [['travaux-points', 'travaux'], ['evenements-points', 'evenements']]) {
    map.on('click', layer, (e) => {
      const f = e.features[0];
      const p = f.properties;
      const badgeClass = kind === 'travaux'
        ? (p.statut === 'fermee' ? 'fermee' : p.statut === 'partielle' ? 'partielle' : 'info')
        : 'event';
      const badgeTxt = kind === 'travaux' ? p.statut : 'événement';
      new maplibregl.Popup()
        .setLngLat(e.lngLat)
        .setHTML(`<span class="badge ${badgeClass}">${badgeTxt}</span><h3>${p.titre}</h3>
          <p>${p.description || ''}</p>
          <p><em>${p.lieu || ''}</em></p>
          ${kind === 'travaux' && p.circulation ? `<p>🚗 Circulation : <strong>${{ fermee: 'fermée (deux sens)', sens_unique: 'sens unique (un seul sens accessible)', partielle: 'maintenue mais aménagée', info: 'pas d\'impact sur la circulation' }[p.circulation] || p.circulation}</strong></p>` : ''}
          ${p.horaires ? `<p>🕒 ${p.horaires}</p>` : ''}
          ${p.debut ? `<p>📅 du ${fmtDate(p.debut)}${p.fin ? ' au ' + fmtDate(p.fin) : ''}</p>` : ''}`)
        .addTo(map);
    });
    map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
  }

  // --- Monuments en 3D détaillée (cathédrale de Bayeux : nef, tours, croisée, flèche) ---
  try {
    const mon = await fetch('data/monuments.geojson').then(r => r.json());
    map.addSource('monuments', { type: 'geojson', data: mon });
    map.addLayer({
      id: 'monuments-3d',
      type: 'fill-extrusion',
      source: 'monuments',
      paint: {
        'fill-extrusion-color': ['get', 'couleur'],
        'fill-extrusion-height': ['get', 'hauteur'],
        'fill-extrusion-base': ['get', 'base'],
        'fill-extrusion-opacity': 1,
      },
    }, 'routes-casing');
    // Masque l'extrusion OSM générique sous les monuments (ex. cathédrale à 76,5 m = bloc informe)
    const ring = mon.masque.coordinates[0];
    const cx = ring.reduce((s, c) => s + c[0], 0) / ring.length;
    const cy = ring.reduce((s, c) => s + c[1], 0) / ring.length;
    const marge = 0.00012; // ~10 m : on dilate le contour depuis le centroïde pour englober l'emprise OSM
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

  restreindreZone();
  rafraichirDonnees();
  setInterval(rafraichirDonnees, POLL_MS);
});

// --- Découpe de la carte sur les limites des deux communes (aplat blanc hors zone) ---
async function restreindreZone() {
  try {
    const geometries = [];
    const rings = [];
    for (const code of CODES_INSEE) {
      const r = await fetch(`https://geo.api.gouv.fr/communes/${code}?fields=nom,contour`).then(res => res.json());
      geometries.push({ nom: r.nom, geometry: r.contour });
      const polys = r.contour.type === 'Polygon' ? [r.contour.coordinates] : r.contour.coordinates;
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

// --- Rafraîchissement temps réel (avec anti-re-rendu si rien n'a changé) ---
async function rafraichirDonnees() {
  const t = Date.now();
  try {
    const [travaux, events] = await Promise.all([
      fetch(`data/travaux.geojson?t=${t}`).then(r => r.json()),
      fetch(`data/evenements.geojson?t=${t}`).then(r => r.json()),
    ]);
    state.travaux = travaux.features;
    state.evenements = events.features;
    document.getElementById('maj').textContent = new Date().toLocaleTimeString('fr-FR');
    appliquerFiltres();
  } catch (err) {
    console.error('Erreur de rafraîchissement', err);
  }
}

// --- Filtres : date du calendrier + recherche texte ---
function actifLe(f, dateISO) {
  if (!dateISO) return true;
  const p = f.properties;
  return (!p.debut || p.debut <= dateISO) && (!p.fin || p.fin >= dateISO);
}
function correspond(f) {
  if (!state.query) return true;
  const q = state.query.toLowerCase();
  const p = f.properties;
  return `${p.titre} ${p.lieu} ${p.description || ''} ${p.statut || ''}`.toLowerCase().includes(q);
}
function filtrer(features) {
  return features.filter(f => actifLe(f, state.date) && correspond(f));
}

function appliquerFiltres() {
  const ft = filtrer(state.travaux);
  const fe = filtrer(state.evenements);
  // Repeint en rouge les voies OSM des travaux visibles (rue elle-même, pas un trait par-dessus)
  // Toujours exécuté (hors garde de hash) pour être sûr que le filtre est appliqué au chargement
  if (map.getLayer('travaux-voies')) {
    // Surlignage de la rue entière (OSM) uniquement pour les travaux ponctuels (Point) avec impact circulation ;
    // les travaux "info" ne gardent que leur point, et les travaux à tronçon zoné (LineString) sont tracés
    // fidèlement par la couche travaux-segments (pas de dépassement du zonage de l'arrêté).
    const voies = [...new Set(ft
      .filter(f => f.geometry.type !== 'LineString'
        && (f.properties.circulation || 'partielle') !== 'info'
        && (f.properties.etendue || 'voie') === 'voie')
      .flatMap(f => f.properties.voies || []))]; // match exige des libellés uniques
    const filtre = voies.length
      ? ['any',
          ['match', ['get', 'name'], voies, true, false],
          ['match', ['get', 'name:fr'], voies, true, false]]
      : ['==', ['get', 'name'], '__aucune__'];
    map.setFilter('travaux-voies', filtre);
    // Couleur / style de la rue selon l'accessibilité réelle (circulation du travaux)
    // fermée = rouge plein · sens unique = orange tireté · partielle = jaune · info = gris
    const circParVoie = {};
    for (const f of ft) {
      if (f.geometry.type === 'LineString') continue; // tronçon déjà tracé par travaux-segments
      if ((f.properties.circulation || 'partielle') === 'info') continue; // info = point à l'adresse uniquement
      if ((f.properties.etendue || 'voie') !== 'voie') continue; // chantier à une adresse = pas de rue entière
      for (const v of (f.properties.voies || [])) {
        const c = f.properties.circulation || 'partielle';
        // priorité : fermée > sens_unique > partielle > info
        const prio = { fermee: 4, sens_unique: 3, partielle: 2, info: 1 };
        if (!circParVoie[v] || prio[c] > prio[circParVoie[v]]) circParVoie[v] = c;
      }
    }
    const entrees = Object.entries(circParVoie).flatMap(([v, c]) => [v, c]);
    // On suit le même libellé que le filtre (name, sinon name:fr) pour éviter toute divergence de couleur
    const couleur = ['match', ['coalesce', ['get', 'name'], ['get', 'name:fr']],
      ...entrees.map(([v, c]) => [v, { fermee: '#d32f2f', sens_unique: '#ef6c00', partielle: '#f9a825', info: '#9e9e9e' }[c]]),
      '#d32f2f'];
    map.setPaintProperty('travaux-voies', 'line-color', couleur);
  }
  const hash = JSON.stringify([ft, fe, state.focus]);
  if (hash !== state.dernierHash) {
    state.dernierHash = hash;
    if (map.getSource('travaux')) {
      map.getSource('travaux').setData({ type: 'FeatureCollection', features: ft });
      map.getSource('evenements').setData({ type: 'FeatureCollection', features: fe });
    }
    remplirListes(ft, fe);
    remplirCalendrier();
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
}

// --- Listes latérales ---
function remplirListes(ft, fe) {
  document.getElementById('count-travaux').textContent = ft.length;
  document.getElementById('count-evenements').textContent = fe.length;
  const ulT = document.getElementById('liste-travaux');
  const ulE = document.getElementById('liste-evenements');
  const ulC = document.getElementById('cal-items');
  ulT.innerHTML = '';
  ulE.innerHTML = '';
  ulC.innerHTML = '';
  for (const f of ft) ulT.appendChild(itemListe(f, 'travaux', f.properties.statut || 'info'));
  for (const f of fe) ulE.appendChild(itemListe(f, 'evenement', 'event'));
  const duJour = [...ft, ...fe];
  for (const f of duJour) {
    ulC.appendChild(itemListe(f, f.properties.statut ? 'travaux' : 'evenement', f.properties.statut || 'event'));
  }
  if (!duJour.length) {
    ulC.innerHTML = '<li class="carte-item"><div class="detail">Rien à cette date / pour cette recherche.</div></li>';
  }
}

function itemListe(f, classe, badge) {
  const li = document.createElement('li');
  li.className = `carte-item ${classe}`;
  const p = f.properties;
  const badgeTxt = classe === 'travaux' ? p.statut : 'événement';
  li.innerHTML = `<span class="badge ${badge}">${badgeTxt}</span>
    <div class="titre">${p.titre}</div>
    <div class="detail">${p.lieu || ''}${p.debut ? ' · ' + fmtDate(p.debut) + (p.fin && p.fin !== p.debut ? ' → ' + fmtDate(p.fin) : '') : ''}</div>`;
  li.addEventListener('click', () => {
    state.focus = state.focus === f.id ? null : f.id;
    appliquerFiltres();
    volerVers(f.geometry.coordinates);
  });
  return li;
}

function volerVers(coords) {
  // LineString (rue entière) -> on vise le milieu de la rue ; Point -> l'adresse exacte
  const center = Array.isArray(coords[0]) ? coords[Math.floor(coords.length / 2)] : coords;
  map.flyTo({ center, zoom: 17, pitch: 60, speed: 1.1 });
}

// --- Focus : seul l'élément cliqué reste bien visible, les autres sont estompés ---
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

// --- Calendrier ---
function remplirCalendrier() {
  const m = state.calMois;
  document.getElementById('cal-titre').textContent =
    m.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const grille = document.getElementById('cal-grille');
  grille.innerHTML = '';
  const annee = m.getFullYear(), mois = m.getMonth();
  const premier = new Date(annee, mois, 1);
  let offset = (premier.getDay() + 6) % 7; // lundi = 0
  for (let i = 0; i < offset; i++) {
    const c = document.createElement('span');
    c.className = 'cal-jour vide';
    grille.appendChild(c);
  }
  const joursDansMois = new Date(annee, mois + 1, 0).getDate();
  for (let j = 1; j <= joursDansMois; j++) {
    const iso = `${annee}-${String(mois + 1).padStart(2, '0')}-${String(j).padStart(2, '0')}`;
    const c = document.createElement('span');
    c.className = 'cal-jour';
    c.textContent = j;
    if (iso === AUJOURDHUI) c.classList.add('aujourdhui');
    if (state.date === iso) c.classList.add('selectionne');
    const nbT = state.travaux.filter(f => actifLe(f, iso) && correspond(f)).length;
    const nbE = state.evenements.filter(f => actifLe(f, iso) && correspond(f)).length;
    if (nbT || nbE) {
      const pts = document.createElement('span');
      pts.className = 'points';
      if (nbT) { const i = document.createElement('i'); i.className = 't'; pts.appendChild(i); }
      if (nbE) { const i = document.createElement('i'); i.className = 'e'; pts.appendChild(i); }
      c.appendChild(pts);
    }
    c.addEventListener('click', () => {
      state.date = state.date === iso ? null : iso;
      appliquerFiltres();
    });
    grille.appendChild(c);
  }
}

document.getElementById('cal-prec').addEventListener('click', () => {
  state.calMois = new Date(state.calMois.getFullYear(), state.calMois.getMonth() - 1, 1);
  remplirCalendrier();
});
document.getElementById('cal-suiv').addEventListener('click', () => {
  state.calMois = new Date(state.calMois.getFullYear(), state.calMois.getMonth() + 1, 1);
  remplirCalendrier();
});

// --- Recherche par rue / texte ---
document.getElementById('recherche').addEventListener('input', (e) => {
  state.query = e.target.value.trim();
  appliquerFiltres();
});

document.getElementById('tout-afficher').addEventListener('click', () => {
  state.query = '';
  state.date = null;
  state.focus = null;
  document.getElementById('recherche').value = '';
  state.dernierHash = '';
  appliquerFiltres();
});

// --- Contrôles d'affichage ---
document.getElementById('toggle-travaux').addEventListener('change', (e) => {
  const v = e.target.checked ? 'visible' : 'none';
  for (const l of ['travaux-voies', 'travaux-segments', 'travaux-disques', 'travaux-points', 'travaux-labels']) {
    if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', v);
  }
});
document.getElementById('toggle-evenements').addEventListener('change', (e) => {
  const v = e.target.checked ? 'visible' : 'none';
  for (const l of ['evenements-disques', 'evenements-points', 'evenements-labels']) {
    map.setLayoutProperty(l, 'visibility', v);
  }
});
document.getElementById('toggle-3d').addEventListener('change', (e) => {
  const v = e.target.checked ? 'visible' : 'none';
  for (const l of ['building-3d', 'monuments-3d']) {
    if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', v);
  }
  map.easeTo({ pitch: e.target.checked ? 55 : 0 });
});
// --- Mode satellite hybride (fond imagerie + bâtiments 3D, façon Apple Maps) ---
document.getElementById('toggle-satellite').addEventListener('change', (e) => {
  const on = e.target.checked;
  map.setLayoutProperty('satellite', 'visibility', on ? 'visible' : 'none');
  // En mode satellite, on estompe les aplats de couleur pour laisser voir l'imagerie
  map.setPaintProperty('landcover', 'fill-opacity', on ? 0 : 1);
  map.setPaintProperty('landuse', 'fill-opacity', on ? 0 : 1);
  map.setPaintProperty('parcs', 'fill-opacity', on ? 0.3 : 1);
  map.setPaintProperty('eau', 'fill-opacity', on ? 0.55 : 1);
});

document.getElementById('refresh').addEventListener('click', rafraichirDonnees);

for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('liste-travaux').classList.toggle('hidden', tab.dataset.tab !== 'travaux');
    document.getElementById('liste-evenements').classList.toggle('hidden', tab.dataset.tab !== 'evenements');
    document.getElementById('liste-calendrier').classList.toggle('hidden', tab.dataset.tab !== 'calendrier');
  });
}

function fmtDate(iso) {
  return new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}
