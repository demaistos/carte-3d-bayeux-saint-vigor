/* Convertit l'extrait Overpass local en GeoJSON compact pour les audits hors ligne.
 * Aucune requête réseau : l'extrait doit déjà être présent dans data/osm-raw/.
 * Usage : node scripts/build-osm-cache.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const ENTREE = path.join(RACINE, 'data', 'osm-raw', 'highways.overpass.json');
const SORTIE = path.join(RACINE, 'data', 'osm-voies.geojson');
// Emprise de l'extraction consolidée (sud, ouest, nord, est).
const BBOX = { sud: 49.255, ouest: -0.735, nord: 49.3, est: -0.675 };

const brut = JSON.parse(fs.readFileSync(ENTREE, 'utf8'));
if (brut.remark) throw new Error(`Extrait Overpass invalide : ${brut.remark}`);

const features = [];
const ids = new Set();
for (const element of brut.elements || []) {
  if (element.type !== 'way' || !element.tags?.highway || ids.has(element.id)) continue;
  if (!Array.isArray(element.geometry)) continue;
  const coordinates = element.geometry
    .filter(p => Number.isFinite(p?.lon) && Number.isFinite(p?.lat))
    .map(p => [p.lon, p.lat]);
  if (coordinates.length < 2) continue;
  ids.add(element.id);
  features.push({
    type: 'Feature',
    id: `way/${element.id}`,
    properties: { ...element.tags, osm_id: String(element.id) },
    geometry: { type: 'LineString', coordinates },
  });
}

features.sort((a, b) => Number(a.properties.osm_id) - Number(b.properties.osm_id));
const cache = {
  type: 'FeatureCollection',
  name: 'osm-voies-bayeux-saint-vigor',
  attribution: '© OpenStreetMap contributors',
  license: 'ODbL 1.0',
  metadata: {
    source: 'Overpass API — extraction manuelle consolidée',
    timestamp_osm_base: brut.osm3s?.timestamp_osm_base || null,
    bbox: [BBOX.ouest, BBOX.sud, BBOX.est, BBOX.nord],
    ways: features.length,
  },
  features,
};

fs.writeFileSync(SORTIE, JSON.stringify(cache));
console.log(`Cache local écrit : ${path.relative(RACINE, SORTIE)}`);
console.log(`${features.length} routes · ${features.filter(f => f.properties.name).length} nommées · ${fs.statSync(SORTIE).size} octets`);
console.log(`Base OSM : ${cache.metadata.timestamp_osm_base || 'date inconnue'}`);
