/* Recherche locale dans les ways OSM — aucun téléchargement.
 * Usage : node scripts/analyse-saint-jean.mjs [terme]
 * Sans argument, recherche « Saint-Jean » dans tous les tags des routes.
 */
import { chargerOsmLocal, normNom } from './lib/osm-local.mjs';

const terme = process.argv.slice(2).join(' ') || 'Saint-Jean';
const aiguille = normNom(terme);
const cache = chargerOsmLocal();

console.log(`Cache local : data/osm-voies.geojson (${cache.features.length} routes)`);
console.log(`Base OSM : ${cache.metadata?.timestamp_osm_base || 'date inconnue'}`);
console.log(`=== ways dont un tag contient « ${terme} » ===`);

let trouves = 0;
for (const way of cache.features) {
  const correspondances = Object.entries(way.properties)
    .filter(([cle, valeur]) => normNom(valeur).includes(aiguille) || normNom(cle).includes(aiguille));
  if (!correspondances.length) continue;
  trouves++;
  const points = way.geometry.coordinates;
  console.log(`way ${way.properties.osm_id} (${points.length} pts) :`, JSON.stringify(way.properties));
  console.log('   de', JSON.stringify(points[0]), 'à', JSON.stringify(points[points.length - 1]));
}
console.log(`\n${trouves} way(s) trouvé(s), uniquement depuis le cache local.`);
