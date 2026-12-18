/* Vérification E2E réelle avec Playwright (Chrome système, headless).
 * Usage : node tests/e2e-playwright.mjs [--url=http://localhost:8080]
 * - Charge la carte dans un vrai navigateur (WebGL), capture console/pageerrors/requêtes
 * - Joue les interactions : focus, modale, recherche, calendrier, toggles, exports,
 *   restauration d'URL, viewport mobile
 * - Répète le chargement sur le site public GitHub Pages
 * - Sauvegarde des captures dans verification/ pour inspection visuelle
 * Code de sortie 1 si une assertion échoue ou si une erreur JS survient. */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const RACINE = path.resolve(import.meta.dirname, '..');
const SHOTS = process.env.E2E_SHOTS || path.join(RACINE, 'verification');
fs.mkdirSync(SHOTS, { recursive: true });

const argUrl = process.argv.find(a => a.startsWith('--url='));
const URL_LOCALE = process.env.E2E_URL || (argUrl ? argUrl.slice(6) : 'http://localhost:8080/');
const URL_PUBLIQUE = 'https://demaistos.github.io/carte-3d-bayeux-saint-vigor/';
const SKIP_PUBLIC = process.env.E2E_SKIP_PUBLIC === '1';
// Chrome système sous Windows ; dans le conteneur, Chromium embarqué par Playwright
const CHROME_PATH = process.env.CHROME_PATH
  || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);

const resultats = [];
const ok = (nom, detail = '') => { resultats.push({ nom, statut: 'OK', detail }); console.log(`  ✅ ${nom}${detail ? ' — ' + detail : ''}`); };
const ko = (nom, detail = '') => { resultats.push({ nom, statut: 'ÉCHEC', detail }); console.log(`  ❌ ${nom}${detail ? ' — ' + detail : ''}`); };
const info = (msg) => console.log(`  ℹ️ ${msg}`);

let echecs = 0;
function assert(nom, condition, detail = '') {
  if (condition) ok(nom, detail); else { ko(nom, detail); echecs++; }
}

const browser = await chromium.launch({
  ...(CHROME_PATH ? { executablePath: CHROME_PATH } : {}),
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'],
});

async function nouvelleSession() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    locale: 'fr-FR',
  });
  const page = await context.newPage();
  const journal = { pageerrors: [], consoleErreurs: [], requetesEchouees: [] };
  page.on('pageerror', e => journal.pageerrors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') journal.consoleErreurs.push(m.text()); });
  page.on('requestfailed', r => journal.requetesEchouees.push(`${r.url().slice(0, 110)} — ${r.failure()?.errorText}`));
  return { context, page, journal };
}

async function attendreDonnees(page, timeout = 45000) {
  await page.waitForFunction(() => {
    const ul = document.getElementById('liste-travaux');
    return ul && ul.children.length > 0;
  }, null, { timeout });
}

async function verifierJournal(journal, etiquette) {
  assert(`${etiquette} : aucune erreur JS (pageerror)`, journal.pageerrors.length === 0,
    journal.pageerrors.slice(0, 3).join(' | '));
  const bruit = /favicon|tiles\.openfreemap|arcgisonline|net::ERR_|ERR_INTERNET|ERR_NAME/i;
  const erreursReelles = journal.consoleErreurs.filter(e => !bruit.test(e));
  assert(`${etiquette} : pas d'erreur console applicative`, erreursReelles.length === 0,
    erreursReelles.slice(0, 3).join(' | '));
  if (journal.consoleErreurs.length !== erreursReelles.length) {
    info(`${etiquette} : ${journal.consoleErreurs.length - erreursReelles.length} erreur(s) console externe (tuiles/réseau) — voir détail`);
  }
  if (journal.requetesEchouees.length) {
    info(`${etiquette} : ${journal.requetesEchouees.length} requête(s) échouée(s) :`);
    journal.requetesEchouees.slice(0, 8).forEach(r => info('   ' + r));
  }
}

