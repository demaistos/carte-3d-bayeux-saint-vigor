/* Diagnostic ponctuel : liste les réponses HTTP >= 400 avec leur URL. */
import { chromium } from 'playwright-core';
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'],
});
const page = await browser.newPage();
page.on('response', r => { if (r.status() >= 400) console.log(r.status(), r.url()); });
page.on('requestfailed', r => console.log('ÉCHEC', r.url(), r.failure()?.errorText));
await page.goto('http://localhost:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.getElementById('liste-travaux')?.children.length > 0, null, { timeout: 45000 });
await page.waitForTimeout(6000);
console.log('--- terminus diagnostic ---');
await browser.close();
