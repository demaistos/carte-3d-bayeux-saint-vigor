/* Capture de référence bienici : requêtes réseau carte + screenshot + globals. */
import { chromium } from 'playwright';
import fs from 'node:fs';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox', '--disable-blink-features=AutomationControlled'],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: 'fr-FR',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
});
const page = await context.newPage();
const requetes = [];
page.on('request', r => {
  const u = r.url();
  if (/mapbox|maplibre|tile|style|glyph|sprite|terrain|dem|vector|raster|carto|here\.|tomtom|jawg|stadia|maptiler/i.test(u)) {
    requetes.push(u);
  }
});
page.on('response', r => {
  const u = r.url();
  if (/\.pbf|styles\/|sprites?|glyphs?/i.test(u) && r.status() === 200) {
    console.log('200', r.request().resourceType(), u.slice(0, 160));
  }
});

try {
  await page.goto('https://www.bienici.com/recherche/achat/bayeux-14400?camera=17_-0.7052343_49.2755874_40_0', {
    waitUntil: 'domcontentloaded', timeout: 45000,
  });
  await page.waitForTimeout(12000);
  const titre = await page.title();
  console.log('TITRE:', titre);
  const globals = await page.evaluate(() => ({
    mapboxgl: typeof window.mapboxgl,
    maplibregl: typeof window.maplibregl,
    L: typeof window.L,
    google: typeof window.google,
    canvases: document.querySelectorAll('canvas').length,
    mapDivs: [...document.querySelectorAll('[class*=map], [id*=map]')].slice(0, 8).map(e => e.className || e.id),
  }));
  console.log('GLOBALS:', JSON.stringify(globals, null, 1));
  await page.screenshot({ path: 'C:/Users/demaistos/orca/workspaces/Bayeux/scallop/verification/refs-bienici.png' });
  console.log('screenshot sauvegardé');
  const uniques = [...new Set(requetes)];
  console.log('===', uniques.length, 'requêtes carte uniques ===');
  uniques.slice(0, 40).forEach(u => console.log(u.slice(0, 200)));
  fs.writeFileSync('C:/Users/demaistos/orca/workspaces/Bayeux/scallop/verification/refs-bienici-reseau.txt', uniques.join('\n'));
} catch (e) {
  console.log('ERREUR:', String(e).slice(0, 300));
  await page.screenshot({ path: 'C:/Users/demaistos/orca/workspaces/Bayeux/scallop/verification/refs-bienici-erreur.png' }).catch(() => {});
  console.log('HTML:', (await page.content()).slice(0, 500));
}
await browser.close();
