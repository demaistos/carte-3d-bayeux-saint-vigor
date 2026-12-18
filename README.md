# Carte 3D — Bayeux & Saint-Vigor-le-Grand

Carte web 3D (style GPS sobre) des communes de **Bayeux** et **Saint-Vigor-le-Grand**,
avec affichage en temps réel des **travaux** (rues fermées, circulation aménagée,
chantiers) et des **événements** (concerts, marchés, expositions).

**🌐 Version publique : https://demaistos.github.io/carte-3d-bayeux-saint-vigor/**
(déployée automatiquement depuis la branche `demaistos/scallop` via GitHub Pages)

## Lancer la carte en local

```bash
node server.js
# puis ouvrir http://localhost:8080
```

Le serveur statique (zéro dépendance) sert les fichiers avec **ETag** :
le navigateur ne retélécharge que ce qui a changé (réponses 304).

## Version conteneur (tout-en-un : app + données + tests + Chromium)

```bash
docker compose up -d --build     # build + démarrage
# → carte sur http://localhost:8090

docker compose exec carte npm test           # unitaires + smoke + validation GeoJSON
docker compose exec carte npm run test:e2e   # E2E Playwright dans le conteneur
                                             # (Chromium embarqué, captures → ./verification)
```

Équivalent sans compose : `docker build -t carte-bayeux .` puis
`docker run -d -p 8090:8080 --name carte-bayeux carte-bayeux`.
L'image (`Dockerfile`, base `node:22-bookworm`) contient l'application, les
données, les scripts et Playwright avec son Chromium — les tests tournent
donc entièrement dans le conteneur.

## Fonctionnement du temps réel

La page interroge `data/travaux.geojson` et `data/evenements.geojson` toutes les
**5 secondes**, avec requêtes conditionnelles (ETag/304) et **pause automatique
quand l'onglet est caché**. Un bandeau d'avertissement apparaît si le
rafraîchissement échoue (données potentiellement anciennes). La date du jour est
recalculée à chaque cycle (pas de bug après minuit).

## Fonctionnalités

- **Surlignage fidèle au zonage** : propriété `etendue` — `voie` (rue entière
  repeinte via les tracés OSM `transportation_name`), `tronçon` (segment LineString
  exact), `adresse` (point uniquement). Couleur selon `circulation` :
  🔴 fermée (2 sens) · 🟠 sens unique · 🟡 maintenue aménagée · ⚪ info.
  En cas de travaux multiples sur une rue, le plus restrictif l'emporte
  (popup et couleur cohérents).
- **Modèle de dates riche** : `debut`/`fin`, `dates[]` (jours explicites),
  `exceptions[]` (jours exclus, ex. son et lumière sauf 24/25/31 déc. et 1er janv.),
  `horaires`, `recurrence`, `sens`.
- **Calendrier** filtrable par date, avec mois synchronisé sur la date de l'URL
  et le bouton « Aujourd’hui » ; le mode « toutes les dates » est explicité.
  **Recherche** insensible aux accents et à la casse (multi-mots = ET), **focus**
  sur un élément au clic.
- **Exports intégrés** de la vue courante : 📤 GeoJSON · 📊 CSV (Excel) ·
  📅 iCal (.ics) · 🖼️ PNG.
- **URL partageable** : date, recherche, focus et couches sont encodés dans le
  hash (`#date=2026-12-19&q=marche&satellite=1`).
- **🔔 Notifications** navigateur quand un nouveau travaux/événement apparaît.
- **🌙 Mode sombre** (UI sombre + filtre CSS sur le canvas vectoriel, préservé en
  mode satellite) et **🛰️ mode satellite** (imagerie Esri + bâtiments 3D).
- **Fiche détaillée** (modale ⓘ) : description, voies, étendue, réf. d'arrêté.
- **PWA** : manifest + service worker v5 (statique revalidé en arrière-plan,
  données en réseau d'abord avec repli hors-ligne, vraies réponses ETag/304
  préservées) → installable et consultable hors-ligne.
- **Accessibilité** : libellés ARIA, navigation clavier (listes, calendrier,
  modale, Échap), focus visible, `aria-live` sur les mises à jour.
