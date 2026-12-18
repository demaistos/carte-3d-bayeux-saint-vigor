/* Lecture et recherche dans le cache OSM local. Aucun accès réseau. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
export const CHEMIN_OSM_LOCAL = path.join(RACINE, 'data', 'osm-voies.geojson');

let cache;

export function chargerOsmLocal() {
  if (!cache) {
    cache = JSON.parse(fs.readFileSync(CHEMIN_OSM_LOCAL, 'utf8'));
    if (cache.type !== 'FeatureCollection' || !Array.isArray(cache.features)) {
      throw new Error(`Cache OSM local invalide : ${CHEMIN_OSM_LOCAL}`);
    }
  }
  return cache;
}

export function normNom(valeur) {
  return String(valeur || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’'\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nomsOsmLocal() {
  return [...new Set(chargerOsmLocal().features.map(f => f.properties.name).filter(Boolean))].sort();
}

export function trouverWayOsm(id) {
  const recherché = String(id);
  return chargerOsmLocal().features.find(f => f.properties.osm_id === recherché);
}

function distancePointSegmentMeters(point, a, b) {
  const [lon, lat] = point;
  const cosLat = Math.cos(lat * Math.PI / 180);
  const projette = c => [(c[0] - lon) * 111320 * cosLat, (c[1] - lat) * 110540];
  const p = projette(point);
  const pa = projette(a);
  const pb = projette(b);
  const vx = pb[0] - pa[0];
  const vy = pb[1] - pa[1];
  const longueur2 = vx * vx + vy * vy;
  const t = longueur2 === 0 ? 0 : Math.max(0, Math.min(1,
    ((p[0] - pa[0]) * vx + (p[1] - pa[1]) * vy) / longueur2));
  return Math.hypot(p[0] - (pa[0] + t * vx), p[1] - (pa[1] + t * vy));
}

export function distanceVoieMeters(feature, lon, lat) {
  const point = [lon, lat];
  const g = feature.geometry;
  if (g?.type === 'Point') return distancePointSegmentMeters(point, g.coordinates, g.coordinates);
  if (g?.type !== 'LineString') return Infinity;
  let minimum = Infinity;
  for (let i = 1; i < g.coordinates.length; i++) {
    minimum = Math.min(minimum, distancePointSegmentMeters(point, g.coordinates[i - 1], g.coordinates[i]));
  }
  return minimum;
}

export function trouverVoiesProches(lon, lat, rayonMetres = 300, { nommeesSeulement = false } = {}) {
  return chargerOsmLocal().features
    .filter(f => !nommeesSeulement || f.properties.name)
    .map(feature => ({ ...feature, distance: distanceVoieMeters(feature, lon, lat) }))
    .filter(f => f.distance <= rayonMetres)
    .sort((a, b) => a.distance - b.distance);
}
