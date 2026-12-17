/* Tests de la logique pure : node --test tests/ */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  echap, normaliser, aujourdhuiISO, fmtDate, actifLe, correspond, filtrer, badgeClass,
  circParVoie, listeVoies, filtreVoiesExpression, couleurVoiesExpression,
  popupHTML, itemListeHTML, exporterCSV, construireICS,
  etatVersHash, hashVersEtat, nouveauxIds, COULEURS_CIRC,
} from '../js/lib/commun.js';

const f = (props, id = 'x1', type = 'Point') => ({
  type: 'Feature', id,
  geometry: { type, coordinates: type === 'Point' ? [-0.7, 49.27] : [[-0.7, 49.27], [-0.71, 49.28]] },
  properties: { id, ...props },
});

test('echap : neutralise le HTML (XSS)', () => {
  assert.equal(echap('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(echap('a "b" \'c\' & <d>'), 'a &quot;b&quot; &#39;c&#39; &amp; &lt;d&gt;');
  assert.equal(echap(null), '');
  assert.equal(echap(42), '42');
});

test('normaliser : accents, casse, apostrophes', () => {
  assert.equal(normaliser('Église Saint-Vigor'), 'eglise saint-vigor');
  assert.equal(normaliser("Boulevard d'Eindhoven"), 'boulevard d eindhoven');
  assert.equal(normaliser('  Rue   Saint-Jean  '), 'rue saint-jean');
  assert.equal(normaliser('Œuvre'), 'œuvre'); // NFD ne décompose pas œ : normal
});