/* ================= Scénario A : site local, interactions complètes ================= */
console.log(`\n=== A. ${URL_LOCALE} — chargement et interactions ===`);
{
  const { context, page, journal } = await nouvelleSession();
  try {
    await page.goto(URL_LOCALE, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await attendreDonnees(page);
    ok('données chargées dans un vrai navigateur');

    const nbTravaux = await page.locator('#liste-travaux .carte-item').count();
    const compteur = await page.locator('#count-travaux').textContent();
    assert('liste travaux remplie et compteur cohérent', nbTravaux > 0 && Number(compteur) === nbTravaux,
      `${nbTravaux} items, compteur ${compteur}`);

    const canvas = page.locator('#map canvas').first();
    assert('canvas WebGL présent', await canvas.count() > 0);
    const box = await canvas.boundingBox();
    assert('canvas de taille réelle', box && box.width > 500 && box.height > 300,
      box ? `${Math.round(box.width)}×${Math.round(box.height)}` : 'null');

    await page.waitForTimeout(4000); // laisser les tuiles se rendre
    await page.screenshot({ path: path.join(SHOTS, '01-initial.png') });
    ok('capture 01-initial.png');

    // Date du jour sélectionnée PAR DÉFAUT (exigence utilisateur)
    const aujourdhui = await page.evaluate(() => {
      const d = new Date(); const p = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    });
    const dateState = await page.evaluate(() => window.__carte.state.date);
    assert('défaut : date du jour sélectionnée', dateState === aujourdhui, `${dateState} vs ${aujourdhui}`);
    const indic = await page.locator('#date-affichage').textContent();
    assert('défaut : indicateur de date visible dans l\'en-tête', indic.includes('aujourd'), indic);

    // Focus sur un élément de liste
    await page.locator('#liste-travaux .carte-item').first().click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(SHOTS, '02-focus.png') });
    ok('clic liste (focus + flyTo) sans erreur — capture 02-focus.png');

    // Modale fiche détaillée
    await page.locator('#liste-travaux .btn-fiche').first().click();
    await page.waitForTimeout(400);
    assert('modale ouverte', await page.locator('#modale').isVisible());
    await page.screenshot({ path: path.join(SHOTS, '03-modale.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert('modale fermée par Échap', !(await page.locator('#modale').isVisible()));

    // Recherche
    await page.fill('#recherche', 'marche');
    await page.waitForTimeout(600);
    assert('filtre actif affiché après recherche', await page.locator('#filtre-actif').isVisible());
    const nbRecherche = await page.locator('#liste-travaux .carte-item').count()
      + await page.locator('#liste-evenements .carte-item').count();
    info(`recherche « marche » : ${nbRecherche} résultat(s)`);
    await page.screenshot({ path: path.join(SHOTS, '04-recherche.png') });
    await page.fill('#recherche', '');
    await page.waitForTimeout(400);

    // Calendrier
    await page.locator('.tab[data-tab="calendrier"]').click();
    await page.waitForTimeout(400);
    const nbJours = await page.locator('#cal-grille .cal-jour:not(.vide)').count();
    assert('calendrier rendu', nbJours >= 28, `${nbJours} jours`);
    await page.screenshot({ path: path.join(SHOTS, '05-calendrier.png') });
    const selectionDefaut = await page.locator('.cal-jour.selectionne').allTextContents();
    assert('jour courant sélectionné dans le calendrier',
      selectionDefaut.length === 1 && Number(selectionDefaut[0]) === Number(aujourdhui.slice(8)),
      selectionDefaut.join(', '));

    // Une date d'un autre mois doit ouvrir le bon mois et surligner le bon jour.
    await page.evaluate(() => { location.hash = '#date=2026-11-15'; });
    await page.waitForTimeout(400);
    const syncNovembre = await page.evaluate(() => ({
      mois: window.__carte.state.calMois.getMonth(),
      annee: window.__carte.state.calMois.getFullYear(),
      selection: document.querySelector('.cal-jour.selectionne')?.textContent,
    }));
    assert('date URL : mois et jour synchronisés',
      syncNovembre.mois === 10 && syncNovembre.annee === 2026 && syncNovembre.selection === '15',
      JSON.stringify(syncNovembre));
    await page.locator('#btn-aujourdhui').click();
    await page.waitForTimeout(400);
    const syncAujourdhui = await page.evaluate(() => ({
      mois: window.__carte.state.calMois.getMonth(),
      selection: document.querySelector('.cal-jour.selectionne')?.textContent,
    }));
    assert('bouton Aujourd’hui : mois et jour resynchronisés',
      syncAujourdhui.mois === Number(aujourdhui.slice(5, 7)) - 1 && syncAujourdhui.selection === aujourdhui.slice(8),
      JSON.stringify(syncAujourdhui));

    // Toggles
    await page.locator('#toggle-satellite').check();
    await page.waitForTimeout(3500); // tuiles raster Esri
    await page.screenshot({ path: path.join(SHOTS, '06-satellite.png') });
    ok('mode satellite activé — capture 06-satellite.png');
    await page.locator('#toggle-satellite').uncheck();

    await page.locator('#toggle-sombre').check();
    await page.waitForTimeout(800);
    assert('mode sombre : classe body.sombre', await page.evaluate(() => document.body.classList.contains('sombre')));
    await page.screenshot({ path: path.join(SHOTS, '07-sombre.png') });
    await page.locator('#toggle-sombre').uncheck();

    await page.locator('#toggle-3d').uncheck();
    await page.waitForTimeout(600);
    const sans3d = await page.evaluate(() => {
      const map = window.__carte.map;
      return {
        opacite: map.getPaintProperty('building', 'fill-opacity'),
        batiments: map.queryRenderedFeatures({ layers: ['building'] }).length,
      };
    });
    assert('bâtiments 2D visibles quand la 3D est désactivée',
      sans3d.opacite === 1 && sans3d.batiments > 0, JSON.stringify(sans3d));
    await page.locator('#toggle-3d').check();
    await page.waitForTimeout(600);
    ok('toggle 3D off/on sans disparition des bâtiments');

    // Pendant un geste, les empreintes 2D doivent rester rendues ; à l'arrêt,
    // l'extrusion et le LOD d'origine doivent être restaurés.
    const lodInitial = await page.evaluate(() => window.__carte.map.getPaintProperty('building', 'fill-opacity'));
    await page.evaluate(() => {
      const map = window.__carte.map;
      window.__batimentsPendant = null;
      map.once('movestart', () => {
        window.__batimentsPendant = {
          opacite: map.getPaintProperty('building', 'fill-opacity'),
          batiments: map.queryRenderedFeatures({ layers: ['building'] }).length,
        };
      });
      map.panBy([160, 100], { duration: 1200 });
    });
    await page.waitForFunction(() => window.__batimentsPendant !== null, null, { timeout: 4000 });
    const pendant = await page.evaluate(() => window.__batimentsPendant);
    assert('bâtiments toujours visibles pendant le déplacement',
      pendant.opacite === 1 && pendant.batiments > 0, JSON.stringify(pendant));
    await page.screenshot({ path: path.join(SHOTS, '20-batiments-pendant.png') });
    await page.waitForFunction(() => !window.__carte.state.enMouvement, null, { timeout: 6000 });
    const apres = await page.evaluate(() => {
      const map = window.__carte.map;
      return {
        opacite: map.getPaintProperty('building', 'fill-opacity'),
        visibility3d: map.getLayoutProperty('building-3d', 'visibility'),
      };
    });
    assert('3D et LOD restaurés après le déplacement',
      apres.visibility3d === 'visible' && JSON.stringify(apres.opacite) === JSON.stringify(lodInitial),
      JSON.stringify(apres));
    await page.screenshot({ path: path.join(SHOTS, '21-batiments-apres.png') });

    // Exports (téléchargements réels) — section secondaire du nouveau menu
    if (!await page.locator('#options').evaluate(el => el.open)) {
      await page.locator('#options summary').click();
    }
    await page.screenshot({ path: path.join(SHOTS, '10-options.png') });
    for (const [id, nom] of [['export-csv', 'bayeux-export.csv'], ['export-ics', 'bayeux-export.ics'], ['export-geojson', 'bayeux-export.geojson']]) {
      try {
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: 8000 }),
          page.locator('#' + id).click(),
        ]);
        assert(`export ${nom}`, download.suggestedFilename() === nom, download.suggestedFilename());
      } catch (e) {
        assert(`export ${nom}`, false, String(e).slice(0, 120));
      }
    }
    try {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 8000 }),
        page.locator('#export-png').click(),
      ]);
      const fichier = await download.path();
      const png = fs.readFileSync(fichier);
      const signature = png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      assert('export PNG réel sans buffer permanent',
        download.suggestedFilename() === 'bayeux-carte.png' && signature && png.length > 20000,
        `${download.suggestedFilename()} — ${png.length} octets`);
    } catch (e) {
      assert('export PNG réel sans buffer permanent', false, String(e).slice(0, 120));
    }

    // « Tout afficher » puis rechargement → retour à la date du jour (le défaut
    // ne doit pas rester bloqué sur « toutes les dates » à cause de l'URL)
    await page.locator('#tout-afficher').click();
    await page.waitForTimeout(300);
    assert('mode « toutes les dates » explicité dans le calendrier',
      await page.locator('#cal-aucune-date').isVisible());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await attendreDonnees(page);
    const dateReload = await page.evaluate(() => window.__carte.state.date);
    assert('« Tout afficher » + rechargement → aujourd\'hui sélectionné', dateReload === aujourdhui, dateReload);

    // Bouton « Aujourd'hui » : depuis une autre date, retour au jour courant
    await page.evaluate(() => { location.hash = '#date=2026-12-25'; });
    await page.waitForTimeout(600);
    await page.locator('#btn-aujourdhui').click();
    await page.waitForTimeout(400);
    const dateBtn = await page.evaluate(() => window.__carte.state.date);
    assert('bouton « Aujourd\'hui » → date du jour', dateBtn === aujourdhui, dateBtn);

    // Restauration d'état depuis le hash — navigation complète (paramètre factice
    // pour éviter une navigation même-document qui ne recharge pas la page)
    await page.goto(URL_LOCALE + '?e2e=hash#date=2026-12-19&q=marche', { waitUntil: 'domcontentloaded' });
    await attendreDonnees(page);
    const valeurRecherche = await page.locator('#recherche').inputValue();
    assert('hash restauré au chargement : recherche = « marche »', valeurRecherche === 'marche', valeurRecherche);
    assert('hash restauré au chargement : filtre date affiché', (await page.locator('#filtre-actif').textContent()).includes('19'));

    // Hashchange sur page déjà ouverte (coller une URL partagée dans l'onglet)
    await page.evaluate(() => { location.hash = '#date=2026-12-12&q=saint'; });
    await page.waitForTimeout(800);
    const valeurHashchange = await page.locator('#recherche').inputValue();
    assert('hashchange à chaud : recherche = « saint »', valeurHashchange === 'saint', valeurHashchange);
    assert('hashchange à chaud : filtre date = 12 déc.',
      (await page.locator('#filtre-actif').textContent()).includes('12'));

    // Le panneau est aussi repliable sur desktop pour libérer la carte.
    await page.locator('#panel-toggle').click();
    await page.waitForTimeout(300);
    assert('panneau repliable sur desktop',
      await page.evaluate(() => document.body.classList.contains('panel-replie') && document.getElementById('panel').classList.contains('replie')));
    await page.screenshot({ path: path.join(SHOTS, '11-desktop-replie.png') });
    await page.locator('#panel-toggle').click();
    await page.waitForTimeout(300);

    // Mobile
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL_LOCALE, { waitUntil: 'domcontentloaded' });
    await attendreDonnees(page);
    assert('bouton ☰ visible en mobile', await page.locator('#panel-toggle').isVisible());
    await page.screenshot({ path: path.join(SHOTS, '08-mobile-open.png') });
    await page.locator('#panel-toggle').click();
    await page.waitForTimeout(400);
    assert('panneau repliable (classe replie)', await page.evaluate(() => document.getElementById('panel').classList.contains('replie')));
    await page.screenshot({ path: path.join(SHOTS, '08-mobile.png') });
    ok('capture 08-mobile.png');

    await verifierJournal(journal, 'local');
  } catch (e) {
    ko('scénario local', String(e).slice(0, 300));
    echecs++;
    await page.screenshot({ path: path.join(SHOTS, '99-erreur-local.png') }).catch(() => {});
    info('capture d\'erreur : 99-erreur-local.png');
    console.log('Journal :', JSON.stringify(journal, null, 1).slice(0, 2000));
  } finally {
    await context.close();
  }
}

