/* Validation des GeoJSON de data/ — à jouer localement et en CI.
 * Usage : node scripts/validate-data.mjs  (code de sortie 1 si erreur) */
import fs from 'node:fs';
import path from 'node:path';

const RACINE = path.resolve(import.meta.dirname, '..');
// Emprise large couvrant Bayeux + Saint-Vigor-le-Grand + bd d'Eindhoven
const BBOX = { ouest: -0.76, sud: 49.23, est: -0.64, nord: 49.32 };
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const erreurs = [];
const err = (fichier, id, msg) => erreurs.push(`${fichier} [${id || '?'}] : ${msg}`);

function dansBBox(c) {
  return c[0] >= BBOX.ouest && c[0] <= BBOX.est && c[1] >= BBOX.sud && c[1] <= BBOX.nord;
}
function verifierCoordonnees(fichier, id, geom) {
  const plat = [];
  const empile = c => {
    if (typeof c[0] === 'number') plat.push(c);
    else c.forEach(empile);
  };
  empile(geom.coordinates);
  if (!plat.length) return err(fichier, id, 'géométrie sans coordonnées');
  for (const c of plat) {
    if (!dansBBox(c)) err(fichier, id, `coordonnée hors emprise Bayeux : [${c[0]}, ${c[1]}]`);
  }
}
function verifierDates(fichier, id, p) {
  for (const k of ['debut', 'fin']) {
    if (p[k] !== undefined && !ISO.test(p[k])) err(fichier, id, `${k} n'est pas une date ISO : ${p[k]}`);
  }
  if (p.debut && p.fin && p.debut > p.fin) err(fichier, id, `debut (${p.debut}) > fin (${p.fin})`);
  for (const k of ['dates', 'exceptions']) {
    if (p[k] !== undefined) {
      if (!Array.isArray(p[k]) || !p[k].length) err(fichier, id, `${k} doit être un tableau non vide`);
      else p[k].forEach(d => { if (!ISO.test(d)) err(fichier, id, `${k} contient une date non ISO : ${d}`); });
    }
  }
}

function charger(fichier) {
  const chemin = path.join(RACINE, 'data', fichier);
  let g;
  try {
    g = JSON.parse(fs.readFileSync(chemin, 'utf8'));
  } catch (e) {
    err(fichier, '-', `JSON illisible : ${e.message}`);
    return null;
  }
  if (g.type !== 'FeatureCollection' || !Array.isArray(g.features)) {
    err(fichier, '-', 'doit être une FeatureCollection avec un tableau features');
    return null;
  }
  return g;
}

function verifierIdsUniques(fichier, g) {
  const vus = new Set();
  for (const f of g.features) {
    const id = f.id ?? (f.properties || {}).id;
    if (id === undefined) { err(fichier, '-', 'feature sans id'); continue; }
    if (vus.has(id)) err(fichier, id, 'id dupliqué');
    vus.add(id);
    if ((f.properties || {}).id !== undefined && f.properties.id !== id) {
      err(fichier, id, 'id de feature ≠ properties.id');
    }
  }
}

