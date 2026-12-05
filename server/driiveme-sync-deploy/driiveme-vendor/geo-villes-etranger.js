// Convoyage Ultra — villes-pivots par pays, pour le balayage DriiveMe HORS FRANCE (fonctions pures).
// 05/12/2026 (Laurent : « on peut maintenant intégrer les missions à l'étranger car certains convoyeurs les
// font », puis « on va lire toute l'Europe driiveme mais en sécurisant la lecture pour ne pas se faire
// bloquer, prend le mieux pour ne pas se faire bloquer ») : activable pays par pays (reglages.pays_actifs),
// jamais tous en même temps par défaut (liste vide tant que Laurent n'a rien coché dans les Réglages).
//
// Liste volontairement reprise de celle déjà vérifiée par Laurent pour les distances transfrontalières
// (app.js / geo.js, bloc « VF », V245) plutôt qu'une extraction automatique (GeoNames) : ce sont des villes
// à moins de ~150 km de la frontière française, raisonnablement atteignables pour un convoyeur basé en
// France — pas une couverture nationale de chaque pays comme pour les départements français (volume
// nettement plus restreint, cohérent avec la demande de prudence anti-blocage).
(function (root) {
  'use strict';
  const PAYS = { CH: 'Suisse', BE: 'Belgique', LU: 'Luxembourg', DE: 'Allemagne', IT: 'Italie', ES: 'Espagne', MC: 'Monaco', AD: 'Andorre' };
  const VILLES = {
    CH: ['Genève', 'Lausanne', 'Nyon', 'Montreux', 'Fribourg', 'Bâle', 'Bienne', 'Neuchâtel', 'Lugano', 'Vevey', 'Sion'],
    BE: ['Bruxelles', 'Mons', 'Charleroi', 'Tournai', 'Liège', 'Namur', 'Mouscron'],
    LU: ['Luxembourg', 'Esch-sur-Alzette'],
    DE: ['Fribourg-en-Brisgau', 'Karlsruhe', 'Sarrebruck', 'Kehl', 'Bade-Bade'],
    IT: ['Turin', 'Aoste', 'Vintimille', 'Coni', 'Suse'],
    ES: ['Barcelone', 'Gérone', 'Saint-Sébastien', 'Figueras', 'Pampelune'],
    MC: ['Monaco'],
    AD: ['Andorre-la-Vieille'],
  };
  const paysSupportes = () => Object.keys(PAYS);
  const villesDuPays = code => VILLES[code] || [];
  const api = { PAYS, VILLES, paysSupportes, villesDuPays };
  root.CPVillesEtranger = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
