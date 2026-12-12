'use strict';
// 05/12/2026 (Laurent : « annecy vers ferney voltaire n'affiche toujours pas la vignette suisse obligatoire
// sur l'etiquette du prix des péages en voiture ») : le polygone CH (frontière suisse, crête du Jura) omettait
// entièrement le canton de Genève, quasi-enclave suisse entourée de France sur 95 % de son pourtour (cf.
// ge.ch) — un trajet qui n'entre en Suisse que par Genève (cas le plus fréquent pour les missions AURA ↔
// Suisse de ce dépôt, via le contournement autoroutier suisse A1) ne déclenchait donc jamais l'avertissement
// vignette (40 CHF, obligatoire), même quand il traverse bien le territoire suisse. Ces tests verrouillent le
// correctif CH_GENEVE : communes du canton détectées comme suisses, communes françaises limitrophes qui ne le
// sont pas, et le déclenchement de bout en bout de passeEnSuisse() sur un tracé simulé Annecy → Genève (A1) →
// Ferney-Voltaire.
//
// 05/12/2026, même jour (Laurent : « divonne les bains est en france ») : en vérifiant le correctif ci-dessus,
// le tracé principal CH s'est révélé classer à tort Divonne-les-Bains (et la vallée française du Pays de Gex
// alentour) comme suisse — défaut préexistant, indépendant de Genève, sur le segment qui longe la crête du
// Jura entre Saint-Cergue et le lac. Corrigé en repositionnant ce segment pour passer à l'est de Divonne/Gex
// tout en gardant Nyon/Crassier/Coppet/Chavannes-de-Bogis (Suisse, canton de Vaud) du bon côté. Section 4
// ci-dessous verrouille ce second correctif.
//
// 12/12/2026 (Laurent : « il faut faire quelque chose pour la vignette déclenchée à la frontière suisse »,
// mission Scionzier → Chazay-d'Azergues) : la pointe sud (Troinex/Veyrier) de CH_GENEVE a été resserrée pour
// exclure Étrembières/Bossey (France, juste au sud), confirmés par géocodage inverse en direct sur le tracé
// réel. L'ancien point de test « Troinex / Veyrier (sud) » [46.155, 6.185] était une approximation jamais
// vérifiée sur le terrain et s'est révélée être en réalité à Étrembières (France) — remplacé ci-dessous par
// les centres communaux réels de Troinex et Veyrier, vérifiés en direct. Section 6 ajoute les points français
// fraîchement confirmés qui ne doivent toujours pas déclencher la vignette.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const src = fs.readFileSync(require('node:path').join(__dirname, '../routes-ui.js'), 'utf8');

function extract(n) {
  const start = src.indexOf('  const ' + n + ' =');
  assert.ok(start >= 0, n);
  return src.slice(start, src.indexOf('\n  const ', start + 1));
}

const { dansCH, passeEnSuisse, NOTE_CH } = new Function(
  ['CH', 'CH_GENEVE', 'dansPolygone', 'dansCH', 'passeEnSuisse', 'NOTE_CH'].map(extract).join('\n') +
  '\nreturn {dansCH,passeEnSuisse,NOTE_CH};'
)();

// 1. Communes du canton de Genève : doivent déclencher la vignette.
const genevois = {
  'Genève centre (Cornavin)': [46.2102, 6.1424],
  'Versoix': [46.2833, 6.1667],
  'Vernier / aéroport': [46.2170, 6.0870],
  'Meyrin / CERN': [46.2333, 6.0667],
  'Grand-Saconnex (juste au sud de Ferney-Voltaire)': [46.2383, 6.1133],
  'Troinex (centre, vérifié par géocodage inverse en direct)': [46.1617, 6.1478],
  'Veyrier (centre, vérifié par géocodage inverse en direct)': [46.1668, 6.1857],
  'Corsier / Vésenaz (rive est)': [46.2643, 6.2153],
  'Carouge': [46.1817, 6.1364],
  'Chêne-Bourg (agglomération Annemasse)': [46.1983, 6.1800],
  'Collonge-Bellerive (rive est)': [46.2558, 6.1967],
  'Satigny (nord-ouest)': [46.2028, 6.0531],
  'Plan-les-Ouates (sud)': [46.1708, 6.1142],
};
for (const [name, [lat, lon]] of Object.entries(genevois)) {
  test('vignette suisse déclenchée : ' + name + ' (canton de Genève)', () => {
    assert.equal(dansCH(lat, lon), true);
  });
}

// 2. Communes françaises limitrophes : ne doivent JAMAIS déclencher la vignette, en particulier
//    Ferney-Voltaire (le trajet signalé par Laurent) et Saint-Julien-en-Genevois (ville française majeure
//    à moins de 2 km de la frontière, point de passage fréquent pour les missions AURA).
const francais = {
  'Ferney-Voltaire': [46.2563, 6.1086],
  'Saint-Julien-en-Genevois': [46.1448, 6.0828],
  'Annecy (gare)': [45.9017, 6.1219],
  'Thonon-les-Bains': [46.3700, 6.4800],
  'Annemasse (centre-ville)': [46.1952, 6.2357],
  'Gex': [46.3333, 6.0583],
  'Viry (près Soral)': [46.1083, 6.0167],
  'Veigy-Foncenex (près Hermance)': [46.3167, 6.2667],
  'Saint-Genis-Pouilly (CERN côté français)': [46.2514, 6.0256],
};
for (const [name, [lat, lon]] of Object.entries(francais)) {
  test('vignette suisse NON déclenchée : ' + name + ' (France)', () => {
    assert.equal(dansCH(lat, lon), false);
  });
}

