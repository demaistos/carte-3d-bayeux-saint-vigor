# Carte 3D — Bayeux & Saint-Vigor-le-Grand

Carte web 3D (style Google Maps) des communes de **Bayeux** et **Saint-Vigor-le-Grand**,
avec affichage en temps réel :

- 🚧 **Travaux** : rues fermées, circulation partielle, chantiers (lignes rouges sur les rues, points sur les places)
- 🎭 **Événements culturels** : concerts, marchés, expositions (points violets)

## Lancer la carte

```bash
node server.js
# puis ouvrir http://localhost:8080
```

Ou avec n'importe quel serveur statique (`python -m http.server`, `npx serve`, etc.).

## Fonctionnement du temps réel

La page interroge toutes les **5 secondes** :

- `data/travaux.geojson`
- `data/evenements.geojson`

Dès qu'un fichier est modifié (édition manuelle ou branchement sur une API de la mairie / de la région Normandie), la carte et le panneau latéral se mettent à jour toutes seules. Le serveur envoie `Cache-Control: no-store` et le front ajoute un paramètre anti-cache à chaque requête.

## Mettre à jour les données

Éditer simplement les fichiers GeoJSON :

| Fichier | Contenu |
|---|---|
| `data/travaux.geojson` | Travaux : `LineString` pour une rue, `Point` pour une place/chantier. Propriétés : `id`, `titre`, `statut` (`fermee` / `partielle` / `info`), **`circulation`** (`fermee` = fermée deux sens · `sens_unique` = un seul sens accessible · `partielle` = circulation maintenue aménagée · `info` = sans impact), `description`, `lieu`, `debut`, `fin` (ISO), `rayon` (m). Les rues sont repeintes selon `circulation` : rouge / orange / jaune / gris (voir légende dans le panneau) |
| `data/evenements.geojson` | Événements : `Point`. Propriétés : `id`, `titre`, `description`, `lieu`, `horaires`, `debut`, `fin`, `rayon` |