- **Menu intégré v2** : panneau repliable sur desktop et mobile, couches
  rapides, options/exports dans une section dépliante et date flottante toujours
  visible. Sur mobile, le panneau devient une bottom-sheet.
- **Rendu adaptatif** : ratio de pixels plafonné, empreintes 2D toujours
  visibles pendant les gestes ou quand la 3D est coupée, extrusion et labels
  restaurés à l'arrêt, export PNG à la demande, recherche temporisée et
  calendrier construit seulement lorsqu'il est visible.
- **Monuments 3D détaillés** : cathédrale Notre-Dame reconstruite partie par partie
  depuis OSM (nef 22 m, tours 60 m, flèche 76,5 m), extrusion générique masquée
  dessous. LOD : fondu des extrusions entre z14 et z15.

## Structure du projet

```
index.html              interface (contrôles, onglets, modale)
css/style.css           styles (dont mode sombre et responsive)
js/app.js               câblage carte + DOM (module ES)
js/maplibre-loader.js   charge MapLibre v6 (ESM) en global
js/lib/commun.js        logique pure : filtres, échappement HTML, expressions
                        MapLibre, exports CSV/iCal, état URL — testée unitairement
js/style-clair.js       style généré ( Positron + adaptations) — via build-style.mjs
scripts/build-style.mjs générateur du style (positron → style Bayeux)
vendor/maplibre/        MapLibre GL JS 6.22 local (.mjs + worker + css)
data/travaux.geojson    travaux (36 features, sources officielles)
data/evenements.geojson événements (exporté automatiquement, voir ci-dessous)
data/monuments.geojson  cathédrale 3D + polygone « masque »
data/communes.geojson   limites communales locales (14 Ko, sans appel au démarrage)
data/osm-voies.geojson  cache local des routes OSM pour les audits hors ligne
data/archive/           archives datées (node scripts/archive-data.mjs)
server.js               serveur statique local avec ETag
sw.js, manifest.webmanifest, icon.svg   PWA
scripts/validate-data.mjs   validation des GeoJSON (local + CI)
scripts/build-osm-cache.mjs conversion de l'extrait OSM brut en cache GeoJSON local
scripts/lib/osm-local.mjs   lectures/recherches OSM locales, sans réseau
scripts/export-evenements.mjs  export auto depuis l'agenda bayeux.fr
scripts/archive-data.mjs       archive datée des données
tests/commun.test.mjs   18 tests unitaires (node --test)
tests/smoke-app.mjs     test de fumée : le vrai app.js exécuté dans Node
                        (stubs DOM/MapLibre) — pipeline données → rendu
tests/e2e-playwright.mjs  E2E réel Chrome headless (interactions, exports,
                        mobile, site public) — captures dans verification/
tests/perf-map.mjs      mesures chargement/ressources/fluidité avant-après
tests/sw-cache.mjs      vérifie le service worker, les contours locaux et les 304
package.json            type module + scripts npm (start, test, test:e2e…)
.github/workflows/      CI validation + export hebdo des événements
```

## Tests et validation

```bash
npm test               # 18 tests unitaires + test de fumée (stubs) + validation GeoJSON
npm run test:e2e       # vérification E2E réelle avec Playwright (Chrome headless WebGL)
npm run validate       # validation des GeoJSON seule
node tests/shot-saint-jean.mjs  # tracé OSM rouge + extrémités, captures Playwright
node tests/perf-map.mjs --label=mesure  # chargement, ressources et fluidité
node tests/sw-cache.mjs          # cache PWA, contours locaux et vrais 304
```

- **`tests/commun.test.mjs`** : 18 tests unitaires de la logique pure.
- **`tests/smoke-app.mjs`** : le vrai `app.js` exécuté dans Node (stubs DOM/MapLibre).
- **`tests/e2e-playwright.mjs`** : vrai navigateur Chrome (headless, WebGL) —
  chargement des données, canvas, focus/flyTo, modale (ouverture + Échap),
  recherche, calendrier, toggles satellite/sombre/3D, **téléchargements réels**
  CSV/iCal/GeoJSON/PNG, menu repliable desktop, restauration d'URL au chargement
  **et hashchange à chaud**, viewport mobile (bottom-sheet), puis répétition sur le **site
  public GitHub Pages** (dont enregistrement du service worker). Capture des
  `pageerror`, erreurs console et requêtes échouées ; captures d'écran dans
  `verification/` (gitignoré) + `verification/rapport.md`. Nécessite Chrome
  installé (`C:/Program Files/Google/Chrome/Application/chrome.exe`) et le
  serveur local lancé (`npm start`). Ce E2E a déjà trouvé un vrai bug : les
  étiquettes travaux/événements sans `text-font` réclamaient la police par
  défaut absente d'OpenFreeMap (404 glyphes → étiquettes invisibles).
