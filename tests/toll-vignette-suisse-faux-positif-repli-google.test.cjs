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
//
// 12/12/2026 (Laurent : mission Scionzier → Chazay-d'Azergues, même symptôme reproduit en direct) : les 3 points
// ci-dessous, capturés le 06/12 comme « dans la poche CH_GENEVE », se sont en fait révélés être à Étrembières/
// Bossey (France), confirmés par géocodage inverse en direct — la poche CH_GENEVE elle-même a donc été
// resserrée (voir routes-ui.js et tests/toll-vignette-suisse-geneve.test.cjs) pour ne plus les inclure. Les
// tests ci-dessous, qui vérifient la LOGIQUE du correctif (pas une géographie précise), utilisent désormais un
// point authentiquement suisse (Veyrier, centre communal vérifié) plutôt que ce fixture devenu géographiquement
// faux.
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

// Point authentiquement suisse (Veyrier, centre communal, vérifié le 12/12/2026 par géocodage inverse en
// direct) représentant un repli Google qui détecte un vrai passage dans la poche CH_GENEVE resserrée.
const VEYRIER_CENTRE = [46.1668, 6.1857];
// passeEnSuisseAvecPoints échantillonne tous les 4 points et exige 3 détections consécutives : on complète
// avec des points voisins pour obtenir un shape minimal qui déclenche réellement, fidèle à la structure d'un
// shape de repli Google réel (plusieurs points groupés dans la poche).
const shRepliGoogle = [];
for (let i = 0; i < 12; i++) shRepliGoogle.push(VEYRIER_CENTRE);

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