// 3. Bout en bout : trajet simulé Annecy -> Genève (contournement autoroutier suisse A1, canton de Genève)
//    -> Ferney-Voltaire doit déclencher passeEnSuisse() (au moins 3 points consécutifs échantillonnés tous les
//    4, donc au moins ~12 points de tracé bruts en territoire suisse).
test('passeEnSuisse() détecte un trajet Annecy → Ferney-Voltaire via le contournement suisse de Genève', () => {
  const shape = [];
  // Annecy -> approche de Genève (France).
  for (let i = 0; i < 20; i++) shape.push([45.90 + i * 0.012, 6.12 + i * 0.001]);
  // Portion sur le contournement autoroutier suisse A1 (canton de Genève, Vernier/Meyrin/Grand-Saconnex).
  for (let i = 0; i < 20; i++) shape.push([46.21 + i * 0.0012, 6.09 + i * 0.001]);
  // Sortie vers Ferney-Voltaire (France).
  for (let i = 0; i < 10; i++) shape.push([46.25 + i * 0.001, 6.11 + i * 0.001]);
  assert.equal(passeEnSuisse(shape), true);
});

test('passeEnSuisse() ne déclenche rien pour un trajet 100 % français (Annecy -> Saint-Julien-en-Genevois)', () => {
  const shape = [];
  for (let i = 0; i < 30; i++) shape.push([45.90 + i * 0.008, 6.12 - i * 0.001]);
  assert.equal(passeEnSuisse(shape), false);
});

test('NOTE_CH mentionne bien le montant officiel (40 CHF) et reste hors du total des péages', () => {
  assert.match(NOTE_CH, /40 CHF/);
  assert.match(NOTE_CH, /hors total péages/);
});

// 4. Pays de Gex (France) : ne doivent JAMAIS déclencher la vignette, en particulier Divonne-les-Bains
//    (signalée à tort par Laurent comme suisse par le tracé principal, indépendamment de Genève).
const paysDeGex = {
  'Divonne-les-Bains': [46.3597, 6.1364],
  'Gex (chef-lieu)': [46.3333, 6.0583],
  'Bellegarde-sur-Valserine': [46.1103, 5.8283],
};
for (const [name, [lat, lon]] of Object.entries(paysDeGex)) {
  test('vignette suisse NON déclenchée : ' + name + ' (Pays de Gex, France)', () => {
    assert.equal(dansCH(lat, lon), false);
  });
}

// 5. Communes vaudoises limitrophes : doivent rester détectées comme suisses malgré le recalage du tracé
//    principal pour exclure le Pays de Gex (Nyon/Crassier/Coppet/Chavannes-de-Bogis sont très proches de
//    Divonne-les-Bains, de l'autre côté de la crête du Jura).
const vaud = {
  'Nyon': [46.383, 6.2333],
  'Crassier': [46.397, 6.2167],
  'Coppet': [46.3414, 6.1917],
  'Chavannes-de-Bogis': [46.348, 6.173],
  'Lausanne (centre)': [46.5197, 6.6323],
};
for (const [name, [lat, lon]] of Object.entries(vaud)) {
  test('vignette suisse déclenchée : ' + name + ' (canton de Vaud)', () => {
    assert.equal(dansCH(lat, lon), true);
  });
}

// 6. Étrembières / Bossey (France, immédiatement au sud de Veyrier/Troinex) : points relevés sur le tracé réel
//    de la mission Scionzier → Chazay-d'Azergues (12/12/2026) et confirmés français par géocodage inverse en
//    direct (Nominatim) — ne doivent jamais déclencher la vignette malgré leur proximité immédiate (300-900 m)
//    de la pointe sud resserrée de CH_GENEVE.
const etrembieresBossey = {
  'Étrembières (point 1, tracé réel Valhalla)': [46.160212, 6.186656],
  'Étrembières (point 2, tracé réel Valhalla)': [46.159143, 6.18469],
  'Étrembières (point 3, tracé réel Valhalla)': [46.158481, 6.183383],
  'Étrembières (point 4, échantillon proche Veyrier)': [46.16119, 6.188452],
  'Bossey (point 1)': [46.153498, 6.160421],
  'Bossey (point 2)': [46.152495, 6.15792],
};
for (const [name, [lat, lon]] of Object.entries(etrembieresBossey)) {
  test('vignette suisse NON déclenchée : ' + name + ' (France, limitrophe Veyrier/Troinex)', () => {
    assert.equal(dansCH(lat, lon), false);
  });
}