- **`tests/shot-saint-jean.mjs`** : vérifie que la rue Saint-Jean est repeinte
  en rouge sur les géométries OSM, sans ancien segment approximatif, et que ses
  deux extrémités sont présentes à moins de 2 m près. Quatre captures dans
  `verification/` (vue d'ensemble, détail et deux extrémités).
- **`tests/perf-map.mjs`** : mesure le temps avant données/idle, les ressources,
  le tas JS, les tâches longues et les frames pendant une animation. Écrit
  `verification/perf-<label>.json` ; les seuils dépendent du matériel.
- **`tests/sw-cache.mjs`** : vérifie dans Chrome que le service worker contrôle
  la page, que `bayeux-v5` est actif, qu'une requête conditionnelle reçoit un
  vrai 304 sans corps et qu'aucun appel à geo.api.gouv.fr n'est fait.

### Performances mesurées

Comparaison avec le même scénario `tests/perf-map.mjs`, en Chromium headless
avec rendu logiciel SwiftShader, viewport 1440×900 et DPR 1 :

| Indicateur | Avant | Après |
|---|---:|---:|
| Données prêtes | 4,37 s | **1,56 s** |
| Carte idle | 6,89 s | **2,24 s** |
| Fluidité pendant l'animation | 11,9 fps | **18,8 fps** |
| Tâches longues initiales | 7 | **5** |

Ces chiffres mesurent ce poste de test logiciel, pas une garantie sur tout
matériel, et correspondent à l'optimisation initiale. Le correctif ultérieur qui
garde les empreintes 2D visibles pendant les gestes privilégie volontairement la
visibilité des bâtiments et peut réduire le fps mesuré. Les optimisations
principales sont : données affichées avant le décor
non critique, contours communaux locaux, buffer WebGL non conservé, couches
coûteuses allégées pendant les gestes, ETag/304 préservés par le service worker,
et DOM du calendrier/recherche allégé. Les mesures sont dans
`verification/perf-baseline.json` et `verification/perf-final.json` (dossier
gitignoré).

### Cache OSM local pour les audits

`data/osm-voies.geojson` est une copie locale des routes OSM couvrant Bayeux,
Saint-Vigor-le-Grand et leurs abords. Le nombre de routes, la base OSM et
l'emprise sont indiqués dans ses métadonnées. Licence : ODbL 1.0,
© OpenStreetMap contributors.

```bash
npm run audit:voies          # audit 100 % local : ni Chrome, ni réseau
npm run analyse:saint-jean   # géométries Saint-Jean depuis le cache local
npm run audit:voies:tuiles   # option en ligne explicite : compare aux tuiles
npm run cache:osm            # reconstruit le GeoJSON depuis l'extrait brut local
```

L'extrait brut `data/osm-raw/highways.overpass.json` est conservé localement
mais ignoré par Git et Docker. **Aucun script ne le télécharge automatiquement** :
pour rafraîchir la base, remplacer manuellement cet extrait puis lancer
`npm run cache:osm`.

Ce cache supprime les appels externes des **audits et recherches de géométries**.
L'affichage de la carte utilise encore OpenFreeMap (tuiles, glyphes, sprites)
et Esri en mode satellite : la carte n'est donc pas encore entièrement hors
ligne. Les limites communales sont en revanche locales dans
`data/communes.geojson`.

La **CI GitHub Actions** joue tests unitaires + smoke + validation à chaque push
(`.github/workflows/validation.yml`).

## Export automatique des événements

`node scripts/export-evenements.mjs` lit l'**agenda officiel bayeux.fr**, fusionne
les plages de dates (coupées sur 3 lignes HTML), rafraîchit les dates des fiches
existantes via une table de correspondance titre → id (avec désambiguïsation par
lieu), conserve les fiches en cours absentes de l'agenda, et liste les événements
non cartographiés dans `data/export-rapport.txt` **pour revue humaine** — aucune
coordonnée n'est inventée. Si l'agenda est inaccessible, le fichier n'est pas touché.
Planifié **chaque lundi 6h UTC** par `.github/workflows/export-evenements.yml`
(avec validation + commit automatique si changement).

## Sources des données

- **Travaux** : arrêtés municipaux de Bayeux (bayeux.fr/fr/arretes-municipaux),
  actualités Ville de Bayeux, mairie de Saint-Vigor-le-Grand, Département du
  Calvados. Références AM dans le champ `ref`.
- **Événements** : agenda officiel bayeux.fr (fiches consultées une par une),
  les7lieux.fr, Bayeux Bessin Tourisme. Export du 17/12/2026 : marché de Noël
  (place de la Liberté), éclairage cathédrale, concert Eton College, Galopades,
  Café Geek, feu d'artifice (bd d'Eindhoven), son et lumière « Cathédrale de
  Guillaume », expositions « De lin et de laine » et « Si l'abri de ta nuit… ».
