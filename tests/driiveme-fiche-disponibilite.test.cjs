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
