'use strict';
// Verification periodique du 1er jan. 2027 (baseline docs/sources-officielles-baseline.json).
//
// data.gouv.fr est de nouveau accessible (l'echec reseau du 1er dec. 2026, documente
// dans TRANSMISSION-CLAUDE-PEAGES-2026.md, n'a pas persiste). Comparaison complete des
// 3 sources a dataset_id, en rattrapant aussi la periode sans verification depuis le
// 9 nov. 2026 :
//
// 1. "Gares de peage du reseau routier national concede" (id 59a0416ec751df23aa4d2736) :
//    ressource CSV toujours datee du 2025-07-28T14:08:59 -- AUCUN changement depuis la
//    derniere verification exhaustive (9 nov. 2026). Toujours aucune gare A69/Atosca.
// 2. "Tarifs autoroutes APRR" (id 6a6f41cdc81693872f209760) : ressources "APRR/AREA -
//    tarifs au 2026-02" toujours du meme lot d'upload du 2026-08-02 -- AUCUNE nouvelle
//    periode tarifaire publiee.
// 3. "Autoroutes et peages en flux libre" (id 68f7f6e2cb331a47613d7778) : UNE nouvelle
//    ressource publiee le 2026-12-16 ("autoroutes free flow - fr - version
//    16-12-2026", gpx + geojson). Telechargee et analysee (geojson) :
//    - 93 objets, TOUS de type LineString (tracés de troncons routiers/bretelles
//      d'echangeurs avec des noms comme "diff 21 nord A13", "echangeur A29/A13",
//      "A79 sud", "autoroute A69 nord"...), contrairement aux editions precedentes
//      (25-10-2025, 07-11-2026) qui etaient des POINTS nommes "Portique flux libre
//      <Nom>" -- format totalement different, probablement destine a une carte
//      Google MyMap (cf. le PDF "Tutoriel Google Maps..." ajoute le 27 nov. 2026 dans
//      le meme jeu de donnees), pas a de la donnee de peage exploitable ici.
//    - Aucun des 80 noms presents (segments/echangeurs) ne correspond aux noms
//      dangling sans suffixe encore non resolus (LE MONTET, MONTBEUGNY, MOLINET) : ce
//      sont des troncons d'autoroute/bretelles, pas des gares de peage nommees.
//    - 5 objets mentionnent explicitement l'A69 ("autoroute A69 nord/sud",
//      "diffuseur 4 A69 sud/nord", "diffuseur 7 entree nord A69") mais restent des
//      troncons de route sans aucune grille tarifaire associee -- l'A69 reste donc
//      HORS BASE (toujours aucun prix officiel disponible, cf. recherches mots-cles
//      ci-dessous).
//    - Les anciennes ressources ponctuelles (25-10-2025, 07-11-2026) restent
//      disponibles sur data.gouv.fr, inchangees : les assertions deja validees dans
//      tests/peages-flux-libre-a79-validation-a69-gps-decouverte.test.cjs et
//      tests/peages-a79-aliae-flux-libre-gares.test.cjs restent a jour.
// 4. Recherches par mots-cles (A69, atosca, tarifs sanef, tarifs asf, tarifs escota,
//    tarifs cofiroute, gares peage) : 0 nouveau resultat pertinent (seule "gares
//    peage" retrouve le dataset deja connu) -- identique au 9 nov. 2026.
//
// Conclusion : aucune fusion possible (discipline preuve GPS <0.06km / preuve par prix
// non remplie par ce nouveau format), aucune modification de peages-aprr.json ni
// peages-overlay.json. Seule la baseline est mise a jour (nouveau last_modified_connu
// pour la source "flux libre", avec note sur le changement de format).
//
// Run: node --test tests/peages-flux-libre-edition-16-12-2026-segments-routiers-sans-gares.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const aprr = require('../peages-aprr.json');
const overlay = require('../peages-overlay.json');

test("l'A69 reste absente de la base apres l'edition du 16-12-2026 (segments routiers, pas de grille tarifaire)", () => {
  const resolved = new Set([...aprr.g.map(g => g[0]), ...overlay.gares.map(g => g.nom)]);
  for (const n of ['VERFEIL', 'PUYLAURENS', 'SOUAL', 'VILLENEUVE-LES-LAVAUR']) {
    assert.equal(resolved.has(n), false, 'A69 doit rester absente (toujours aucune grille tarifaire officielle)');
  }
  const a69InPaires = overlay.paires.some(p => /VERFEIL|PUYLAURENS|SOUAL|LAVAUR|A69/i.test(p[0]) || /VERFEIL|PUYLAURENS|SOUAL|LAVAUR|A69/i.test(p[1]));
  assert.equal(a69InPaires, false, "aucune relation A69, meme dangling, ne doit avoir ete inventee");
});

test('LE MONTET, MONTBEUGNY, MOLINET (sans suffixe) restent dangling -- le format segments/echangeurs du 16-12-2026 ne les couvre pas', () => {
  const resolved = new Set([...aprr.g.map(g => g[0]), ...overlay.gares.map(g => g.nom)]);
  for (const n of ['LE MONTET', 'MONTBEUGNY', 'MOLINET']) {
    assert.equal(resolved.has(n), false, n + ' ne doit pas avoir ete ajoute sans preuve suffisante');
  }
});
