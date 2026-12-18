/* Mesure reproductible des performances MapLibre (sans seuil dépendant du matériel).
 * Usage : node tests/perf-map.mjs --label=baseline
 * Options : E2E_URL, CHROME_PATH, PERF_DPR (deviceScaleFactor, défaut 1).
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const RACINE = path.resolve(import.meta.dirname, '..');
const SHOTS = process.env.E2E_SHOTS || path.join(RACINE, 'verification');
const URL_CARTE = process.env.E2E_URL || 'http://localhost:8080/';
const CHROME_PATH = process.env.CHROME_PATH
  || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const labelArg = process.argv.find(a => a.startsWith('--label='));
const label = labelArg ? labelArg.slice(8) : 'mesure';
fs.mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({
  ...(CHROME_PATH ? { executablePath: CHROME_PATH } : {}),
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'],
});

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: Number(process.env.PERF_DPR || 1),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__perf = { longtasks: [], frames: [], recording: false };
    try {
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) window.__perf.longtasks.push({ start: e.startTime, duration: e.duration });
      }).observe({ entryTypes: ['longtask'] });
    } catch { /* PerformanceObserver longtask indisponible */ }
    let precedent = 0;
    const image = t => {
      if (window.__perf.recording) {
        if (precedent) window.__perf.frames.push(t - precedent);
        precedent = t;
      } else precedent = 0;
      requestAnimationFrame(image);
    };
    requestAnimationFrame(image);
  });

  const debut = Date.now();
  await page.goto(URL_CARTE, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForFunction(() => window.__carte && document.getElementById('liste-travaux')?.children.length > 0,
    null, { timeout: 45000 });
  const donneesPretesMs = Date.now() - debut;
  const idle = await page.waitForFunction(() => window.__carte.map.loaded(), null, { timeout: 20000 })
    .then(() => true).catch(() => false);
  const carteIdleMs = Date.now() - debut;

  const initial = await page.evaluate(() => {
    const map = window.__carte.map;
    const nav = performance.getEntriesByType('navigation')[0];
    const resources = performance.getEntriesByType('resource');
    const parType = {};
    for (const r of resources) {
      const type = r.initiatorType || 'autre';
      parType[type] ??= { count: 0, transferSize: 0, encodedBodySize: 0, duration: 0 };
      parType[type].count++;
      parType[type].transferSize += r.transferSize || 0;
      parType[type].encodedBodySize += r.encodedBodySize || 0;
      parType[type].duration += r.duration || 0;
    }
    const canvas = map.getCanvas();
    return {
      navigation: {
        responseEnd: nav?.responseEnd || 0,
        domContentLoaded: nav?.domContentLoadedEventEnd || 0,
        loadEventEnd: nav?.loadEventEnd || 0,
      },
      mapLoaded: map.loaded(),
      layers: map.getStyle().layers.length,
      sources: Object.keys(map.getStyle().sources).length,
      canvas: { width: canvas.width, height: canvas.height, pixels: canvas.width * canvas.height },
      heap: performance.memory ? {
        usedJSHeapSize: performance.memory.usedJSHeapSize,
        totalJSHeapSize: performance.memory.totalJSHeapSize,
      } : null,
      resources: {
        count: resources.length,
        transferSize: resources.reduce((s, r) => s + (r.transferSize || 0), 0),
        encodedBodySize: resources.reduce((s, r) => s + (r.encodedBodySize || 0), 0),
        parType,
      },
      longtasks: window.__perf.longtasks,
    };
  });

  await page.evaluate(() => {
    window.__perf.frames = [];
    window.__perf.recording = true;
    window.__carte.map.easeTo({
      center: [-0.699, 49.277], zoom: 15.4, pitch: 55, bearing: -20, duration: 2200,
    });
  });
  await page.waitForTimeout(2600);
  const frames = await page.evaluate(() => {
    window.__perf.recording = false;
    return window.__perf.frames;
  });
  const triees = [...frames].sort((a, b) => a - b);
  const moyenne = frames.length ? frames.reduce((s, x) => s + x, 0) / frames.length : 0;
  const fluidite = {
    frames: frames.length,
    fpsMoyen: moyenne ? 1000 / moyenne : 0,
    frameMoyenneMs: moyenne,
    frameP95Ms: triees.length ? triees[Math.floor((triees.length - 1) * 0.95)] : 0,
    framesOver50Ms: frames.filter(x => x > 50).length,
  };

  const resultat = { label, url: URL_CARTE, donneesPretesMs, carteIdleMs, idleAtteint: idle,
    initial, fluidite };
  const sortie = path.join(SHOTS, `perf-${label}.json`);
  fs.writeFileSync(sortie, JSON.stringify(resultat, null, 2));
  console.log(JSON.stringify({ label, donneesPretesMs, carteIdleMs, idleAtteint: idle,
    layers: initial.layers, canvas: initial.canvas, resources: initial.resources.count,
    transferSize: initial.resources.transferSize, heap: initial.heap?.usedJSHeapSize,
    longtasks: initial.longtasks.length, fluidite, sortie }, null, 2));
} finally {
  await browser.close();
}
