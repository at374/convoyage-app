const test = require('node:test');
const assert = require('node:assert/strict');
const dm = require('../server/driiveme-sync-deploy/driiveme-vendor/driiveme.js');
const card = (a,b) => '<div class="block-trajet"><span class="departure">'+a+'</span><span class="arrival">'+b+'</span><a href="/fr-FR/mission/wien-ferney-details-5397899.html">Voir</a></div>';
const city = (cp,name,zone=name) => '<span title="'+cp+' '+name+'">'+zone+'</span>';
test('5397899: Austrian departure never becomes French arrival',()=>{
 const [m] = dm.parseListe(card(city('1010','Wien'),city('01210','Ferney-Voltaire'))).missions;
 assert.equal(m.external_id,'5397899');
 assert.equal(m.from,'Wien'); assert.equal(m.to,'Ferney-Voltaire');
 assert.equal(m.origin.country_code,'AT'); assert.equal(m.from_department,null);
 assert.equal(m.to_department,'01');
});
test('missing departure must not borrow arrival title',()=>{
 assert.equal(dm.parseListe(card('Wien',city('01210','Ferney-Voltaire'))).missions.length,0);
});
test('German city and Swiss four-digit postcode',()=>{
 const [m] = dm.parseListe(card(city('80331','München'),city('1201','Genève','Suisse'))).missions;
 assert.equal(m.origin.country_code,'DE'); assert.equal(m.destination.country_code,'CH');
 assert.equal(m.from_department,null); assert.equal(m.to_department,null);
});
test('detail parser keeps four-digit Austrian address on departure side',()=>{
 const m=dm.parseInfos('<p>Trajet</p><p>A</p><p>Garage</p><p>Rue 1</p><p>1010 Wien</p><p>Autriche</p><p>B</p><p>Garage</p><p>Rue 2</p><p>01210 Ferney-Voltaire</p><p>France</p><p>Disponibilité</p>');
 assert.equal(m.origin.city,'Wien'); assert.equal(m.origin.country_code,'AT');
 assert.equal(m.destination.city,'Ferney-Voltaire'); assert.equal(m.destination.country_code,'FR');
});
test('ordinary French endpoints remain distinct',()=>{
 const [m]=dm.parseListe(card(city('74000','Annecy'),city('69002','Lyon'))).missions;
 assert.equal(m.from,'Annecy'); assert.equal(m.to,'Lyon');
 assert.equal(m.from_department,'74'); assert.equal(m.to_department,'69');
});

test('audit: Salzburg and Hörsching retain Austrian departure',()=>{
 for(const [cp,name] of [['5020','Salzburg'],['4063','Hörsching']]){
  const [m]=dm.parseListe(card(city(cp,name),city('79241','Ihringen','Allemagne'))).missions;
  assert.equal(m.from,name); assert.equal(m.origin.country_code,'AT');
  assert.equal(m.destination.country_code,'DE'); assert.equal(m.from_department,null);
 }
});
test('audit: Andorran alphanumeric postal code',()=>{
 const [m]=dm.parseListe(card(city('AD600','Sant Julià de Lòria'),city('66000','Perpignan'))).missions;
 assert.equal(m.from,'Sant Julià de Lòria'); assert.equal(m.origin.country_code,'AD');
 assert.equal(m.from_department,null); assert.equal(m.to,'Perpignan');
});
