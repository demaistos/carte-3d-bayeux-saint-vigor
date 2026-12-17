/* Génère js/style-clair.js à partir du style libre OpenFreeMap « Positron »
 * (https://tiles.openfreemap.org/styles/positron, base CARTO Positron),
 * avec les adaptations « qualité bienici » pour Bayeux :
 *  - parcs et bois verts (au lieu du gris positron)
 *  - bâtiments gris plus définis avec contour + extrusion 3D (LOD z14→15)
 *  - eau bleue, routes mineures blanches avec liseré gris
 *  - icônes POI (pharmacie, école, mairie… via le sprite OpenFreeMap)
 *  - source renommée « osm » (compatibilité js/app.js) + couche satellite Esri
 * Le nom de rues le long des routes, la hiérarchie routière et les labels
 * viennent du style positron d'origine (symbol-placement: line, Noto Sans).
 *
 * Usage : node scripts/build-style.mjs   → écrit js/style-clair.js
 * Le fichier généré ne se édite pas à la main : modifier ce script puis relancer. */
import fs from 'node:fs';
import path from 'node:path';

const RACINE = path.resolve(import.meta.dirname, '..');
const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const SPRITE_URL = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm.json';

const style = await fetch(STYLE_URL).then(r => r.json());
const sprite = await fetch(SPRITE_URL).then(r => r.json());

/* ---------- Sources ---------- */
// Renomme openmaptiles → osm (référencé ainsi dans app.js), retire le relief
// Natural Earth (inutilisé à nos zooms), ajoute l'imagerie satellite Esri.
style.sources = {
  osm: {
    type: 'vector',
    url: 'https://tiles.openfreemap.org/planet',
    attribution: '© OpenFreeMap © OpenMapTiles | Données © OpenStreetMap',
  },
  satellite: {
    type: 'raster',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    tileSize: 256,
    maxzoom: 19,
    attribution: 'Imagerie : © Esri, Maxar, Earthstar Geographics',
  },
};
for (const l of style.layers) {
  if (l.source === 'openmaptiles') l.source = 'osm';
  if (l.source === 'ne2_shaded') l.source = 'osm'; // sécurité, aucune couche ne l'utilise
}

const find = id => style.layers.find(l => l.id === id);
const setPaint = (id, key, value) => { const l = find(id); if (l) { l.paint = l.paint || {}; l.paint[key] = value; } };
const insertBefore = (id, layer) => {
  const i = style.layers.findIndex(l => l.id === id);
  if (i >= 0) style.layers.splice(i, 0, layer); else style.layers.push(layer);
};
const insertAfter = (id, layer) => {
  const i = style.layers.findIndex(l => l.id === id);
  if (i >= 0) style.layers.splice(i + 1, 0, layer); else style.layers.push(layer);
};

/* ---------- Couleurs « qualité bienici » ---------- */
setPaint('park', 'fill-color', 'rgb(197, 222, 178)');        // parcs verts doux
setPaint('landcover_wood', 'fill-color', 'rgb(176, 212, 156)'); // bois un peu plus soutenus
setPaint('building', 'fill-color', 'rgb(223, 223, 219)');    // bâtiments gris définis
setPaint('building', 'fill-outline-color', 'rgb(199, 199, 195)');
// LOD : l'empreinte 2D s'estompe quand l'extrusion 3D apparaît (z14→15)
setPaint('building', 'fill-opacity', ['interpolate', ['linear'], ['zoom'], 14, 1, 15, 0]);
setPaint('water', 'fill-color', 'rgb(170, 211, 223)');       // eau bleue façon bienici
setPaint('waterway', 'line-color', 'hsl(195, 40%, 72%)');

/* ---------- Routes mineures : blanches avec liseré gris ---------- */
const minor = find('highway_minor');
if (minor) {
  setPaint('highway_minor', 'line-color', 'rgb(255, 255, 255)');
  setPaint('highway_minor', 'line-opacity', 1);
  const casing = JSON.parse(JSON.stringify(minor));
  casing.id = 'highway_minor_casing';
  casing.paint = {
    'line-color': 'rgb(214, 214, 214)',
    'line-width': ['interpolate', ['exponential', 1.55], ['zoom'], 13, 3.4, 20, 21.5],
  };
  insertBefore('highway_minor', casing);
}