/* ---- travaux.geojson ---- */
const travaux = charger('travaux.geojson');
if (travaux) {
  verifierIdsUniques('travaux.geojson', travaux);
  const STATUTS = ['fermee', 'partielle', 'info'];
  const CIRC = ['fermee', 'sens_unique', 'partielle', 'info'];
  const ETENDUES = ['voie', 'tronçon', 'adresse'];
  for (const f of travaux.features) {
    const p = f.properties || {};
    const id = f.id ?? p.id;
    if (!f.geometry || !['Point', 'LineString', 'Polygon', 'MultiPolygon'].includes(f.geometry.type)) {
      err('travaux.geojson', id, `géométrie invalide : ${f.geometry && f.geometry.type}`);
    } else verifierCoordonnees('travaux.geojson', id, f.geometry);
    if (!p.titre) err('travaux.geojson', id, 'titre manquant');
    if (!STATUTS.includes(p.statut)) err('travaux.geojson', id, `statut invalide : ${p.statut}`);
    if (!CIRC.includes(p.circulation)) err('travaux.geojson', id, `circulation invalide : ${p.circulation}`);
    if (!ETENDUES.includes(p.etendue)) err('travaux.geojson', id, `etendue invalide : ${p.etendue}`);
    if (p.etendue === 'voie' && (!Array.isArray(p.voies) || !p.voies.length)) {
      err('travaux.geojson', id, "etendue 'voie' sans liste voies[]");
    }
    if (p.voies !== undefined && !Array.isArray(p.voies)) err('travaux.geojson', id, 'voies doit être un tableau');
    if (p.rayon !== undefined && (typeof p.rayon !== 'number' || p.rayon < 0)) {
      err('travaux.geojson', id, `rayon invalide : ${p.rayon}`);
    }
    verifierDates('travaux.geojson', id, p);
  }
  console.log(`travaux.geojson : ${travaux.features.length} features vérifiées`);
}

/* ---- evenements.geojson ---- */
const evenements = charger('evenements.geojson');
if (evenements) {
  verifierIdsUniques('evenements.geojson', evenements);
  for (const f of evenements.features) {
    const p = f.properties || {};
    const id = f.id ?? p.id;
    if (!f.geometry || f.geometry.type !== 'Point') {
      err('evenements.geojson', id, 'un événement doit être un Point');
    } else verifierCoordonnees('evenements.geojson', id, f.geometry);
    if (!p.titre) err('evenements.geojson', id, 'titre manquant');
    if (!p.lieu) err('evenements.geojson', id, 'lieu manquant');
    if (!(p.debut || (Array.isArray(p.dates) && p.dates.length))) {
      err('evenements.geojson', id, 'ni debut ni dates[] : événement introuvable dans le calendrier');
    }
    if (typeof p.rayon !== 'number' || p.rayon <= 0) err('evenements.geojson', id, `rayon invalide : ${p.rayon}`);
    verifierDates('evenements.geojson', id, p);
  }
  console.log(`evenements.geojson : ${evenements.features.length} features vérifiées`);
}

/* ---- monuments.geojson ---- */
const monuments = charger('monuments.geojson');
if (monuments) {
  for (const f of monuments.features) {
    const p = f.properties || {};
    const id = f.id ?? p.id ?? p.nom;
    if (!f.geometry || !['Polygon', 'MultiPolygon'].includes(f.geometry.type)) {
      err('monuments.geojson', id, 'un monument 3D doit être un Polygon/MultiPolygon');
    } else verifierCoordonnees('monuments.geojson', id, f.geometry);
    if (p.hauteur !== undefined && typeof p.hauteur !== 'number') {
      err('monuments.geojson', id, `hauteur invalide : ${p.hauteur}`);
    }
  }
  if (!monuments.masque) console.log('monuments.geojson : attention, pas de polygone "masque"');
  console.log(`monuments.geojson : ${monuments.features.length} features vérifiées`);
}

/* ---- communes.geojson (limites locales, sans appel externe au démarrage) ---- */
const communes = charger('communes.geojson');
if (communes) {
  verifierIdsUniques('communes.geojson', communes);
  for (const f of communes.features) {
    const p = f.properties || {};
    const id = f.id ?? p.code;
    if (!p.code || !p.nom) err('communes.geojson', id, 'code et nom de commune requis');
    if (!f.geometry || !['Polygon', 'MultiPolygon'].includes(f.geometry.type)) {
      err('communes.geojson', id, 'un contour communal doit être un Polygon/MultiPolygon');
    } else verifierCoordonnees('communes.geojson', id, f.geometry);
  }
  console.log(`communes.geojson : ${communes.features.length} contours vérifiés`);
}

/* ---- verdict ---- */
if (erreurs.length) {
  console.error(`\n❌ ${erreurs.length} erreur(s) :`);
  for (const e of erreurs) console.error(' - ' + e);
  process.exit(1);
}
console.log('\n✅ Toutes les données sont valides.');
