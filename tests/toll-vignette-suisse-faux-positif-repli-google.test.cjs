'use strict';
// 06/12/2026 (Laurent : « Annemasse Albertville dans agenda, la vignette suisse apparaît toujours »,
// signalé une première fois en sandbox le 05/12 — cf. tests/toll-vignette-suisse-geneve.test.cjs, dansCH()
// disculpée — puis REPRODUIT EN CONDITIONS RÉELLES le 06/12 via la fiche en production) :
//
// Diagnostic confirmé en direct sur la fiche réelle (window.__cpPeageDebug) :
//   - La vignette signalée venait du repli interpolé sur les points Google (viaGoogle:true), PAS du tracé réel.
//   - Le tracé réel Valhalla (j.trip, avec péages, 71 manœuvres) ÉTAIT bien obtenu avec succès, mais rejeté
//     pour le calcul du PRIX par tracesPeageCompatibles() car jugé trop différent du tracé Google sur ce long
//     trajet Annemasse → Albertville.
//   - Ce tracé réel, décodé et testé directement contre passeEnSuisse(), NE traverse JAMAIS la Suisse : son
//     point le plus proche de la poche généreuse CH_GENEVE (Troinex/Veyrier, verrouillée par
//     tests/toll-vignette-suisse-geneve.test.cjs) est à plus de 5 km de distance.
//   - Le repli Google, lui, interpole une ligne droite entre deux points Google espacés qui coupe cette poche
//     — un artefact de l'interpolation, pas un vrai passage frontalier.
//
// Correctif (routes-ui.js, estimerPeage) : le tracé réel Valhalla décodé (shapeBrute) est désormais conservé
// même quand il est écarté du calcul de PRIX, et sert de second avis pour la seule question « entre-t-on en
// Suisse ? » : si le repli Google détecte un passage suisse mais que le tracé réel, quand il est disponible,
// le dément explicitement, l'alerte est supprimée. Une vraie alerte n'est JAMAIS supprimée : si le tracé réel
// confirme lui aussi un passage suisse, ou si aucun tracé réel n'a pu être obtenu du tout (shapeBrute == null),
// le repli Google reste seul juge, comme avant ce correctif.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const src = fs.readFileSync(require('node:path').join(__dirname, '../routes-ui.js'), 'utf8');

function extract(n) {
  const start = src.indexOf('  const ' + n + ' =');
  assert.ok(start >= 0, n);
  return src.slice(start, src.indexOf('\n  const ', start + 1));
}

const { passeEnSuisseAvecPoints } = new Function(
  ['CH', 'CH_GENEVE', 'dansPolygone', 'dansCH', 'passeEnSuisseAvecPoints'].map(extract).join('\n') +
  '\nreturn {passeEnSuisseAvecPoints};'
)();

// Décision réellement implémentée dans estimerPeage() (branche viaGoogle) — reproduite ici à l'identique pour
// la verrouiller indépendamment de toute la plomberie réseau (Worker, fetch, overlay) qu'estimerPeage() exige.
function decideSuisse(shGoogleReplie, shapeBrute) {
  const res = passeEnSuisseAvecPoints(shGoogleReplie);
  let suisse = res.ok;
  if (suisse && shapeBrute && !passeEnSuisseAvecPoints(shapeBrute).ok) suisse = false;
  return suisse;
}

// Les 3 points exacts capturés le 06/12/2026 sur la fiche réelle Annemasse → Albertville (repli Google,
// viaGoogle:true) — coupent la poche CH_GENEVE (Troinex/Veyrier) alors que la mission est 100 % française.
const POINTS_REPLI_GOOGLE_ANNEMASSE_ALBERTVILLE = [
  [46.15883, 6.18411],
  [46.15736, 6.18002],
  [46.15670333333333, 6.17465],
];
// passeEnSuisseAvecPoints échantillonne tous les 4 points et exige 3 détections consécutives : on complète
// avec des points voisins (toujours dans la poche) pour obtenir un shape minimal qui déclenche réellement,
// fidèle à ce qui a été observé en production (où le shape complet du trajet déclenchait bien res.ok=true).
const shRepliGoogle = [];
for (const p of POINTS_REPLI_GOOGLE_ANNEMASSE_ALBERTVILLE) for (let i = 0; i < 4; i++) shRepliGoogle.push(p);

test('repli Google seul (sans tracé réel) : la poche Troinex/Veyrier déclenche bien la vignette (comportement inchangé)', () => {
  assert.equal(passeEnSuisseAvecPoints(shRepliGoogle).ok, true, 'préalable : le jeu de points doit reproduire le déclenchement observé en prod');
  assert.equal(decideSuisse(shRepliGoogle, null), true);
});

test('faux positif Annemasse → Albertville : un tracé réel disponible qui NE traverse PAS la Suisse supprime l’alerte du repli Google', () => {
  // Tracé réel simplifié mais représentatif : Annemasse → Bonneville → Cluses → Annecy → Albertville, jamais
  // à moins de plusieurs km de la poche genevoise (reproduit le résultat mesuré en prod : > 5 km).
  const shapeReelFrancais = [];
  for (let i = 0; i < 60; i++) shapeReelFrancais.push([46.19 - i * 0.008, 6.23 - i * 0.001]);
  assert.equal(passeEnSuisseAvecPoints(shapeReelFrancais).ok, false, 'préalable : ce tracé simulé ne doit lui-même jamais déclencher la Suisse');
  assert.equal(decideSuisse(shRepliGoogle, shapeReelFrancais), false);
});

test('un vrai passage suisse confirmé par le tracé réel n’est jamais supprimé', () => {
  // Le tracé réel traverse lui aussi la poche genevoise (ex. Annecy → Genève → Ferney-Voltaire) : l'alerte doit rester.
  const shapeReelSuisse = [];
  for (let i = 0; i < 20; i++) shapeReelSuisse.push([45.90 + i * 0.012, 6.12 + i * 0.001]);
  for (let i = 0; i < 20; i++) shapeReelSuisse.push([46.21 + i * 0.0012, 6.09 + i * 0.001]);
  assert.equal(passeEnSuisseAvecPoints(shapeReelSuisse).ok, true, 'préalable : ce tracé simulé doit lui-même déclencher la Suisse');
  assert.equal(decideSuisse(shRepliGoogle, shapeReelSuisse), true);
});

test('aucun tracé réel disponible du tout (shapeBrute == null) : le repli Google reste seul juge, jamais de vignette manquée', () => {
  assert.equal(decideSuisse(shRepliGoogle, null), true);
});
