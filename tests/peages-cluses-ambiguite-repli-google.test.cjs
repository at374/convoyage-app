'use strict';
// 12/12/2026 (Laurent : Scionzier → Chazay-d'Azergues, « la vignette suisse ne doit pas apparaître car on ne
// rentre pas en suisse. Pas de calcul de péages ? » — thread resté ouvert depuis le signalement initial) :
//
// Diagnostic : Scionzier est juste à l'échangeur de Cluses, où deux barrières distinctes (« Cluses Centre »,
// zone ouverte APRR, et la barrière pleine voie ATMB) ne sont séparées que de ~200 m — cf.
// tests/peages-a40-franchissement.test.cjs (« ambiguous simultaneous Cluses crossings refuse an exact mixed
// tariff »). Pour un trajet qui démarre précisément là, le repli Google interpolé (points tous les 150 m,
// cf. estimerPeage()) n'a pas la résolution nécessaire pour distinguer les deux : les DEUX se retrouvent vues
// sur le même segment, et l'app refuse alors tout prix exact (« passage de Cluses ambigu, tracé GPS à
// vérifier ») — ce n'est pas une vraie incertitude sur la route empruntée, juste un artefact de la faible
// densité du repli.
//
// Correctif (routes-ui.js, estimerPeage, même mécanisme que le correctif vignette suisse du 06/12 pour
// Annemasse → Albertville) : le tracé réel Valhalla (shapeBrute), même écarté du calcul du PRIX global par
// tracesPeageCompatibles() parce qu'il diverge de Google plus loin sur un trajet long, sert de second avis
// pour départager localement les deux barrières de Cluses. On ne retire de la liste déjà calculée que celle
// des deux que le tracé réel ne confirme pas — jamais le prix ni la distance, qui restent basés sur le repli
// Google comme avant. Si le tracé réel est lui-même ambigu, ou absent, le comportement reste inchangé.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const src = fs.readFileSync(require('node:path').join(__dirname, '../routes-ui.js'), 'utf8');

function extract(n) {
  const start = src.indexOf('  const ' + n + ' =');
  assert.ok(start >= 0, n);
  return src.slice(start, src.indexOf('\n  const ', start + 1));
}

const { BRETELLES_PEAGE, barrieresTraversees } = new Function(
  ['dist', 'gareProche', 'BRETELLES_PEAGE', 'toucheBretelle', 'barrieresTraversees'].map(extract).join('\n') +
  '\nreturn {BRETELLES_PEAGE, barrieresTraversees};'
)();

const ids = ['aprr-area-ouvert-cluses-centre', 'atmb-cluses-plein'];
const b = BRETELLES_PEAGE.filter(x => ids.includes(x.id));
assert.equal(b.length, 2);
const O = { b };

// Décision réellement implémentée dans estimerPeage() (reprise à l'identique ici pour la verrouiller
// indépendamment de toute la plomberie réseau — Worker, fetch, overlay — qu'estimerPeage() exige).
function decideBarrieres(sh, i0, i1, shapeBrute, viaGoogle) {
  let bar = barrieresTraversees(O, sh, i0, i1);
  if (bar.ambiguous && viaGoogle && shapeBrute) {
    const barReel = barrieresTraversees(O, shapeBrute, 0, shapeBrute.length - 1);
    if (!barReel.ambiguous) {
      const reelIds = new Set(barReel.map(v => v.id));
      const PAIRE_CLUSES = ['aprr-area-ouvert-cluses-centre', 'atmb-cluses-plein'];
      const sansDoublon = bar.filter(v => !PAIRE_CLUSES.includes(v.id) || reelIds.has(v.id));
      if (sansDoublon.length < bar.length) { bar = sansDoublon; bar.ambiguous = false; }
    }
  }
  return bar;
}

// Les 2 points exacts (tests/peages-a40-franchissement.test.cjs) qui, sur un repli Google trop peu dense,
// déclenchent déjà à eux seuls l'ambiguïté Cluses Centre / pleine voie.
const SH_GOOGLE_AMBIGU = [[46.0469502, 6.5966093], [46.0471507, 6.5967070]];
// Tracés réels denses (tests/peages-a40-franchissement.test.cjs), chacun isolé à UNE seule des deux barrières.
const SHAPE_REEL_CENTRE = [[46.0470660, 6.5971210], [46.0471507, 6.5967070], [46.0472422, 6.5963050]];
const SHAPE_REEL_PLEIN = [[46.0467306, 6.5979678], [46.0469502, 6.5966093], [46.0471290, 6.5958719]];

test('préalable : le repli Google seul reproduit bien l’ambiguïté observée', () => {
  assert.equal(barrieresTraversees(O, SH_GOOGLE_AMBIGU, 0, 1).ambiguous, true);
});

test('sans tracé réel disponible (shapeBrute == null) : comportement inchangé, toujours ambigu', () => {
  const bar = decideBarrieres(SH_GOOGLE_AMBIGU, 0, 1, null, true);
  assert.equal(bar.ambiguous, true);
});

test('tracé réel confirmant Cluses Centre seul : l’ambiguïté du repli Google est levée en sa faveur', () => {
  assert.deepEqual(barrieresTraversees(O, SHAPE_REEL_CENTRE, 0, 2).map(v => v.id), ['aprr-area-ouvert-cluses-centre']);
  const bar = decideBarrieres(SH_GOOGLE_AMBIGU, 0, 1, SHAPE_REEL_CENTRE, true);
  assert.equal(bar.ambiguous, false);
  assert.deepEqual(bar.map(v => v.id), ['aprr-area-ouvert-cluses-centre']);
});

test('tracé réel confirmant la barrière pleine voie seule : l’ambiguïté du repli Google est levée en sa faveur', () => {
  assert.deepEqual(barrieresTraversees(O, SHAPE_REEL_PLEIN, 0, 2).map(v => v.id), ['atmb-cluses-plein']);
  const bar = decideBarrieres(SH_GOOGLE_AMBIGU, 0, 1, SHAPE_REEL_PLEIN, true);
  assert.equal(bar.ambiguous, false);
  assert.deepEqual(bar.map(v => v.id), ['atmb-cluses-plein']);
});

test('tracé réel lui aussi ambigu : aucune résolution forcée, l’alerte reste affichée', () => {
  const bar = decideBarrieres(SH_GOOGLE_AMBIGU, 0, 1, SH_GOOGLE_AMBIGU, true);
  assert.equal(bar.ambiguous, true);
});

test('hors repli Google (viaGoogle=false, trajet déjà basé sur le tracé réel) : le correctif ne s’applique pas', () => {
  // Quand sh EST déjà le tracé réel (leg Valhalla accepté), viaGoogle est false et shapeBrute === sh :
  // une vraie ambiguïté géométrique du tracé réel lui-même doit rester affichée, jamais masquée.
  const bar = decideBarrieres(SH_GOOGLE_AMBIGU, 0, 1, SHAPE_REEL_CENTRE, false);
  assert.equal(bar.ambiguous, true);
});