Les travaux et événements fournis sont issus de sources officielles (voir champ `sources` dans `travaux.geojson`) : mairie de Saint-Vigor-le-Grand (actualités infos-travaux et manifestations, nov. 2026 — **la commune ne publie pas de page dédiée aux arrêtés municipaux** : vérifié sur saintvigorlegrand.fr, les arrêtés préfectoraux y sont seulement relayés en actualités), Ville de Bayeux (actualités du 25–26/11/2026), Bayeux Intercom, Département du Calvados, et **l'ensemble des arrêtés municipaux de Bayeux** (https://www.bayeux.fr/fr/arretes-municipaux) : 27 arrêtés analysés et cartographiés (travaux de voirie, déménagements, piétonisation rue Saint-Jean, stationnements interdits, zone 30, mesures de circulation CIRCET, dispositions Noël) avec leur référence AM, leurs dates exactes et la rue surlignée en rouge. Événements : export refait le 17/12/2026 depuis l'**agenda officiel de bayeux.fr** (fiches agenda consultées une par une) — marché de Noël (11–23/12, place de la Liberté / arbre de la Liberté, géolocalisé via OSM), lancement de l'éclairage permanent de la cathédrale (17/12, 19h45), concert du chœur d'Eton College (18/12, 17h, cathédrale), Galopades de Noël (18/12, départs 18h30–20h, parvis de l'Hôtel de Ville), Café Geek spécial Noël (18/12, 19h, médiathèque Les 7 Lieux), feu d'artifice du Millénaire (19/12, 20h30, boulevard d'Eindhoven / site de la Grenouillère), son et lumière « La Cathédrale de Guillaume : Au fil du temps » (19/12–02/01, en boucle 18h–21h sauf 24, 25, 31/12 et 01/01), expositions « De lin et de laine » (Hôtel du Doyen, 11 rue Lambert-Leforestier, 17/12/2026–19/09/2027) et « Si l'abri de ta nuit est peu sûr » (Le Radar, 24 rue des Cuisiniers, jusqu'au 03/01/2027). Aucun événement à venir publié pour Saint-Vigor-le-Grand à cette date (les précédents — marché de Noël MDJ 06/12, visite du clocher et concert Téléthon 29/11 — sont expirés et ont été retirés). **Coordonnées géocodées via Nominatim (OpenStreetMap)**.

## Fonctionnalités interactives

- **Surbrillance ciblée** : la **rue elle-même est repeinte en rouge** (couche `travaux-voies` sur les tracés OSM `transportation_name`, filtrée par le nom de la voie — aucun trait superposé) ; les places concernées gardent un **disque translucide de `rayon` mètres**. Idem pour les événements : disque violet sur toute la place (ex. place Charles de Gaulle). Un clic sur une ligne de la liste isole cet élément (les autres s'estompent) et la caméra vole dessus. Les voies à surligner sont listées dans la propriété `voies` de chaque travaux.
- **Calendrier** (onglet 📅) : mois en cours avec pastilles rouge/violet selon les travaux/événements actifs chaque jour. Cliquer un jour filtre la carte et les listes à cette date ; « Tout afficher » réinitialise.
- **Recherche** : taper une rue / place / événement filtre instantanément la carte, les listes et le calendrier (ex. « saint-martin »).
- **Fluidité** : `renderWorldCopies` désactivé, re-rendu évité quand les données n'ont pas changé entre deux polls.
- Chaque entité a des propriétés `debut`, `fin` (ISO), `rayon` (mètres) et `id` dans les GeoJSON.

## Technique

- **Carte découpée sur les deux communes** : les contours officiels (API geo.api.gouv.fr, codes INSEE 14047 et 14663) servent à découper la carte elle-même — tout l'extérieur est recouvert d'un aplat blanc uni (aucun gris, aucun effet), seules Bayeux et Saint-Vigor-le-Grand restent visibles, avec un fin liseré de limite
- **Style graphique sobre "GPS"** (`js/style-clair.js`) : monochrome gris/blanc, sans verdure ni arbres — fond gris clair, bâtiments gris clair extrudés en 3D, routes blanches à liseré gris, eau bleu-gris discret ; seuls les travaux (rouge) et événements (violet) ressortent en couleur. Bascule possible en imagerie satellite (bouton 🛰️)
- **Rendu 100 % vectoriel** (tuiles vectorielles + glyphes vectoriels, aucune image raster) : netteté type SVG à tous les zooms, overzoom possible jusqu'au zoom 19, `antialias` activé pour des arêtes de bâtiments lissées
- **MapLibre GL JS** (CDN) + tuiles vectorielles libres **OpenFreeMap** (données © OpenStreetMap)
- Bâtiments en **3D** par extrusion (`fill-extrusion`) à partir des hauteurs OSM, avec bascule 2D/3D
- **Monuments en 3D détaillée** : la cathédrale Notre-Dame de Bayeux est reconstruite partie par partie à partir des données OSM (`data/monuments.geojson`) — nef (22 m), deux tours de façade (60 m), tour de la croisée (60 m) et flèche (76,5 m) — et l'extrusion OSM générique est masquée dessous
- **Mode 🛰️ Satellite hybride** (bouton dans le panneau, façon vue 3D Apple Maps) : imagerie Esri World Imagery gratuite + bâtiments 3D extrudés ; les aplats de couleur (sol, parcs, eau) s'estompent automatiquement. Le mode vecteur par défaut reste plat et net (pas de relief DEM : rendu instable avec MapLibre 4.x)
- **Dégradé de hauteur** sur les extrusions (blanc → gris selon `render_height`) pour mieux lire les volumes

## Sources 3D de qualité (recherche 2026)

| Source | Qualité | Conditions |
|---|---|---|
| Apple MapKit JS (vraie vue 3D Apple Maps) | identique à Apple Maps | jeton Apple Developer (inscription gratuite) |
| Google Photorealistic 3D Tiles (maillage photogrammétrie, rendu MapLibre via Map Tiles API) | meilleure du marché | clé API Google Cloud ; 1000 requêtes/mois gratuites puis ~6 $/1000 |
| Cesium ion (basemap 3D + relief) | très bonne | compte + crédits (free tier) |
| Esri World Imagery (satellite) | ✅ utilisée ici (mode 🛰️ hybride) | gratuit |
| AWS Terrain Tiles (relief, terrarium) | testé mais retiré (artefacts de rendu) | gratuit |
| Overture Maps | pas de thème `buildings_3d` (vérifié en 2026-11) | gratuit, 2D seulement |
- Coordonnées des lieux réels (cathédrale, Tapisserie, place de Gaulle, D13 de Saint-Vigor, etc. — approximatives, à affiner au besoin)
