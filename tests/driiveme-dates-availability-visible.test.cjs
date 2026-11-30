// 30/11/2026 (Laurent : « on ne les voit pas sur l'application », puis confirmé par la sonde temporaire posée
// ce jour-là) : DriiveMe a retiré les champs cachés filterDateBeginAvailabilityValue /
// filterDateEndAvailabilityValue des cartes de la liste et affiche désormais la disponibilité en texte visible
// (<span class="availability">… Départ du JJ/MM/AAAA au JJ/MM/AAAA …</span>). Ce test vérifie que parseListe()
// lit bien ce nouveau format en repli, et qu'il continue de lire l'ancien format quand les champs cachés sont
// encore présents (au cas où DriiveMe réintroduirait les deux formats en parallèle).
const test = require('node:test');
const assert = require('node:assert/strict');
const CPDriiveMe = require('../server/driiveme-sync-deploy/driiveme-vendor/driiveme.js');

// Fragment réaliste reconstitué à partir de l'échantillon capturé le 30/11/2026 (lot 148/202, mission Auxerre →
// Villeneuve-sur-Lot) : nouveau format, sans les champs cachés de date.
const CARTE_NOUVEAU_FORMAT = `<div class="block-trajet"> <div class="cell cell-renter"> <img src="https://cdn.driiveme.com/media/cache/small_pics/company_pictures/x.png" class="profil-picture-rounded" width="50" height="50" alt="" /> </div> <div class="cell cell-trajet"> <a href="/fr-FR/mission/auxerre-villeneuve-sur-lot-details-1234567.html"></a> <span class="departure"> <span class="strong blueDark" data-toggle="tooltip" title="89000 Perrigny">Auxerre (Ouest)</span><br> </span> <span class="arrival"> <span class="strong blueDark" data-toggle="tooltip" title="47300 Villeneuve-sur-Lot">Villeneuve-sur-Lot</span><br> </span> <span class="availability"> <i class="fal fa-clock"></i> Départ du 26/11/2026 au 02/12/2026 <span class="visible-xs thin blue">proposée par Gifi</span> </span> <div class="labels"> </div> </div> <div class="cell cell-separator"><div class="separator"></div></div> <div class="cell cell-vehicle"> <input type="hidden" name="filterVehiculeValue" value="Utilitaire"> </div> <div class="cell cell-option"> <span class="item" data-toggle="tooltip" title="Durée du trajet"><span class="value">7 heures 7 mins</span> <span class="item" data-toggle="tooltip" title="Distance du trajet"><span class="value">691 km</span> </div> <div class="cell cell-price"><span class="price"><span>123</span>,45 €</span></div> </div>`;

// Même trajet, mais avec les champs cachés de l'ancien format (pas de bloc "availability" visible) : doit
// continuer à fonctionner comme avant.
const CARTE_ANCIEN_FORMAT = `<div class="block-trajet"> <div class="cell cell-trajet"> <a href="/fr-FR/mission/besancon-toulouse-details-7654321.html"></a> <span class="departure"> <span class="strong blueDark" data-toggle="tooltip" title="25000 Besançon">Besançon</span><br> </span> <span class="arrival"> <span class="strong blueDark" data-toggle="tooltip" title="31200 Toulouse">Toulouse</span><br> </span> <input type="hidden" name="filterDateBeginAvailabilityValue" value="20/11/2026"> <input type="hidden" name="filterDateEndAvailabilityValue" value="22/11/2026"> </div> <div class="cell cell-price"><span class="price"><span>80</span>,00 €</span></div> </div>`;

test('parseListe lit les dates du nouveau bloc "availability" visible quand les champs cachés sont absents', () => {
  const r = CPDriiveMe.parseListe(CARTE_NOUVEAU_FORMAT);
  assert.equal(r.missions.length, 1, 'une mission doit être reconnue');
  const m = r.missions[0];
  assert.equal(m.external_id, '1234567');
  assert.ok(m.dates.pickup_start, 'pickup_start ne doit plus être vide');
  assert.ok(m.dates.pickup_end, 'pickup_end ne doit plus être vide');
  assert.match(m.dates.pickup_start, /^2026-11-2[56]T/, 'pickup_start doit correspondre au 26/11/2026 (heure Paris)');
  assert.match(m.dates.pickup_end, /^2026-12-0[12]T/, 'pickup_end doit correspondre au 02/12/2026 (heure Paris)');
  assert.notEqual(m.pickup_text, '', 'pickup_text ne doit plus être vide ("Date à préciser")');
});

test('parseListe lit toujours les champs cachés quand ils sont présents (ancien format)', () => {
  const r = CPDriiveMe.parseListe(CARTE_ANCIEN_FORMAT);
  assert.equal(r.missions.length, 1);
  const m = r.missions[0];
  assert.match(m.dates.pickup_start, /^2026-11-19T|^2026-11-20T/);
  assert.match(m.dates.pickup_end, /^2026-11-2[12]T/);
});

test('parseListe gère une disponibilité avec une seule date ("Départ du JJ/MM/AAAA" sans "au")', () => {
  const carte = CARTE_NOUVEAU_FORMAT.replace('Départ du 26/11/2026 au 02/12/2026', 'Départ du 26/11/2026');
  const r = CPDriiveMe.parseListe(carte);
  assert.equal(r.missions.length, 1);
  const m = r.missions[0];
  assert.ok(m.dates.pickup_start);
  assert.ok(m.dates.pickup_end, 'doit retomber sur la même date quand "au" est absent');
});