test('aujourdhuiISO : format ISO local', () => {
  assert.match(aujourdhuiISO(), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(aujourdhuiISO(new Date(2026, 11, 17, 23, 30)), '2026-12-17');
});

test('actifLe : plage debut/fin', () => {
  const t = f({ debut: '2026-12-01', fin: '2026-12-31' });
  assert.equal(actifLe(t, '2026-12-15'), true);
  assert.equal(actifLe(t, '2026-11-30'), false);
  assert.equal(actifLe(t, '2027-01-01'), false);
  assert.equal(actifLe(t, null), true, 'pas de date = pas de filtre');
  assert.equal(actifLe(f({}), '2026-12-15'), true, 'sans dates = toujours actif');
});

test('actifLe : dates explicites et exceptions', () => {
  const t = f({ dates: ['2026-12-12', '2026-12-13', '2026-12-19', '2026-12-20'] });
  assert.equal(actifLe(t, '2026-12-12'), true);
  assert.equal(actifLe(t, '2026-12-14'), false, 'jour hors liste = inactif');
  const e = f({ debut: '2026-12-19', fin: '2027-01-02', exceptions: ['2026-12-24', '2026-12-25'] });
  assert.equal(actifLe(e, '2026-12-20'), true);
  assert.equal(actifLe(e, '2026-12-24'), false, 'exception prioritaire');
  assert.equal(actifLe(e, '2026-12-25'), false);
  const lesDeux = f({ dates: ['2026-12-24'], exceptions: ['2026-12-24'] });
  assert.equal(actifLe(lesDeux, '2026-12-24'), false, 'exception gagne sur dates');
});

test('correspond : recherche insensible accents/casse, ET multi-mots', () => {
  const t = f({ titre: 'Piétonisation rue Saint-Jean', lieu: 'Bayeux, rue Saint-Jean' });
  assert.equal(correspond(t, 'saint-jean'), true);
  assert.equal(correspond(t, 'SAINT JEAN'), true, 'casse + espace au lieu du tiret');
  assert.equal(correspond(t, 'pietonisation saint'), true, 'sans accent + multi-mots ET');
  assert.equal(correspond(t, 'guernesey'), false);
  assert.equal(correspond(t, ''), true);
  assert.equal(correspond(t, '   '), true);
});

test('filtrer : combine date et recherche', () => {
  const features = [
    f({ titre: 'A', debut: '2026-12-01', fin: '2026-12-31' }, 'a'),
    f({ titre: 'B', debut: '2026-11-01', fin: '2026-11-30' }, 'b'),
    f({ titre: 'C saint-martin', debut: '2026-12-01', fin: '2026-12-31' }, 'c'),
  ];
  assert.deepEqual(filtrer(features, { date: '2026-12-15' }).map(x => x.id), ['a', 'c']);
  assert.deepEqual(filtrer(features, { date: '2026-12-15', query: 'saint martin' }).map(x => x.id), ['c']);
  assert.equal(filtrer(features, {}).length, 3);
});

test('badgeClass', () => {
  assert.equal(badgeClass('fermee'), 'fermee');
  assert.equal(badgeClass('partielle'), 'partielle');
  assert.equal(badgeClass('info'), 'info');
  assert.equal(badgeClass('autre'), 'info');
});

test('circParVoie : exclusions et priorité de restriction', () => {
  const ft = [
    f({ circulation: 'partielle', etendue: 'voie', voies: ['Rue A'] }, '1'),
    f({ circulation: 'fermee', etendue: 'voie', voies: ['Rue A'] }, '2'),
    f({ circulation: 'sens_unique', etendue: 'voie', voies: ['Rue A', 'Rue B'] }, '3'),
    f({ circulation: 'info', etendue: 'voie', voies: ['Rue C'] }, '4'),
    f({ circulation: 'fermee', etendue: 'tronçon', voies: ['Rue D'] }, '5'),
    f({ circulation: 'fermee', etendue: 'adresse', voies: ['Rue E'] }, '6'),
    f({ voies: ['Rue F'] }, '7'), // circulation absente → partielle par défaut
  ];
  const circ = circParVoie(ft);
  assert.equal(circ['Rue A'], 'fermee', 'fermée > sens_unique > partielle');
  assert.equal(circ['Rue B'], 'sens_unique');
  assert.equal(circ['Rue C'], undefined, 'info exclue');
  assert.equal(circ['Rue D'], undefined, 'tronçon exclu (tracé par la couche segments)');
  assert.equal(circ['Rue E'], undefined, 'adresse exclue');
  assert.equal(circ['Rue F'], 'partielle', 'défaut partielle');
  assert.deepEqual(listeVoies(ft), ['Rue A', 'Rue B', 'Rue F']);
});

test('filtreVoiesExpression : vide et rempli', () => {
  assert.deepEqual(filtreVoiesExpression([]), ['==', ['get', 'name'], '__aucune__']);
  const expr = filtreVoiesExpression(['Rue A']);
  assert.equal(expr[0], 'any');
  assert.equal(expr[1][0], 'match');
  assert.deepEqual(expr[1][2], ['Rue A']);
  assert.equal(expr[2][1][0], 'get');
  assert.equal(expr[2][1][1], 'name:fr');
});

test('couleurVoiesExpression : paires label/couleur à plat (format match valide)', () => {
  const expr = couleurVoiesExpression({ 'Rue A': 'fermee', 'Rue B': 'sens_unique' });
  assert.equal(expr[0], 'match');
  // après l\'entrée : label, couleur, label, couleur, … puis couleur de repli
  assert.equal(expr[2], 'Rue A');
  assert.equal(expr[3], COULEURS_CIRC.fermee);
  assert.equal(expr[4], 'Rue B');
  assert.equal(expr[5], COULEURS_CIRC.sens_unique);
  assert.equal(expr[expr.length - 1], COULEURS_CIRC.fermee, 'repli rouge');
  assert.equal(expr.length, 7, 'match + entrée + 2 paires label/couleur + repli');
});

test('popupHTML : échappe le contenu et affiche circulation/dates/exceptions', () => {
  const html = popupHTML(f({
    titre: '<script>alert(1)</script>', statut: 'fermee', circulation: 'fermee',
    lieu: 'Bayeux', debut: '2026-12-01', fin: '2026-12-31',
    exceptions: ['2026-12-24'], ref: 'AM 2026-001', sens: 'nord → sud',
  }));
  assert.ok(!html.includes('<script>'), 'titre échappé');
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('fermée (deux sens)'));
  assert.ok(html.includes('nord → sud'));
  assert.ok(html.includes('⛔ sauf'));
  assert.ok(html.includes('AM 2026-001'));
  const ev = popupHTML(f({ titre: 'Concert', horaires: '18h' }), 'evenements');
  assert.ok(ev.includes('événement'));
  assert.ok(ev.includes('18h'));
  assert.ok(!ev.includes('Circulation'), 'pas de ligne circulation pour un événement');
  const dat = popupHTML(f({ titre: 'X', dates: ['2026-12-12', '2026-12-13'] }));
  assert.ok(dat.includes('📅') && dat.includes('12') && dat.includes('13'));
});

