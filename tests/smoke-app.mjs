/* Test de fumée de js/app.js dans Node (stubs DOM + MapLibre + fetch).
 * Exécute le VRAI code de l'application : init, chargement des couches,
 * polling, filtres. Vérifie le pipeline données → filtre des voies, y compris
 * la restauration d'état depuis le hash de l'URL.
 * Usage : node tests/smoke-app.mjs */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const RACINE = path.resolve(import.meta.dirname, '..');

/* ---------- Stubs ---------- */
function faireElement(id = '') {
  const el = {
    id, children: [], style: {}, dataset: {}, value: '', checked: false,
    textContent: '', innerHTML: '', className: '', tabIndex: 0, attrs: {},
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, f) { if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else if (f) this._s.add(c); else this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
    listeners: {},
    addEventListener(t, cb) { (this.listeners[t] ||= []).push(cb); },
    appendChild(c) { this.children.push(c); return c; },
    remove() {},
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    focus() {},
  };
  return el;
}

function reinitialiserMonde(hash = '') {
  const elements = new Map();
  const documentStub = {
    hidden: false,
    body: faireElement('body'),
    listeners: {},
    getElementById(id) { if (!elements.has(id)) elements.set(id, faireElement(id)); return elements.get(id); },
    createElement(tag) { return faireElement(tag); },
    addEventListener(t, cb) { (this.listeners[t] ||= []).push(cb); },
    querySelectorAll(sel) {
      if (sel !== '.tab') return [];
      return ['travaux', 'evenements', 'calendrier'].map(t => { const e = faireElement('tab-' + t); e.dataset.tab = t; return e; });
    },
  };
  const appels = { addLayer: [], setFilter: [], setPaintProperty: [], addSource: [], mapOptions: null };
  const handlers = {};
  class MapStub {
    constructor(opts) { appels.mapOptions = opts; this.opts = opts; this.sources = {}; this.layers = {}; }
    on(...args) {
      const cb = args[args.length - 1];
      const key = args.length === 2 ? args[0] : args[1] + ':' + args[0];
      (handlers[key] ||= []).push(cb);
    }
    addControl() {}
    jumpTo() {} flyTo() {} easeTo() {} triggerRepaint() {}
    addSource(id) { appels.addSource.push(id); this.sources[id] = { setData() {} }; }
    getSource(id) { return this.sources[id]; }
    addLayer(l) { appels.addLayer.push(l.id); this.layers[l.id] = l; }
    getLayer(id) { return this.layers[id] || this.opts.style?.layers?.find(l => l.id === id); }
    setFilter(id, f) { appels.setFilter.push([id, f]); }
    setPaintProperty(id, k, v) {
      appels.setPaintProperty.push([id, k, v]);
      const layer = this.getLayer(id);
      if (layer) { layer.paint ??= {}; layer.paint[k] = v; }
    }
    getPaintProperty(id, k) { return this.getLayer(id)?.paint?.[k]; }
    setLayoutProperty() {}
    getCanvas() { return { style: {}, toDataURL: () => 'data:image/png;base64,x' }; }
  }
  class PopupStub {
    setLngLat() { return this; }
    setHTML(h) { this.html = h; return this; }
    addTo() { return this; }
  }
  const reponseJSON = (data, etag = null) => ({
    status: 200, ok: true,
    headers: { get: (k) => (k === 'ETag' ? etag : null) },
    json: async () => data,
  });
  const fetchStub = async (url) => {
    const u = String(url);
    for (const f of ['travaux', 'evenements', 'monuments', 'communes']) {
      if (u.includes(`data/${f}.geojson`)) {
        return reponseJSON(JSON.parse(fs.readFileSync(path.join(RACINE, 'data', `${f}.geojson`), 'utf8')), `"${f}-etag"`);
      }
    }
    throw new Error('fetch inattendu : ' + u);
  };

  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
  globalThis.document = documentStub;
  globalThis.window = { addEventListener() {}, devicePixelRatio: 1 };
  globalThis.location = { hash, pathname: '/', protocol: 'http:', hostname: 'localhost' };
  globalThis.history = { replaceState() {} };
  globalThis.maplibregl = { Map: MapStub, Popup: PopupStub, NavigationControl: class {}, ScaleControl: class {} };
  globalThis.fetch = fetchStub;
  globalThis.setInterval = () => 0; // pas de vraie boucle dans le test
  globalThis.clearInterval = () => {};
  return { elements, appels, handlers, documentStub };
}

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };

/* ---------- Scénario 1 : date figée au 17/12/2026 via l'URL ---------- */
{
  const monde = reinitialiserMonde('#date=2026-12-17');
  await import('../js/style-clair.js'); // effets de bord : window.STYLE_CLAIR
  await import('../js/app.js?scenario=1');
  assert.ok(monde.handlers.load, 'le handler load est enregistré');
  for (const cb of monde.handlers.load) await cb();
  await flush();

  const couches = monde.appels.addLayer;
  for (const id of ['travaux-voies', 'travaux-segments', 'travaux-disques', 'travaux-points',
    'travaux-labels', 'evenements-disques', 'evenements-points', 'evenements-labels',
    'monuments-3d', 'decoupe-hors-zone', 'contours-communes-ligne']) {
    assert.ok(couches.includes(id), `couche ${id} ajoutée`);
  }

  assert.equal(monde.appels.mapOptions.preserveDrawingBuffer, false, 'buffer WebGL non conservé en permanence');
  assert.equal(monde.appels.mapOptions.fadeDuration, 0, 'fondu des tuiles désactivé');
  assert.equal(monde.appels.mapOptions.pixelRatio, 1, 'ratio de pixels plafonné');
  assert.ok(monde.appels.mapOptions.maxTileCacheSize <= 256, 'cache de tuiles borné');

  const map = window.__carte.map;
  const lodInitial = map.getPaintProperty('building', 'fill-opacity');
  assert.ok(Array.isArray(lodInitial), 'LOD 2D/3D initial capturé');
  for (const cb of monde.handlers.movestart || []) cb();
  assert.equal(map.getPaintProperty('building', 'fill-opacity'), 1, 'empreintes 2D visibles pendant le geste');
  for (const cb of monde.handlers.moveend || []) cb();
  assert.deepEqual(map.getPaintProperty('building', 'fill-opacity'), lodInitial, 'LOD restauré après le geste');
  const toggle3d = monde.elements.get('toggle-3d').listeners.change?.[0];
  toggle3d({ target: { checked: false } });
  assert.equal(map.getPaintProperty('building', 'fill-opacity'), 1, 'empreintes 2D visibles quand la 3D est coupée');
  toggle3d({ target: { checked: true } });
  assert.deepEqual(map.getPaintProperty('building', 'fill-opacity'), lodInitial, 'LOD restauré quand la 3D est réactivée');

  const filtreVoies = monde.appels.setFilter.find(([id]) => id === 'travaux-voies');
  assert.ok(filtreVoies, 'filtre des voies appliqué');
  const filtreJSON = JSON.stringify(filtreVoies[1]);
  assert.ok(filtreJSON.includes('Rue Léonard-Lambert Leforestier'),
    't9 (marché de Noël, actif le 17/12) surligne la rue Leforestier');
  assert.ok(!filtreJSON.includes('Rue Saint-Malo'),
    't7 (rue Saint-Malo, active seulement les 12/13/19/20) est bien exclue le 17/12');

  const nbTravaux = Number(monde.elements.get('count-travaux').textContent);
  assert.ok(nbTravaux > 0, `des travaux sont listés (${nbTravaux})`);
  assert.ok(monde.elements.get('liste-travaux').children.length > 0, 'la liste travaux est remplie');
  assert.ok(monde.elements.get('maj').textContent !== '—', 'horodatage mis à jour');
  console.log(`✅ Scénario 1 (17/12) : ${couches.length} couches, ${nbTravaux} travaux listés, filtre voies correct.`);
}

/* ---------- Scénario 2 : hash avec date + recherche ---------- */
{
  const monde = reinitialiserMonde('#date=2026-12-19&q=marche');
  await import('../js/app.js?scenario=2');
  for (const cb of monde.handlers.load) await cb();
  await flush();

  assert.equal(monde.elements.get('recherche').value, 'marche', 'recherche restaurée depuis le hash');
  const filtreVoies = monde.appels.setFilter.find(([id]) => id === 'travaux-voies');
  const filtreJSON = JSON.stringify(filtreVoies[1]);
  assert.ok(filtreJSON.includes('Rue Léonard-Lambert Leforestier'),
    't9 correspond à « marche » (description marché de Noël) et est active le 19/12');
  assert.ok(!filtreJSON.includes('Rue Saint-Malo'),
    't7 est active le 19/12 mais ne correspond pas à la recherche « marche »');
  const nbEvents = Number(monde.elements.get('count-evenements').textContent);
  assert.ok(nbEvents >= 1, `au moins un événement correspond à « marche » (${nbEvents})`);
  console.log(`✅ Scénario 2 (19/12 + « marche ») : recherche restaurée, ${nbEvents} événement(s), filtre voies correct.`);
}

/* ---------- Scénario 3 : le mois suit la date et le bouton Aujourd’hui ---------- */
{
  const monde = reinitialiserMonde('#date=2026-11-15');
  await import('../js/app.js?scenario=3');
  assert.equal(window.__carte.state.date, '2026-11-15');
  assert.equal(window.__carte.state.calMois.getMonth(), 10, 'novembre affiché pour une date de novembre');
  assert.equal(window.__carte.state.calMois.getFullYear(), 2026);
  const clic = monde.elements.get('btn-aujourdhui').listeners.click?.[0];
  assert.ok(clic, 'bouton Aujourd’hui câblé');
  clic();
  const maintenant = new Date();
  assert.equal(window.__carte.state.calMois.getMonth(), maintenant.getMonth(), 'retour au mois courant');
  assert.equal(window.__carte.state.calMois.getFullYear(), maintenant.getFullYear());
  console.log('✅ Scénario 3 : mois synchronisé avec la date URL et le bouton Aujourd’hui.');
}

console.log('\n✅ Test de fumée : application initialisée sans erreur, pipeline données → rendu validé.');
