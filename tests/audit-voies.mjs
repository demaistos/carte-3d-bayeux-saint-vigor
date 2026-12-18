/* Audit : chaque `voies[]` de data/travaux.geojson doit correspondre à un nom
 * de rue réel, sinon la rue n'est pas surlignée.
 *
 * Par défaut : audit 100 % local sur data/osm-voies.geojson, sans navigateur
 * ni réseau. Usage : node tests/audit-voies.mjs
 * Option explicite : node tests/audit-voies.mjs --tuiles
 *   compare aussi aux noms réellement présents dans les tuiles OpenFreeMap.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chargerOsmLocal, nomsOsmLocal, normNom } from '../scripts/lib/osm-local.mjs';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const MODE_TUILES = process.argv.includes('--tuiles');
const travaux = JSON.parse(fs.readFileSync(path.join(RACINE, 'data', 'travaux.geojson'), 'utf8'));

async function collecterNomsTuiles() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({
    ...(process.platform === 'win32' ? { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' } : {}),
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto('http://localhost:8080/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => window.__carte && document.getElementById('liste-travaux')?.children.length > 0, null, { timeout: 45000 });

    const noms = new Set();
    for (const [lon, lat, zoom] of [[-0.703, 49.276, 15], [-0.697, 49.275, 15], [-0.688, 49.279, 15],
      [-0.703, 49.276, 13], [-0.688, 49.279, 13], [-0.695, 49.273, 14], [-0.71, 49.28, 14]]) {
      await page.evaluate(([lo, la, z]) => window.__carte.map.jumpTo({ center: [lo, la], zoom: z, pitch: 0, bearing: 0 }), [lon, lat, zoom]);
      await page.waitForTimeout(2500);
      const nomsPage = await page.evaluate(() => {
        const feats = window.__carte.map.querySourceFeatures('osm', { sourceLayer: 'transportation_name' });
        return [...new Set(feats.map(f => f.properties.name).filter(Boolean))];
      });
      nomsPage.forEach(n => noms.add(n));
    }
    return [...noms].sort();
  } finally {
    await browser.close();
  }
}

let source;
let nomsReference;
if (MODE_TUILES) {
  source = 'tuiles OpenFreeMap (mode en ligne explicite --tuiles)';
  nomsReference = await collecterNomsTuiles();
} else {
  const cache = chargerOsmLocal();
  source = 'cache OSM local data/osm-voies.geojson (aucun accès réseau)';
  nomsReference = nomsOsmLocal();
  console.log(`Base OSM locale : ${cache.metadata?.timestamp_osm_base || 'date inconnue'}`);
}
console.log(`Source : ${source}`);
console.log(`Noms de rues de référence : ${nomsReference.length}`);

const nomsNorm = new Map(nomsReference.map(n => [normNom(n), n]));
const problemes = [];
for (const f of travaux.features) {
  const p = f.properties;
  if (p.etendue !== 'voie' || !Array.isArray(p.voies)) continue;
  for (const v of p.voies) {
    if (!nomsNorm.has(normNom(v))) {
      let best = null;
      let bestScore = 0;
      for (const [nn, original] of nomsNorm) {
        const score = [...normNom(v)].filter((c, i) => nn[i] === c).length / Math.max(nn.length, normNom(v).length);
        if (score > bestScore) { bestScore = score; best = original; }
      }
      problemes.push({ id: p.id, titre: p.titre.slice(0, 45), voie: v, suggestion: best, score: bestScore.toFixed(2) });
    }
  }
}

console.log(problemes.length
  ? `\n❌ ${problemes.length} voie(s) sans correspondance dans la source de référence :`
  : '\n✅ Toutes les voies[] correspondent à des rues de la source de référence.');
for (const p of problemes) {
  console.log(`  [${p.id}] « ${p.voie} » (${p.titre}) → suggestion : « ${p.suggestion} » (score ${p.score})`);
}

const dossierVerification = path.join(RACINE, 'verification');
fs.mkdirSync(dossierVerification, { recursive: true });
fs.writeFileSync(path.join(dossierVerification, 'audit-voies.json'), JSON.stringify({
  source,
  nomsReference,
  problemes,
}, null, 1));
process.exitCode = problemes.length ? 1 : 0;