/* ================= Scénario B : site public GitHub Pages ================= */
if (!SKIP_PUBLIC) {
console.log(`\n=== B. ${URL_PUBLIQUE} — site public ===`);
{
  const { context, page, journal } = await nouvelleSession();
  try {
    await page.goto(URL_PUBLIQUE, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await attendreDonnees(page, 60000);
    const nbTravaux = await page.locator('#liste-travaux .carte-item').count();
    const nbEvents = await page.locator('#liste-evenements .carte-item').count();
    assert('site public : données chargées', nbTravaux > 0, `${nbTravaux} travaux, ${nbEvents} événements`);
    await page.waitForTimeout(5000);
    await page.screenshot({ path: path.join(SHOTS, '09-public.png') });
    ok('capture 09-public.png');
    // Le service worker doit s'enregistrer en HTTPS
    const sw = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'absent';
      const reg = await navigator.serviceWorker.getRegistration();
      return reg ? 'enregistré' : 'absent';
    });
    assert('service worker enregistré (PWA)', sw === 'enregistré', sw);
    await verifierJournal(journal, 'public');
  } catch (e) {
    ko('scénario public', String(e).slice(0, 300));
    echecs++;
    await page.screenshot({ path: path.join(SHOTS, '99-erreur-public.png') }).catch(() => {});
    console.log('Journal :', JSON.stringify(journal, null, 1).slice(0, 2000));
  } finally {
    await context.close();
  }
}
} // fin du scénario public (si non skippé)

await browser.close();

/* ================= Rapport ================= */
const rapport = [
  `# Rapport de vérification Playwright — ${new Date().toISOString()}`,
  '',
  ...resultats.map(r => `- ${r.statut === 'OK' ? '✅' : '❌'} **${r.nom}**${r.detail ? ' — ' + r.detail : ''}`),
  '',
  `Résultat : ${resultats.filter(r => r.statut === 'OK').length} OK, ${echecs} échec(s).`,
].join('\n');
fs.writeFileSync(path.join(SHOTS, 'rapport.md'), rapport);
console.log(`\n${echecs === 0 ? '✅ TOUT EST VERT' : `❌ ${echecs} ÉCHEC(S)`} — rapport : verification/rapport.md`);
process.exit(echecs === 0 ? 0 : 1);
