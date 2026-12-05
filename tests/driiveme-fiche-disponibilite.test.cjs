const {test}=require('node:test');
const assert=require('node:assert/strict');
const D=require('../server/driiveme-sync-deploy/driiveme-vendor/driiveme.js');
const dates='<div>Départ entre le <span class="strong">4 décembre</span><br><span>09:00</span><span class="strong">4 décembre</span><br><span>12:00</span></div><div>Arrivée entre le <span class="strong">4 décembre</span><br><span>14:00</span><span class="strong">4 décembre</span><br><span>17:00</span></div>';
test('positive detail availability requires booking control and mission dates',()=>{
  assert.equal(D.statutFiche(dates+'<button>Réserver</button>'),'disponible');
  assert.equal(D.statutFiche(dates+'<a href="/booking">Réserver ce trajet</a>'),'disponible');
});
test('ambiguous and login pages never prove availability or disappearance',()=>{
  for(const html of ['','<button>Réserver</button>',dates,dates+'<button disabled>Réserver</button>',dates+'<button aria-disabled="true">Réserver</button>',dates+'<button hidden>Réserver</button>',dates+'<!-- <button>Réserver</button> -->',dates+'<script>var x="<button>Réserver</button>";</script>',dates+'<div>Réservé</div>']) assert.equal(D.statutFiche(html),'incertain');
});

// 05/12/2026 (Laurent : « il vaut mieux enlever la fiche quand c'est écrit réservée ») : porté du lecteur
// Android (cerveau.js V2.26, éprouvé en production) — un mot « réservé(e) » isolé n'est retenu que si le
// verbe « réserver » n'apparaît NULLE PART ailleurs sur la page (bouton, texte, script...).
test('estReservee recognizes an isolated "réservé(e)" only when "réserver" appears nowhere on the page',()=>{
  assert.equal(D.estReservee('<div>Mission Réservée</div>'),true);
  assert.equal(D.estReservee('<div>reservee</div>'),true);
  assert.equal(D.estReservee(dates+'<div>Réservé</div>'),true);
});
test('estReservee refuses when the booking verb "réserver" appears anywhere, even elsewhere on the page',()=>{
  assert.equal(D.estReservee('<div>Réservée</div><button>Réserver cette mission</button>'),false);
  assert.equal(D.estReservee('<div>Réservée</div><script>var x="réserver";</script>'),false);
  assert.equal(D.estReservee(dates+'<button>Réserver</button>'),false);
});
test('estReservee never matches an unrelated word containing the same letters or the bare booking verb',()=>{
  assert.equal(D.estReservee('<div>Niveau du réservoir</div>'),false);
  assert.equal(D.estReservee('<button>Réserver</button>'),false);
  assert.equal(D.estReservee(''),false);
  assert.equal(D.estReservee(dates),false);
});
