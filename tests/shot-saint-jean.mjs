/* Vérifie que la piétonisation de la rue Saint-Jean repeint les vraies routes
 * OSM en rouge, sans l'ancien segment approximatif. Captures dans verification/.
 * Usage : node tests/shot-saint-jean.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const RACINE = path.resolve(import.meta.dirname, '..');
const SHOTS = process.env.E2E_SHOTS || path.join(RACINE, 'verification');
const URL_CARTE = process.env.E2E_URL || 'http://localhost:8080/';
const CHROME_PATH = process.env.CHROME_PATH
  || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
fs.mkdirSync(SHOTS, { recursive: true });

// Contrôle local de la donnée : rue entière et tracé OSM de 33 points.
const travaux = JSON.parse(fs.readFileSync(path.join(RACINE, 'data', 'travaux.geojson'), 'utf8'));
const a11 = travaux.features.find(f => f.properties.id === 'a11');
assert.equal(a11.properties.etendue, 'voie');
assert.equal(a11.geometry.coordinates.length, 33);
assert.deepEqual(a11.geometry.coordinates[0], [-0.7012573, 49.2768577]);
assert.deepEqual(a11.geometry.coordinates.at(-1), [-0.6923322, 49.27408]);

const browser = await chromium.launch({
  ...(CHROME_PATH ? { executablePath: CHROME_PATH } : {}),
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR' });
  const erreursJS = [];
  page.on('pageerror', e => erreursJS.push(String(e)));
  await page.goto(new URL('#date=2026-12-18', URL_CARTE).href, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForFunction(() => window.__carte && document.getElementById('liste-travaux')?.children.length > 0, null, { timeout: 45000 });

  // Isoler l'arrêté a11 pour que seul « Rue Saint-Jean » soit repeint.
  await page.locator('#recherche').fill('Piétonisation rue Saint-Jean');
  await page.waitForTimeout(600);
  const items = await page.locator('#liste-travaux .carte-item').count();
  assert.equal(items, 1, `un seul travaux doit être visible, ${items} trouvé(s)`);
  assert.match(await page.locator('#liste-travaux').textContent(), /Saint-Jean/);

  await page.evaluate(() => {
    const { map } = window.__carte;
    document.getElementById('panel').style.display = 'none';
    document.getElementById('panel-toggle').style.display = 'none';
    for (const id of ['evenements-disques', 'evenements-points', 'evenements-labels']) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
    }
    map.jumpTo({ center: [-0.6968, 49.2755], zoom: 17, pitch: 0, bearing: 0 });
  });
  await page.waitForFunction(() => {
    const map = window.__carte?.map;
    return map?.getLayer('travaux-voies') && map.queryRenderedFeatures({ layers: ['travaux-voies'] })
      .some(f => f.properties.name === 'Rue Saint-Jean');
  }, null, { timeout: 30000 });
  await page.waitForTimeout(1200);

  const controle = await page.evaluate(() => {
    const { map } = window.__carte;
    const couche = map.getLayer('travaux-voies');
    const rendues = map.queryRenderedFeatures({ layers: ['travaux-voies'] });
    const segmentsA11 = map.queryRenderedFeatures({ layers: ['travaux-segments'] })
      .filter(f => (f.properties.id ?? f.id) === 'a11');
    const sourcesSaintJean = map.querySourceFeatures('osm', { sourceLayer: 'transportation_name' })
      .filter(f => f.properties.name === 'Rue Saint-Jean');
    return {
      source: couche.source,
      sourceLayer: couche.sourceLayer ?? couche['source-layer'],
      filtre: map.getFilter('travaux-voies'),
      couleur: map.getPaintProperty('travaux-voies', 'line-color'),
      nomsRendus: [...new Set(rendues.map(f => f.properties.name).filter(Boolean))],
      segmentsRendusSaintJean: rendues.filter(f => f.properties.name === 'Rue Saint-Jean').length,
      segmentsA11: segmentsA11.length,
      sourcesSaintJean: sourcesSaintJean.length,
    };
  });

  assert.equal(controle.source, 'osm');
  assert.equal(controle.sourceLayer, 'transportation_name');
  assert.ok(JSON.stringify(controle.filtre).includes('Rue Saint-Jean'), 'le filtre doit cibler Rue Saint-Jean');
  const couleurJSON = JSON.stringify(controle.couleur);
  assert.ok(couleurJSON.includes('Rue Saint-Jean') && couleurJSON.includes('#d32f2f'), 'Rue Saint-Jean doit être rouge #d32f2f');
  assert.ok(controle.segmentsRendusSaintJean > 0, 'des routes OSM Saint-Jean doivent être rendues en rouge');
  assert.deepEqual(controle.nomsRendus, ['Rue Saint-Jean'], 'seule la rue Saint-Jean doit être surlignée');
  assert.equal(controle.segmentsA11, 0, "l'ancien tronçon approximatif a11 ne doit plus être dessiné");
  assert.deepEqual(erreursJS, [], 'aucune erreur JavaScript');

  const vueEnsemble = path.join(SHOTS, '12-rue-saint-jean-rouge-osm.png');
  await page.screenshot({ path: vueEnsemble });

  // Détail de la section living_street, là où une ligne droite était très visible.
  await page.evaluate(() => window.__carte.map.jumpTo({
    center: [-0.6999, 49.27645], zoom: 18.5, pitch: 0, bearing: 0,
  }));
  await page.waitForTimeout(3500);
  const vueDetail = path.join(SHOTS, '13-rue-saint-jean-detail-osm.png');
  await page.screenshot({ path: vueDetail });

  // Les deux bouts de la rue doivent exister dans la géométrie OSM rendue,
  // à moins de 2 m près (quantification des tuiles vectorielles).
  const extremites = [];
  for (const [nom, centre, attendu, numero] of [
    ['ouest', [-0.70115, 49.27682], [-0.7012573, 49.2768577], '14'],
    ['est', [-0.69245, 49.27415], [-0.6923322, 49.27408], '15'],
  ]) {
    await page.evaluate(c => window.__carte.map.jumpTo({ center: c, zoom: 19, pitch: 0, bearing: 0 }), centre);
    await page.waitForTimeout(3500);
    const controleExtremite = await page.evaluate(pointAttendu => {
      const map = window.__carte.map;
      const sources = map.querySourceFeatures('osm', { sourceLayer: 'transportation_name' })
        .filter(f => f.properties.name === 'Rue Saint-Jean');
      const coordonnees = sources.flatMap(f => f.geometry?.coordinates || []);
      const cosLat = Math.cos(pointAttendu[1] * Math.PI / 180);
      const distanceMin = Math.min(...coordonnees.map(c => Math.hypot(
        (c[0] - pointAttendu[0]) * 111320 * cosLat,
        (c[1] - pointAttendu[1]) * 110540,
      )));
      const rendues = map.queryRenderedFeatures({ layers: ['travaux-voies'] })
        .filter(f => f.properties.name === 'Rue Saint-Jean').length;
      return { distanceMin, rendues };
    }, attendu);
    assert.ok(controleExtremite.distanceMin < 2, `extrémité ${nom} présente dans le tracé OSM (${controleExtremite.distanceMin} m)`);
    assert.ok(controleExtremite.rendues > 0, `extrémité ${nom} réellement rendu en rouge`);
    const capture = path.join(SHOTS, `${numero}-saint-jean-extremite-${nom}.png`);
    await page.screenshot({ path: capture });
    extremites.push({ nom, ...controleExtremite, capture });
  }
  assert.deepEqual(erreursJS, [], 'aucune erreur JavaScript');

  console.log('✅ Rue Saint-Jean repeinte sur les géométries OSM, sans segment approximatif.');
  console.log(JSON.stringify({ controle, extremites }, null, 2));
  console.log(`Captures : ${vueEnsemble}\n          ${vueDetail}\n          dans ${SHOTS} (aussi 14/15, extrémités)`);
} finally {
  await browser.close();
}
