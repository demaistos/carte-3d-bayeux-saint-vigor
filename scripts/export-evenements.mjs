/* Export automatique des événements depuis l'agenda officiel bayeux.fr.
 *
 * Principe :
 *  1. Lit l'agenda (bayeux.fr/fr/evenements, pages 0 et 1) et en extrait
 *     titre / dates / lieu de chaque événement.
 *  2. Rapproche chaque événement de la fiche courbe existante dans
 *     data/evenements.geojson via la table MOTIFS (titre agenda → id existant) :
 *     les dates sont rafraîchies, le reste (coordonnées, description,
 *     horaires, rayon…) est préservé.
 *  3. Les événements de l'agenda sans correspondance sont listés dans
 *     data/export-rapport.txt pour revue humaine (jamais géolocalisés
 *     automatiquement : on n'invente pas de coordonnées).
 *  4. Les fiches existantes absentes de l'agenda sont conservées si encore
 *     en cours (fin >= aujourd'hui), sinon retirées + signalées au rapport.
 *
 * Usage : node scripts/export-evenements.mjs
 * Planifié par .github/workflows/export-evenements.yml (hebdomadaire). */
import fs from 'node:fs';
import path from 'node:path';

const RACINE = path.resolve(import.meta.dirname, '..');
const FICHIER = path.join(RACINE, 'data', 'evenements.geojson');
const RAPPORT = path.join(RACINE, 'data', 'export-rapport.txt');

// Correspondance titre d'agenda (normalisé) → id de la fiche existante
const MOTIFS = [
  { motif: 'marche de noel', id: 'e1' },
  { motif: 'eclairage permanent', id: 'e2' },
  { motif: 'eton college', id: 'e3' },
  { motif: 'galopades', id: 'e4' },
  { motif: 'cafe geek', id: 'e5' },
  { motif: 'feu d artifice', id: 'e6' },
  { motif: 'cathedrale de guillaume', id: 'e7' },
  { motif: 'de lin et de laine', id: 'e8', lieuMotif: 'lambert' }, // volet Hôtel du Doyen (les 2 autres lieux : MAHB, Musée Mémorial)
  { motif: 'si l abri de ta nuit', id: 'e9' },
];

const MOIS = {
  janvier: 1, fevrier: 2, 'février': 2, mars: 3, avril: 4, mai: 5, juin: 6,
  juillet: 7, 'août': 8, aout: 8, septembre: 9, octobre: 10, novembre: 11,
  'décembre': 12, decembre: 12,
};