test('itemListeHTML : échappé', () => {
  const html = itemListeHTML(f({ titre: '<b>gras</b>', lieu: 'Bayeux', statut: 'info' }), 'travaux');
  assert.ok(!html.includes('<b>gras</b>'));
  assert.ok(html.includes('&lt;b&gt;'));
});

test('exporterCSV : en-tête, BOM, échappement des ; et guillemets', () => {
  const csv = exporterCSV([f({
    titre: 'Travaux; "rue" A', statut: 'fermee', circulation: 'fermee',
    lieu: 'Bayeux', debut: '2026-12-01', description: 'ligne1\nligne2',
  })]);
  assert.equal(csv.charCodeAt(0), 0xFEFF, 'BOM Excel');
  const lignes = csv.slice(1).split('\r\n');
  assert.ok(lignes[0].startsWith('id;titre;type;'));
  assert.ok(lignes[1].includes('"Travaux; ""rue"" A"'), 'champs à ; et " entre guillemets');
  assert.ok(lignes[1].includes('"ligne1\nligne2"'), 'retours à la ligne conservés dans le champ');
});

test('construireICS : VEVENT par jour, DTEND exclusif, échappement', () => {
  const ics = construireICS([
    f({ titre: 'Marché, Noël', lieu: 'Place; de la Liberté', debut: '2026-12-11', fin: '2026-12-23' }, 'e1'),
    f({ titre: 'Galopades', dates: ['2026-12-18', '2026-12-19'] }, 'e2'),
  ]);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR'));
  assert.ok(ics.endsWith('END:VCALENDAR'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261211'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20261224'), 'DTEND = fin + 1 jour (exclusif)');
  assert.ok(ics.includes('SUMMARY:Marché\\, Noël'), 'virgule échappée');
  assert.ok(ics.includes('LOCATION:Place\\; de la Liberté'), 'point-virgule échappé');
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3, '1 + 2 jours = 3 VEVENT');
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261218'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261219'));
});

test('état URL : aller-retour hash', () => {
  const defauts = { travaux: true, evenements: true, '3d': true, satellite: false, sombre: false, notif: false };
  const etat = { date: '2026-12-19', query: 'saint jean', focus: 'a11', satellite: true, sombre: true, travaux: false };
  const hash = etatVersHash(etat, defauts);
  assert.ok(hash.startsWith('#'));
  assert.ok(hash.includes('satellite=1'), 'écart à la valeur par défaut sérialisé');
  assert.ok(hash.includes('travaux=0'));
  assert.ok(!hash.includes('evenements'), 'valeur par défaut non sérialisée');
  const relu = hashVersEtat(hash);
  assert.equal(relu.date, '2026-12-19');
  assert.equal(relu.query, 'saint jean');
  assert.equal(relu.focus, 'a11');
  assert.equal(relu.satellite, true);
  assert.equal(relu.sombre, true);
  assert.equal(relu.travaux, false);
  assert.equal(relu.evenements, undefined);
  assert.equal(etatVersHash({}, defauts), '', 'état vide = pas de hash');
  assert.equal(etatVersHash(defauts, defauts), '', 'état = défauts = pas de hash');
  assert.deepEqual(hashVersEtat(''), {});
  assert.deepEqual(hashVersEtat('#q=rue%20Saint-Jean'), { query: 'rue Saint-Jean' });
});

test('nouveauxIds : détecter les nouveautés entre deux polls', () => {
  const anciens = [f({}, 'a'), f({}, 'b')];
  const nouveaux = [f({}, 'b'), f({}, 'c'), f({}, 'd')];
  assert.deepEqual(nouveauxIds(anciens, nouveaux), ['c', 'd']);
  assert.deepEqual(nouveauxIds([], nouveaux), ['b', 'c', 'd']);
});

test('fmtDate : format français', () => {
  assert.match(fmtDate('2026-12-17'), /17/);
  assert.equal(fmtDate(''), '');
  assert.equal(fmtDate(null), '');
});
