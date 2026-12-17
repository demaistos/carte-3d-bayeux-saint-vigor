/* Style carte façon "ville 3D claire" (inspiré ArcGIS Human Geography) :
 * fond blanc, bâtiments blancs extrudés, parcs vert clair, routes blanches
 * à liseré gris, eau bleu clair, arbres en points verts. */
// Facteur d'épaisseur selon la classe de route (réutilisé dans les expressions)
const FACTEUR_CLASSE = ['match', ['get', 'class'],
  ['motorway', 'trunk'], 1.8,
  'primary', 1.5,
  'secondary', 1.3,
  ['tertiary', 'residential', 'street', 'unclassified'], 1,
  'service', 0.7,
  0.9];
const LARGEUR = (base) => ['interpolate', ['linear'], ['zoom'],
  10, ['*', base * 0.15, FACTEUR_CLASSE],
  14, ['*', base * 0.36, FACTEUR_CLASSE],
  18, ['*', base, FACTEUR_CLASSE]];

window.STYLE_CLAIR = {
  version: 8,
  name: 'Bayeux clair 3D',
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    osm: {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/backup_planet',
      attribution: '© OpenFreeMap © OpenMapTiles | Données © OpenStreetMap',
    },
    // Imagerie satellite gratuite (mode hybride façon Apple Maps), activée par le bouton 🛰️
    satellite: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Imagerie : © Esri, Maxar, Earthstar Geographics',
    },
  },
  layers: [
    { id: 'fond', type: 'background', paint: { 'background-color': '#ececea' } },

    // Fond satellite (caché par défaut, activé par le bouton 🛰️)
    {
      id: 'satellite', type: 'raster', source: 'satellite',
      layout: { visibility: 'none' },
      paint: { 'raster-saturation': -0.15, 'raster-brightness-max': 0.95 },
    },

    // Occupation du sol aplatie en gris neutre (style GPS sobre, sans verdure)
    {
      id: 'landcover', type: 'fill', source: 'osm', 'source-layer': 'landcover',
      paint: { 'fill-color': '#e7e7e4' },
    },
    {
      id: 'landuse', type: 'fill', source: 'osm', 'source-layer': 'landuse',
      paint: { 'fill-color': '#eaeae7' },
    },
    {
      id: 'parcs', type: 'fill', source: 'osm', 'source-layer': 'park',
      paint: { 'fill-color': '#e2e2df' },
    },

    // Eau
    {
      id: 'eau', type: 'fill', source: 'osm', 'source-layer': 'water',
      paint: { 'fill-color': '#c3d6e4' },
    },


    {
      id: 'cours-eau', type: 'line', source: 'osm', 'source-layer': 'waterway',
      paint: {
        'line-color': '#c3d6e4',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 16, 2.5],
      },
    },

    // Bâtiments : empreinte 2D grise (fondu 14→15) + extrusion 3D (fondu inverse) — LOD
    {
      id: 'batiments', type: 'fill', source: 'osm', 'source-layer': 'building',
      minzoom: 13, maxzoom: 15,
      paint: {
        'fill-color': '#dcdcda',
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 1, 15, 0],
      },
    },
    {
      id: 'building-3d', type: 'fill-extrusion', source: 'osm', 'source-layer': 'building',
      minzoom: 14,
      filter: ['!', ['has', 'hide_3d']],
      paint: {
        // Dégradé subtil selon la hauteur : les volumes hauts tirent vers le gris pour mieux lire les formes
        'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'render_height'],
          0, '#f4f4f2', 12, '#ececea', 30, '#e2e2df', 60, '#d8d8d5'],
        'fill-extrusion-height': ['get', 'render_height'],
        'fill-extrusion-base': ['get', 'render_min_height'],
        // LOD : les extrusions apparaissent en fondu entre z14 et z15 (moins de géométrie aux zooms lointains)
        'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1],
      },
    },

    // Routes : liseré gris puis remplissage blanc (jaune pâle pour les grands axes)
    {
      id: 'routes-casing', type: 'line', source: 'osm', 'source-layer': 'transportation',
      minzoom: 10,
      filter: ['!=', ['get', 'tunnel'], 'yes'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#d8d8d8',
        'line-width': LARGEUR(11),
      },
    },
    {
      id: 'routes', type: 'line', source: 'osm', 'source-layer': 'transportation',
      minzoom: 10,
      filter: ['!=', ['get', 'tunnel'], 'yes'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['match', ['get', 'class'],
          ['motorway', 'trunk'], '#f6e3a6',
          'primary', '#fdf0cd',
          '#ffffff'],
        'line-width': LARGEUR(9),
      },
    },

    // Limites administratives (très discret)
    {
      id: 'limites', type: 'line', source: 'osm', 'source-layer': 'boundary',
      minzoom: 8,
      filter: ['>=', ['to-number', ['get', 'admin_level']], 6],
      paint: { 'line-color': '#cfcfcf', 'line-width': 0.8, 'line-dasharray': [3, 3] },
    },

    // Arbres (points verts) — source POI et/ou parcs selon les tuiles
    {
      id: 'arbres', type: 'circle', source: 'osm', 'source-layer': 'poi',
      minzoom: 14,
      layout: { visibility: 'none' }, // style GPS sobre : pas d'arbres
      filter: ['==', ['get', 'class'], 'tree'],
      paint: {
        'circle-color': '#83b56d',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 3, 18, 8],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 1,
      },
    },
    {
      id: 'arbres-parcs', type: 'circle', source: 'osm', 'source-layer': 'park',
      minzoom: 14,
      layout: { visibility: 'none' },
      filter: ['match', ['get', 'class'], ['tree', 'tree_row'], true, false],
      paint: {
        'circle-color': '#8fbc76',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 2.5, 18, 7],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 1,
      },
    },

    // Étiquettes
    {
      id: 'poi-label', type: 'symbol', source: 'osm', 'source-layer': 'poi',
      minzoom: 15,
      layout: {
        'text-field': ['coalesce', ['get', 'name:fr'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 9,
      },
      paint: { 'text-color': '#8f8f8f', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 },
    },
    {
      id: 'eau-label', type: 'symbol', source: 'osm', 'source-layer': 'water_name',
      minzoom: 12,
      layout: {
        'text-field': ['coalesce', ['get', 'name:fr'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 10,
      },
      paint: { 'text-color': '#6f9cc2', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 },
    },
    {
      id: 'route-label', type: 'symbol', source: 'osm', 'source-layer': 'transportation_name',
      minzoom: 12,
      layout: {
        'text-field': ['coalesce', ['get', 'name:fr'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 9,
      },
      paint: { 'text-color': '#8c8c8c', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 },
    },
    {
      id: 'place-label-gros', type: 'symbol', source: 'osm', 'source-layer': 'place',
      minzoom: 6,
      filter: ['match', ['get', 'class'], ['city', 'town', 'country'], true, false],
      layout: {
        'text-field': ['coalesce', ['get', 'name:fr'], ['get', 'name']],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 6, 10, 10, 13, 14, 17],
        'text-transform': 'uppercase',
      },
      paint: { 'text-color': '#4d4d4d', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
    },
    {
      id: 'place-label', type: 'symbol', source: 'osm', 'source-layer': 'place',
      minzoom: 6,
      filter: ['match', ['get', 'class'], ['city', 'town', 'country'], true, false],
      layout: {
        'text-field': ['coalesce', ['get', 'name:fr'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 6, 9, 10, 11, 14, 13],
      },
      paint: { 'text-color': '#6a6a6a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 },
    },
  ],
};