const normaliser = s => (s ?? '').toString().toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[’']/g, ' ').replace(/\s+/g, ' ').trim();

const aujourdhui = new Date();
const p2 = n => String(n).padStart(2, '0');
const ISO_JOUR = `${aujourdhui.getFullYear()}-${p2(aujourdhui.getMonth() + 1)}-${p2(aujourdhui.getDate())}`;

/** "11 Décembre 2026 au 23 Décembre 2026" → { debut, fin } ISO. */
function parserDates(texte) {
  const m = texte.match(/(\d{1,2})\s+([a-zàâäéèêëîïôöùûü]+)\s+(\d{4})(?:\s+au\s+(\d{1,2})\s+([a-zàâäéèêëîïôöùûü]+)\s+(\d{4}))?/i);
  if (!m) return null;
  const vers = (j, mois, a) => {
    const mm = MOIS[mois.toLowerCase()];
    return mm ? `${a}-${p2(mm)}-${p2(Number(j))}` : null;
  };
  const debut = vers(m[1], m[2], m[3]);
  const fin = m[4] ? vers(m[4], m[5], m[6]) : debut;
  return debut && fin ? { debut, fin } : null;
}

async function lireAgenda() {
  const evenements = [];
  for (const page of [0, 1]) {
    const url = `https://www.bayeux.fr/fr/evenements?page=${page}`;
    const html = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (export-agenda; carte-bayeux)' } }).then(r => r.text());
    // Texte brut : une information par ligne (catégorie, titre, dates, lieu)
    let lignes = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, '\n')
      .replace(/&nbsp;/g, ' ').replace(/&#0?39;|&rsquo;/g, "'").replace(/&amp;/g, '&')
      .split('\n').map(l => l.trim()).filter(Boolean);
    // Les plages de dates sont coupées en 3 lignes : « 11 Décembre 2026 » / « au » / « 23 Décembre 2026 »
    // → on les fusionne avant parsing, sinon la fin de plage est perdue.
    const DATE_SEULE = /^\d{1,2}\s+\S+\s+\d{4}$/;
    const fusionnees = [];
    for (let i = 0; i < lignes.length; i++) {
      if (lignes[i] === 'au' && fusionnees.length && DATE_SEULE.test(fusionnees[fusionnees.length - 1])
        && DATE_SEULE.test(lignes[i + 1] || '')) {
        fusionnees[fusionnees.length - 1] += ' au ' + lignes[i + 1];
        i++; // on saute la date de fin, déjà fusionnée
      } else {
        fusionnees.push(lignes[i]);
      }
    }
    lignes = fusionnees;
    for (let i = 0; i < lignes.length; i++) {
      const dates = parserDates(lignes[i]);
      if (!dates) continue;
      // Le titre est la ligne qui précède les dates ; le lieu suit
      const titre = lignes[i - 1] || '';
      const lieuLigne = lignes[i + 1] || '';
      if (!titre || titre.length > 120) continue;
      evenements.push({
        titre,
        ...dates,
        lieu: lieuLigne.startsWith('Bayeux') ? lieuLigne.replace(/^Bayeux,?\s*/, '') : '',
      });
    }
  }
  // Dédoublonne par titre + debut
  const vus = new Set();
  return evenements.filter(e => {
    const cle = normaliser(e.titre) + '|' + e.debut;
    if (vus.has(cle)) return false;
    vus.add(cle);
    return true;
  });
}

const existant = JSON.parse(fs.readFileSync(FICHIER, 'utf8'));
const parId = new Map(existant.features.map(f => [f.properties.id, f]));
const vus = new Set();
const rapport = [`Export automatique du ${ISO_JOUR} — agenda bayeux.fr`, ''];

const features = [];
let agenda = [];
try {
  agenda = await lireAgenda();
} catch (e) {
  console.error('Agenda inaccessible, fichier inchangé :', e.message);
  process.exit(0); // on ne touche à rien si la source est down
}
console.log(`Agenda : ${agenda.length} événements lus.`);

for (const ev of agenda) {
  if (ev.fin < ISO_JOUR) continue; // terminé : on ne l'importe pas
  const titreNorm = normaliser(ev.titre);
  const correspondance = MOTIFS.find(m => titreNorm.includes(m.motif)
    && (!m.lieuMotif || normaliser(ev.lieu).includes(m.lieuMotif)));
  if (correspondance && parId.has(correspondance.id) && !vus.has(correspondance.id)) {
    const f = JSON.parse(JSON.stringify(parId.get(correspondance.id)));
    f.properties.debut = ev.debut;
    f.properties.fin = ev.fin;
    if (ev.lieu && !f.properties.lieu.includes(ev.lieu)) {
      // le lieu précis de la fiche courbe reste prioritaire ; on note le lieu agenda au rapport
      rapport.push(`• « ${ev.titre} » : lieu agenda « ${ev.lieu} » (fiche conservée : ${f.properties.lieu})`);
    }
    features.push(f);
    vus.add(correspondance.id);
    console.log(`  ✓ ${ev.titre} → ${correspondance.id} (${ev.debut} → ${ev.fin})`);
  } else {
    rapport.push(`• NON CARTOGRAPHIÉ (revue humaine requise) : « ${ev.titre} » (${ev.debut} → ${ev.fin})${ev.lieu ? ' — ' + ev.lieu : ''}`);
    console.log(`  ? ${ev.titre} : pas de correspondance`);
  }
}

// Fiches existantes non revues dans l'agenda : conservées si encore en cours
for (const f of existant.features) {
  const id = f.properties.id;
  if (vus.has(id)) continue;
  const fin = f.properties.fin || (Array.isArray(f.properties.dates) ? f.properties.dates[f.properties.dates.length - 1] : null);
  if (fin && fin >= ISO_JOUR) {
    features.push(f);
    vus.add(id);
    rapport.push(`• Conservé (absent de l'agenda mais en cours) : « ${f.properties.titre} » (fin ${fin})`);
    console.log(`  ~ ${f.properties.titre} : conservé (en cours, absent de l'agenda)`);
  } else {
    rapport.push(`• Retiré (terminé ou absent de l'agenda) : « ${f.properties.titre} »`);
    console.log(`  ✗ ${f.properties.titre} : retiré`);
  }
}

fs.writeFileSync(FICHIER, JSON.stringify({ type: 'FeatureCollection', name: 'evenements', features }, null, 1) + '\n');
fs.writeFileSync(RAPPORT, rapport.join('\n') + '\n');
console.log(`\n${features.length} événements exportés → data/evenements.geojson`);
console.log(`Rapport → data/export-rapport.txt`);
