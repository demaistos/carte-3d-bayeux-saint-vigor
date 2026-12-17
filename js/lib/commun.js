/* Logique pure partagée entre la carte (navigateur) et les tests (Node).
 * Aucun accès DOM ici : tout est testable avec `node --test tests/`.
 * Module ES : importé par js/app.js (type="module") et par les tests. */

export const CODES_INSEE = ['14047', '14663']; // Bayeux, Saint-Vigor-le-Grand

export const COULEURS_CIRC = {
  fermee: '#d32f2f', sens_unique: '#ef6c00', partielle: '#f9a825', info: '#9e9e9e',
};
export const LIBELLES_CIRC = {
  fermee: 'fermée (deux sens)',
  sens_unique: 'sens unique (un seul sens accessible)',
  partielle: 'maintenue mais aménagée',
  info: "pas d'impact sur la circulation",
};
export const PRIO_CIRC = { fermee: 4, sens_unique: 3, partielle: 2, info: 1 };
export const COUL_EVENEMENT = '#8e24aa';

/* ---------- Texte & dates ---------- */

/** Échappe le HTML (protection XSS : les GeoJSON peuvent être édités par des tiers). */
export function echap(s) {
  return (s ?? '').toString().replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** Minuscules, sans accents, apostrophes → espaces, espaces compactés. */
export function normaliser(s) {
  return (s ?? '').toString().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // diacritiques combinants
    .replace(/[’']/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/** Date du jour au format ISO, en heure locale (pas UTC). */
export function aujourdhuiISO(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR',
    { day: 'numeric', month: 'short', year: 'numeric' });
}

/* ---------- Filtres ---------- */

/**
 * Un élément est-il actif à une date donnée ?
 * - `dates` (tableau ISO) : jours explicites d'activité (remplace debut/fin)
 * - `exceptions` (tableau ISO) : jours exclus, prioritaires sur tout
 * - sinon plage `debut`/`fin` ; dateISO null = pas de filtre de date.
 */
export function actifLe(f, dateISO) {
  if (!dateISO) return true;
  const p = f.properties || {};
  if (Array.isArray(p.exceptions) && p.exceptions.includes(dateISO)) return false;
  if (Array.isArray(p.dates) && p.dates.length) return p.dates.includes(dateISO);
  return (!p.debut || p.debut <= dateISO) && (!p.fin || p.fin >= dateISO);
}

/** Recherche texte : insensible accents/casse, plusieurs mots = ET logique. */
export function correspond(f, query) {
  const q = normaliser(query);
  if (!q) return true;
  const p = f.properties || {};
  const hay = normaliser([p.titre, p.lieu, p.description, p.statut, p.circulation,
    (p.voies || []).join(' ')].filter(Boolean).join(' '));
  return q.split(' ').every(m => hay.includes(m));
}

export function filtrer(features, { date = null, query = '' } = {}) {
  return features.filter(f => actifLe(f, date) && correspond(f, query));
}

export function badgeClass(statut) {
  return statut === 'fermee' ? 'fermee' : statut === 'partielle' ? 'partielle' : 'info';
}

/* ---------- Surlignage des voies (expressions MapLibre pures, testables) ---------- */

/** Pour chaque voie, la circulation la plus restrictive parmi les travaux visibles.
 *  Exclut les travaux « info » (point à l'adresse) et les etendue ≠ 'voie'. */
export function circParVoie(ft) {
  const r = {};
  for (const f of ft) {
    const p = f.properties || {};
    if ((p.circulation || 'partielle') === 'info') continue;
    if ((p.etendue || 'voie') !== 'voie') continue;
    for (const v of (p.voies || [])) {
      const c = p.circulation || 'partielle';
      if (!r[v] || PRIO_CIRC[c] > PRIO_CIRC[r[v]]) r[v] = c;
    }
  }
  return r;
}

export function listeVoies(ft) {
  return Object.keys(circParVoie(ft)).sort();
}

/** Filtre de couche : les voies OSM correspondant aux noms (name ou name:fr). */
export function filtreVoiesExpression(voies) {
  return voies.length
    ? ['any',
        ['match', ['get', 'name'], voies, true, false],
        ['match', ['get', 'name:fr'], voies, true, false]]
    : ['==', ['get', 'name'], '__aucune__'];
}

/** Expression de couleur : paires label/valeur à plat (format `match` correct). */
export function couleurVoiesExpression(circ) {
  return ['match', ['coalesce', ['get', 'name'], ['get', 'name:fr']],
    ...Object.entries(circ).flatMap(([v, c]) => [v, COULEURS_CIRC[c] || COULEURS_CIRC.fermee]),
    COULEURS_CIRC.fermee];
}

/* ---------- HTML des popups et listes (échappé, factorisé) ---------- */

export function popupHTML(f, kind = 'travaux') {
  const p = f.properties || {};
  const estTravaux = kind === 'travaux';
  const badge = estTravaux ? (p.statut || 'info') : 'événement';
  const badgeCls = estTravaux ? badgeClass(p.statut) : 'event';
  const L = [`<span class="badge ${badgeCls}">${echap(badge)}</span><h3>${echap(p.titre)}</h3>`];
  if (p.description) L.push(`<p>${echap(p.description)}</p>`);
  if (p.lieu) L.push(`<p><em>${echap(p.lieu)}</em></p>`);
  if (estTravaux && p.circulation) {
    let txt = LIBELLES_CIRC[p.circulation] || p.circulation;
    if (p.sens) txt += ` — sens : ${p.sens}`;
    L.push(`<p>🚗 Circulation : <strong>${echap(txt)}</strong></p>`);
  }
  if (p.horaires) L.push(`<p>🕒 ${echap(p.horaires)}</p>`);
  if (p.recurrence) L.push(`<p>🔁 ${echap(p.recurrence)}</p>`);
  if (Array.isArray(p.dates) && p.dates.length) {
    L.push(`<p>📅 ${p.dates.map(d => echap(fmtDate(d))).join(', ')}</p>`);
  } else if (p.debut) {
    L.push(`<p>📅 du ${echap(fmtDate(p.debut))}${p.fin && p.fin !== p.debut ? ' au ' + echap(fmtDate(p.fin)) : ''}</p>`);
  }
  if (Array.isArray(p.exceptions) && p.exceptions.length) {
    L.push(`<p>⛔ sauf ${p.exceptions.map(d => echap(fmtDate(d))).join(', ')}</p>`);
  }
  if (p.ref) L.push(`<p>📄 Réf. : ${echap(p.ref)}</p>`);
  return L.join('\n');
}

export function itemListeHTML(f, classe) {
  const p = f.properties || {};
  const badgeTxt = classe === 'travaux' ? (p.statut || 'info') : 'événement';
  const badgeCls = classe === 'travaux' ? badgeClass(p.statut) : 'event';
  const dates = Array.isArray(p.dates) && p.dates.length
    ? p.dates.map(fmtDate).join(', ')
    : p.debut ? fmtDate(p.debut) + (p.fin && p.fin !== p.debut ? ' → ' + fmtDate(p.fin) : '') : '';
  return `<span class="badge ${badgeCls}">${echap(badgeTxt)}</span>
    <div class="titre">${echap(p.titre)}</div>
    <div class="detail">${echap(p.lieu || '')}${dates ? ' · ' + echap(dates) : ''}</div>`;
}

/* ---------- Exports ---------- */

/** CSV (séparateur ;, BOM UTF-8 pour Excel). */
export function exporterCSV(features) {
  const cols = ['id', 'titre', 'type', 'statut', 'circulation', 'etendue', 'lieu',
    'debut', 'fin', 'dates', 'horaires', 'recurrence', 'description', 'ref'];
  const esc = v => {
    const s = (v ?? '').toString();
    return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lignes = [cols.join(';')];
  for (const f of features) {
    const p = f.properties || {};
    lignes.push(cols.map(c => esc(
      c === 'type' ? (f.geometry && f.geometry.type === 'LineString' ? 'ligne' : 'point')
      : c === 'dates' ? (Array.isArray(p.dates) ? p.dates.join(' ') : '')
      : p[c]
    )).join(';'));
  }
  return '\uFEFF' + lignes.join('\r\n');
}

const icsEscape = s => (s ?? '').toString()
  .replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = iso => iso.replace(/-/g, '');
function jourSuivant(iso) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + 1);
  return aujourdhuiISO(d);
}

/** Calendrier iCal (.ics) : un VEVENT par jour actif (gère `dates[]`). */
export function construireICS(features, nomCal = 'Bayeux — travaux & événements') {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Carte Bayeux//FR',
    'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsEscape(nomCal)}`];
  for (const f of features) {
    const p = f.properties || {};
    const aDates = Array.isArray(p.dates) && p.dates.length;
    const jours = aDates ? p.dates : [p.debut].filter(Boolean);
    for (const j of jours) {
      const fin = aDates ? j : (p.fin || p.debut);
      const desc = [p.description, p.horaires,
        p.circulation ? 'Circulation : ' + (LIBELLES_CIRC[p.circulation] || p.circulation) : '',
        p.recurrence].filter(Boolean).join(' — ');
      L.push('BEGIN:VEVENT',
        `UID:${icsEscape(p.id || f.id)}@carte-bayeux`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${icsDate(j)}`,
        `DTEND;VALUE=DATE:${icsDate(jourSuivant(fin))}`,
        `SUMMARY:${icsEscape(p.titre)}`,
        p.lieu ? `LOCATION:${icsEscape(p.lieu)}` : '',
        desc ? `DESCRIPTION:${icsEscape(desc)}` : '',
        'END:VEVENT');
    }
  }
  L.push('END:VCALENDAR');
  return L.filter(Boolean).join('\r\n');
}

/* ---------- État partageable dans l'URL (hash) ---------- */

const CLES_BOOLEENNES = ['travaux', 'evenements', '3d', 'satellite', 'sombre', 'notif'];

/**
 * Sérialise l'état dans le hash de l'URL. Ne sont écrits que les écarts par
 * rapport à `defauts` (ex. { satellite: false } → satellite=1 si activé).
 */
export function etatVersHash(e, defauts = {}) {
  const p = new URLSearchParams();
  if (e.date) p.set('date', e.date);
  if (e.query) p.set('q', e.query);
  if (e.focus) p.set('focus', e.focus);
  for (const k of CLES_BOOLEENNES) {
    if (e[k] === undefined) continue;
    const def = defauts[k] ?? true;
    if (e[k] !== def) p.set(k, e[k] ? '1' : '0');
  }
  const s = p.toString();
  return s ? '#' + s : '';
}

export function hashVersEtat(hash) {
  const p = new URLSearchParams((hash || '').replace(/^#/, ''));
  const e = {};
  if (p.get('date')) e.date = p.get('date');
  if (p.get('q')) e.query = p.get('q');
  if (p.get('focus')) e.focus = p.get('focus');
  for (const k of CLES_BOOLEENNES) if (p.has(k)) e[k] = p.get(k) === '1';
  return e;
}

/* ---------- Notifications ---------- */

/** Ids présents dans `nouveaux` mais absents de `anciens` (nouveaux travaux/événements). */
export function nouveauxIds(anciens, nouveaux) {
  const avant = new Set(anciens.map(f => f.id ?? (f.properties || {}).id));
  return nouveaux
    .filter(f => !avant.has(f.id ?? (f.properties || {}).id))
    .map(f => f.id ?? (f.properties || {}).id);
}
