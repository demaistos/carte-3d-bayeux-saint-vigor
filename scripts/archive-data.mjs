/* Archive datée des données : copie data/*.geojson dans data/archive/<AAAAMMJJ-HHmm>/.
 * Usage : node scripts/archive-data.mjs
 * Permet de rejouer « qui était fermé/animé quel jour » (historisation). */
import fs from 'node:fs';
import path from 'node:path';

const RACINE = path.resolve(import.meta.dirname, '..');
const DATA = path.join(RACINE, 'data');

const now = new Date();
const p = n => String(n).padStart(2, '0');
const dossier = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
const cible = path.join(DATA, 'archive', dossier);
fs.mkdirSync(cible, { recursive: true });

const fichiers = fs.readdirSync(DATA).filter(f => f.endsWith('.geojson'));
const manifest = { date: now.toISOString(), dossier, fichiers: {} };
for (const f of fichiers) {
  const src = path.join(DATA, f);
  fs.copyFileSync(src, path.join(cible, f));
  const g = JSON.parse(fs.readFileSync(src, 'utf8'));
  manifest.fichiers[f] = { features: Array.isArray(g.features) ? g.features.length : 0 };
}
fs.writeFileSync(path.join(cible, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`Archive créée : data/archive/${dossier}/ (${fichiers.join(', ')})`);
