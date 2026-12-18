/* Vérifie le cache PWA et la préservation des ETag/304 dans un vrai navigateur.
 * Usage : node tests/sw-cache.mjs (options E2E_URL et CHROME_PATH).
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const URL_CARTE = process.env.E2E_URL || 'http://localhost:8080/';
const CHROME_PATH = process.env.CHROME_PATH
  || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const browser = await chromium.launch({
  ...(CHROME_PATH ? { executablePath: CHROME_PATH } : {}),
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'],
});

try {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  const erreursJS = [];
  const appelsLimitesExternes = [];
  page.on('pageerror', e => erreursJS.push(String(e)));
  page.on('request', r => {
    if (r.url().includes('geo.api.gouv.fr')) appelsLimitesExternes.push(r.url());
  });

  await page.goto(URL_CARTE, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForFunction(() => window.__carte && document.getElementById('liste-travaux')?.children.length > 0,
    null, { timeout: 45000 });
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 45000 });

  const resultat = await page.evaluate(async () => {
    const premier = await fetch('data/travaux.geojson', { cache: 'no-cache' });
    const etag = premier.headers.get('ETag');
    const second = await fetch('data/travaux.geojson', {
      cache: 'no-cache', headers: { 'If-None-Match': etag },
    });
    const corps = await second.text();
    return {
      controle: Boolean(navigator.serviceWorker.controller),
      caches: await caches.keys(),
      etag,
      statutConditionnel: second.status,
      octetsConditionnels: corps.length,
    };
  });

  assert.equal(resultat.controle, true);
  assert.ok(resultat.caches.includes('bayeux-v3'), `caches trouvés : ${resultat.caches.join(', ')}`);
  assert.ok(resultat.etag, 'ETag présent sur la réponse initiale');
  assert.equal(resultat.statutConditionnel, 304, 'le polling conditionnel doit recevoir un vrai 304');
  assert.equal(resultat.octetsConditionnels, 0, 'un 304 ne retélécharge pas le GeoJSON');
  assert.deepEqual(appelsLimitesExternes, [], 'les limites communales doivent être locales');
  assert.deepEqual(erreursJS, [], 'aucune erreur JavaScript');
  console.log('✅ Service worker, cache local et ETag/304 validés.');
  console.log(JSON.stringify({ ...resultat, appelsLimitesExternes }, null, 2));
  await context.close();
} finally {
  await browser.close();
}