- **Géolocalisation** : OpenStreetMap, avec copie locale dans
  `data/osm-voies.geojson` pour vérifier les noms et tracés sans appel externe
  (© OpenStreetMap contributors, ODbL 1.0).
- **Limites communales** : copie locale `data/communes.geojson` issue de
  geo.api.gouv.fr (codes INSEE 14047 et 14663), sans appel externe au démarrage.

## Technique

- **MapLibre GL JS 6.22** vendorisé en local (build ESM + worker séparé,
  chargés via `js/maplibre-loader.js`) + tuiles vectorielles **OpenFreeMap**
  (© OpenStreetMap, schéma OpenMapTiles) — même génération technique que les
  grandes cartes pro (bienici utilise aussi MapLibre v6 + tuiles OpenMapTiles).
- **Style professionnel** généré par `scripts/build-style.mjs` à partir du
  style libre OpenFreeMap « Positron » : hiérarchie routière complète avec
  panneaux de routes (D 613…), **noms de rues écrits le long des routes**,
  parcs verts, bâtiments gris définis + extrusion 3D (LOD z14→15), eau bleue,
  **icônes POI** (parkings, restaurants, pharmacies… via sprite), labels de
  lieux. Adaptations Bayeux dans le script (couleurs, 3D, satellite, POI).
  Pour modifier le style : éditer `scripts/build-style.mjs` puis
  `node scripts/build-style.mjs` (ne pas éditer `js/style-clair.js` à la main).
- Attribution OSM/ODbL affichée en permanence (control MapLibre activé).

### Sources 3D de qualité (recherche 2026)

| Source | Qualité | Conditions |
|---|---|---|
| Apple MapKit JS (vraie vue 3D Apple Maps) | identique à Apple Maps | jeton Apple Developer |
| Google Photorealistic 3D Tiles | meilleure du marché | clé API Google Cloud |
| Cesium ion | très bonne | compte + crédits |
| Esri World Imagery (satellite) | ✅ utilisée (mode 🛰️) | gratuit |
| AWS Terrain Tiles (relief) | testé puis retiré (artefacts) | gratuit |

## Limites connues / pistes restantes

- **Mode sombre v1** : filtre CSS sur le canvas (pas un style vectoriel sombre
  complet) ; désactivé automatiquement en mode satellite.
- **Découpe en modules** : la logique pure est extraite et testée
  (`js/lib/commun.js`), mais `app.js` reste un fichier unique de câblage.
  La vérification E2E Playwright permet désormais de la découper sans risque
  (chaque étape revérifiable dans un vrai navigateur).
- **Tronçons précis** : seuls les tronçons dont la géométrie exacte est connue
  sont en `etendue: "tronçon"` ; affiner les autres nécessite les plans des
  arrêtés (PDF mairie).
- **Flèches de sens unique** : la propriété `sens` est affichée en popup, mais
  pas encore de flèches directionnelles sur les rues.
- **Itinéraire évitant les travaux** : non implémenté (nécessite un moteur de
  routage avec profil personnalisé).
- Les événements de l'agenda sans fiche courbe sont listés dans
  `data/export-rapport.txt` en attente de géolocalisation humaine.