/* ---------- Bâtiments 3D (extrusion, LOD) ---------- */
insertAfter('building', {
  id: 'building-3d',
  type: 'fill-extrusion',
  source: 'osm',
  'source-layer': 'building',
  minzoom: 14,
  filter: ['!', ['has', 'hide_3d']],
  paint: {
    'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'render_height'],
      0, 'rgb(240, 240, 236)', 12, 'rgb(228, 228, 224)', 30, 'rgb(214, 214, 210)', 60, 'rgb(198, 198, 194)'],
    'fill-extrusion-height': ['get', 'render_height'],
    'fill-extrusion-base': ['get', 'render_min_height'],
    'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1],
  },
});

/* ---------- Icônes POI (sprite OpenFreeMap, icônes disponibles uniquement) ---------- */
const POI_MAP = {
  pharmacy: 'pharmacy_11', hospital: 'hospital_11', doctors: 'hospital_11', clinic: 'hospital_11',
  school: 'school_11', college: 'school_11', university: 'school_11', kindergarten: 'school_11',
  museum: 'museum_11', library: 'library_11', theatre: 'theatre_11', cinema: 'cinema_11',
  restaurant: 'restaurant_11', cafe: 'cafe_11', fast_food: 'restaurant_11', pub: 'cafe_11', bar: 'cafe_11',
  parking: 'parking_11', bus_stop: 'bus_11', station: 'railway_11', fuel: 'fuel_11',
  place_of_worship: 'place_of_worship_11', police: 'police_11', fire_station: 'fire_station_11',
  post_office: 'post_office_11', bank: 'bank_11', atm: 'atm_11',
  supermarket: 'grocery_11', mall: 'shop_11', bakery: 'bakery_11', hairdresser: 'hairdresser_11',
  playground: 'playground_11', pitch: 'pitch_11', stadium: 'stadium_11', sports_centre: 'pitch_11',
  attraction: 'attraction_11', viewpoint: 'viewpoint_11', information: 'information_11',
  townhall: 'townhall_11', courthouse: 'courthouse_11', prison: 'prison_11',
  hotel: 'hotel_11', guest_house: 'hotel_11', campsite: 'camp_site_11', caravan_site: 'camp_site_11',
};
const dispo = Object.entries(POI_MAP).filter(([, icon]) => sprite[icon]);
if (dispo.length) {
  const pixelRatio = sprite[dispo[0][1]]?.pixelRatio || 1;
  insertBefore('waterway_line_label', {
    id: 'poi-icons',
    type: 'symbol',
    source: 'osm',
    'source-layer': 'poi',
    minzoom: 16,
    layout: {
      'icon-image': ['match', ['get', 'class'],
        ...dispo.flatMap(([cls, icon]) => [cls, icon]), ''],
      'icon-size': 1 / pixelRatio,
      'icon-allow-overlap': false,
      'icon-optional': true,
    },
    paint: {},
  });
  console.log(`Icônes POI : ${dispo.length} classes mappées (pixelRatio ${pixelRatio})`);
}

/* ---------- Couche satellite (cachée par défaut, sous tout le reste) ---------- */
insertAfter('background', {
  id: 'satellite',
  type: 'raster',
  source: 'satellite',
  layout: { visibility: 'none' },
  paint: { 'raster-saturation': -0.15, 'raster-brightness-max': 0.95 },
});

/* ---------- Écriture ---------- */
const sortie = `/* Style généré par scripts/build-style.mjs — ne pas éditer à la main.
 * Base : OpenFreeMap « Positron » (libre, © OpenFreeMap / CARTO).
 * Adaptations : parcs verts, bâtiments définis + 3D, eau bleue, routes blanches
 * à liseré, icônes POI, satellite Esri. Polices Noto Sans (glyphes OpenFreeMap). */
window.STYLE_CLAIR = ${JSON.stringify(style, null, 1)};
`;
fs.writeFileSync(path.join(RACINE, 'js', 'style-clair.js'), sortie);
console.log(`js/style-clair.js généré : ${style.layers.length} couches, ${(sortie.length / 1024).toFixed(0)} Ko`);
