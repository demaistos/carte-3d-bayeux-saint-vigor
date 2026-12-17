/* Capture de la carte à la caméra de référence bienici
 * (zoom 17, centre -0.7052343/49.2755874, pitch 40, bearing 0)
 * pour comparaison visuelle avec verification/refs-bienici.png.
 * Usage : node tests/shot-camera.mjs [url] [sortie.png] */
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://localhost:8080/';
const sortie = process.argv[3] || 'C:/Users/demaistos/orca/workspaces/Bayeux/scallop/verification/10-carte-camera-bienici.png';

const browser = await chromium.launch({
  ...(process.platform === 'win32' ? { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' } : {}),
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const erreurs = [];
page.on('pageerror', e => erreurs.push(String(e)));
page.on('console', m => { if (m.type() === 'error') erreurs.push(m.text()); });

await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.waitForFunction(() => window.__carte && document.getElementById('liste-travaux')?.children.length > 0, null, { timeout: 45000 });
// Caméra identique à la référence bienici
await page.evaluate(() => {
  window.__carte.map.jumpTo({ center: [-0.7052343, 49.2755874], zoom: 17, pitch: 40, bearing: 0 });
  // masque le panneau pour comparer la carte seule
  document.getElementById('panel').style.display = 'none';
});
await page.waitForTimeout(6000); // tuiles + labels
await page.screenshot({ path: sortie });
console.log('Capture :', sortie);
console.log('Erreurs JS/console :', erreurs.length ? erreurs.slice(0, 5) : 'aucune');
await browser.close();
process.exit(erreurs.length ? 1 : 0);
