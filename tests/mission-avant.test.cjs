const {test}=require('node:test');
const assert=require('node:assert/strict');
global.CPGeo={coordonnees:(m,side)=>m[side],volOiseauKm:(a,b)=>Math.hypot(a.lat-b.lat,a.lng-b.lng)*111,routeKm:(a,b)=>Math.round(Math.hypot(a.lat-b.lat,a.lng-b.lng)*111*1.25)};
global.CPCalc={VITESSE_CONDUITE:70,liaisonMoinsChere:(km,r,h)=>h>=0?{km,heures:0,cout:0,mode:'sur place'}:null,rentabiliteComplete:()=>({parHeure:0,net:0}),dureeEstimee:()=>({heures:1,estimee:true})};
const RT=require('../retours.js');
const p=(lat,precision='gps')=>({lat,lng:6,precision});
const time=h=>`2026-12-07T${h}:00+01:00`;
const target={platform:'Hiflow',external_id:'2',kind:'disponible',origin:p(45),destination:p(47),pickup_start:time('09:00'),delivery_end:time('17:00'),distance_km:350};
const first={platform:'DriiveMe',external_id:'1',kind:'disponible',origin:p(44),destination:p(45),pickup_start:time('08:00'),delivery_end:time('23:59'),distance_km:100};
const opts={maintenant:Date.parse(time('06:00')),dureeSansPeageH:5.5,dureesAvant:{'DriiveMe|1':2}};
const search=(c=first,m=target)=>RT.avants(m,[c],{marge_minutes:60},opts);
test('same GPS: five minutes and delayed pickup',()=>{const [x]=search();assert.equal(x.margeMinutes,5);assert.equal(x.pickupPropose,Date.parse(time('10:05')));assert.equal(x.pickupLimite,Date.parse(time('11:30')));});
test('nearby GPS: ten minutes plus walking',()=>{const [x]=search({...first,destination:p(45.002)});assert.equal(x.margeMinutes,10);assert.ok(x.pickupPropose>Date.parse(time('10:10')));});
test('approximate coordinates retain ordinary margin',()=>assert.equal(search({...first,destination:p(45,'ville')})[0].margeMinutes,60));
test('explicit pickup deadline is respected',()=>assert.equal(search(first,{...target,pickup_end:time('10:00')}).length,0));
test('delivery deadline cannot be exceeded',()=>assert.equal(search(first,{...target,delivery_end:time('15:00')}).length,0));
test('outside 50 km excluded',()=>assert.equal(search({...first,destination:p(46)}).length,0));
test('other day excluded',()=>assert.equal(search({...first,pickup_start:'2026-12-06T08:00:00+01:00'}).length,0));
test('own mission excluded',()=>assert.equal(search({...first,platform:target.platform,external_id:target.external_id}).length,0));

test('agenda conflict during second convoyage excluded',()=>{const conflict={platform:'Otoqi',external_id:'3',kind:'acceptee',pickup_start:time('13:00'),delivery_end:time('14:00')};assert.equal(RT.avants(target,[first],{marge_minutes:60},{...opts,acceptees:[conflict]}).length,0);});
test('agenda appointment after both deliveries allowed',()=>{const conflict={platform:'Otoqi',external_id:'3',kind:'acceptee',pickup_start:time('16:00'),delivery_end:time('18:00')};assert.equal(RT.avants(target,[first],{marge_minutes:60},{...opts,acceptees:[conflict]}).length,1);});

const trajet=(a,b)=>({departure:time(a),arrival:time(b)});
const checkAt=(h,agenda=[])=>RT.verifierJonctionAvant(target,search()[0],Date.parse(time(h)),agenda);
test('real junction recalculates both pickup and delivery',()=>{const c=checkAt('10:45');assert.equal(c.pickup,Date.parse(time('10:50')));assert.equal(c.delivery,Date.parse(time('16:20')));});
test('real junction arriving after calculated deadline rejected',()=>assert.equal(checkAt('11:30'),null));
test('real junction cannot depart from a delivery not yet finished',()=>assert.equal(checkAt('09:59'),null));
test('real junction creates new agenda conflict after second pickup shifts',()=>{const conflict={platform:'Otoqi',external_id:'3',kind:'acceptee',pickup_start:time('16:00'),delivery_end:time('18:00')};assert.equal(checkAt('10:45',[conflict]),null);});
test('full same-day itinerary is compatible',()=>{const x=search()[0],c=checkAt('10:00');assert.equal(RT.verifierJourneeAvant(target,x,c,trajet('06:30','07:50'),trajet('15:45','17:00'),[]),true);});
test('home approach without adequate margin rejected',()=>assert.equal(RT.verifierJourneeAvant(target,search()[0],checkAt('10:00'),trajet('06:30','07:58'),trajet('15:45','17:00'),[]),false));
test('return departing before actual delivery rejected',()=>assert.equal(RT.verifierJourneeAvant(target,search()[0],checkAt('10:00'),trajet('06:30','07:50'),trajet('15:00','17:00'),[]),false));
test('return next day rejected for same-day itinerary',()=>assert.equal(RT.verifierJourneeAvant(target,search()[0],checkAt('10:00'),trajet('06:30','07:50'),{departure:time('23:30'),arrival:'2026-12-08T00:30:00+01:00'},[]),false));
test('agenda conflict during approach or home return rejected',()=>{const x=search()[0],c=checkAt('10:00');for(const [a,b] of [['07:00','07:30'],['16:00','16:30']]){const busy={platform:'Otoqi',external_id:'3',kind:'acceptee',pickup_start:time(a),delivery_end:time(b)};assert.equal(RT.verifierJourneeAvant(target,x,c,trajet('06:30','07:50'),trajet('15:45','17:00'),[busy]),false);}});

const openings=(...slots)=>({'2026-12-07':{verifie:true,creneaux:slots.map(([a,b])=>({debut:time(a),fin:time(b)}))}});
const morning=openings(['08:00','12:00'],['14:00','18:00']);
const withHours=(m,origin=morning,destination=morning)=>({...m,horaires_ouverture:{origin,destination}});
test('unknown opening hours never confirmed',()=>{const x=search()[0];assert.equal(x.horairesConfirmes,false);assert.equal(checkAt('10:00').horairesConfirmes,false);});
test('closed establishment rejects combination',()=>assert.equal(search(withHours(first,openings(),morning)).length,0));
test('lunch closure delays pickup until reopening',()=>{const h=RT.ouverture(withHours(target),'origin',Date.parse(time('12:15')),Date.parse(time('16:00')));assert.equal(h.t,Date.parse(time('14:00')));assert.equal(h.confirme,true);});
test('reopening after pickup deadline rejects combination',()=>assert.equal(search(first,withHours(target,openings(['14:00','18:00']),morning)).length,0));
test('all four verified establishments confirm opening hours',()=>{const m=withHours(target),c=withHours(first),x=search(c,m)[0];assert.equal(x.horairesConfirmes,true);assert.equal(RT.verifierJonctionAvant(m,x,Date.parse(time('10:00')),[]).horairesConfirmes,true);});
test('one unknown delivery establishment prevents confirmation',()=>{const m=withHours(target,morning,{});assert.equal(search(withHours(first),m)[0].horairesConfirmes,false);});
test('first pickup postponed to opening within platform window',()=>{const c=withHours({...first,pickup_end:time('11:00')},openings(['09:00','12:00']),morning);const x=search(c,withHours(target))[0];assert.equal(x.pickupAvant,Date.parse(time('09:00')));assert.equal(x.finMission,Date.parse(time('11:00')));});
test('actual arrival after closing waits for reopening, then respects delivery deadline',()=>{const m=withHours(target,openings(['09:00','10:15'],['14:00','18:00']),morning);const x=search(withHours(first),m)[0];assert.equal(RT.verifierJonctionAvant(m,x,Date.parse(time('10:20')),[]),null);});

test('explicit platform pickup start takes priority over earlier opening',()=>{const m=withHours(target,openings(['08:00','12:00']),morning);assert.equal(RT.debutPriseEnCharge(m),Date.parse(time('09:00')));});
test('midnight placeholder without hours defaults to 09:00',()=>assert.equal(RT.debutPriseEnCharge({...first,pickup_start:time('00:00')}),Date.parse(time('09:00'))));
test('midnight placeholder with verified opening uses actual opening',()=>{const c=withHours({...first,pickup_start:time('00:00'),pickup_end:time('11:00')},openings(['08:30','12:00']),morning);const x=search(c,withHours(target))[0];assert.equal(x.pickupAvant,Date.parse(time('08:30')));});
test('midnight placeholder without hours retains unconfirmed status',()=>{const c={...first,pickup_start:time('00:00'),pickup_end:time('11:00')};const x=search(c)[0];assert.equal(x.pickupAvant,Date.parse(time('09:00')));assert.equal(x.horairesConfirmes,false);});
test('explicit delivery start respected even if establishment opens earlier',()=>{const m=withHours({...target,delivery_start:time('16:30')},morning,morning);const x=search(withHours(first),m)[0];assert.equal(x.finCible,Date.parse(time('16:30')));});


const HE=require('../horaires-etablissements.js');
const heDay='2026-12-07';
const heAddress={street:'28 Rue de la Poterie',city:'Mauléon',postal_code:'79700',country:'France'};
const heMission={...first,origin:heAddress,pickup_start:time('00:00'),pickup_end:time('18:00')};
const heReference={etablissements:[{nom:'Garage test',pays:'FR',code_postal:'79700',ville:'Mauléon',rue:'28 Rue de la Poterie',source:'https://example.org/horaires',horaires_habituels:{lun_ven:[['08:30','12:00'],['14:00','18:00']],dim:[]}}]};
const heNow=Date.parse('2026-12-02T12:00:00Z');
test('establishment key normalizes France and FR',()=>assert.equal(HE.key(heMission,'origin'),HE.key({...heMission,origin:{...heAddress,country:'FR'}},'origin')));
test('catalogue refuses different street number or missing house number',()=>{
  for(const street of ['29 Rue de la Poterie','Rue de la Poterie'])assert.equal(HE.reference({...heMission,origin:{...heAddress,street}},'origin',heReference),null);
});
test('catalogue refuses ambiguous duplicate establishment addresses',()=>assert.equal(HE.reference(heMission,'origin',{etablissements:[...heReference.etablissements,...heReference.etablissements]}),null));
test('Paris local time respects winter and summer UTC offset',()=>{
  assert.equal(HE.heureLocale('2026-12-07','08:30'),'2026-12-07T07:30:00.000Z');
  assert.equal(HE.heureLocale('2026-07-06','08:30'),'2026-07-06T06:30:00.000Z');
});
test('catalogue produces indicative windows and preserves midday closure',()=>{
  const m=HE.enrichCatalogue(heMission,{},heReference,heNow);
  const rec=m.horaires_ouverture.origin[heDay];
  assert.equal(rec.verifie,false);assert.equal(rec.indicatif,true);assert.equal(rec.creneaux.length,2);
  assert.deepEqual(RT.ouverture(m,'origin',Date.parse(time('12:30'))),{t:Date.parse(time('14:00')),confirme:false});
});
test('verified date-specific closure overrides ordinary opening',()=>{
  const rec={verifie:true,source:'https://example.org/exception',verifie_le:'2026-12-01T10:00:00Z',expire_le:'2026-12-08T10:00:00Z',creneaux:[]};
  const m=HE.enrichCatalogue(heMission,{[HE.key(heMission,'origin')]:{retrait:{[heDay]:rec}}},heReference,heNow);
  assert.equal(m.horaires_ouverture.origin[heDay].verifie,true);
  assert.equal(RT.ouverture(m,'origin',Date.parse(time('09:00'))).t,null);
});
test('expired verified record falls back to unconfirmed catalogue',()=>{
  const rec={verifie:true,source:'https://example.org/exception',verifie_le:'2026-12-01T10:00:00Z',expire_le:'2026-12-02T10:00:00Z',creneaux:[]};
  const m=HE.enrichCatalogue(heMission,{[HE.key(heMission,'origin')]:{retrait:{[heDay]:rec}}},heReference,heNow);
  assert.equal(m.horaires_ouverture.origin[heDay].verifie,false);
});
test('mandatory pickup appointment never inferred from regular opening hours',()=>{
  const ref={etablissements:[{...heReference.etablissements[0],retrait:{rendez_vous_obligatoire:true}}]};
  assert.equal(HE.enrichCatalogue(heMission,{},ref,heNow).horaires_ouverture.origin[heDay],undefined);
});

test('pickup and delivery cache records remain independent at the same address',()=>{
  const rec={verifie:true,source:'https://example.org/retrait',verifie_le:'2026-12-01T10:00:00Z',expire_le:'2026-12-08T10:00:00Z',creneaux:[]};
  const m=HE.enrich({...heMission,destination:heAddress},{[HE.key(heMission,'origin')]:{retrait:{[heDay]:rec}}},heNow);
  assert.equal(m.horaires_ouverture.origin[heDay].verifie,true);
  assert.equal(m.horaires_ouverture.destination[heDay],undefined);
});
test('legacy cache without service identity cannot confirm either operation',()=>{
  const rec={verifie:true,source:'https://example.org/old',verifie_le:'2026-12-01T10:00:00Z',expire_le:'2026-12-08T10:00:00Z',creneaux:[]};
  const m=HE.enrich(heMission,{[HE.key(heMission,'origin')]:{[heDay]:rec}},heNow);
  assert.equal(m.horaires_ouverture.origin[heDay],undefined);
});


const {extractEvidence}=require('../server/horaires-sites-officiels.cjs');
const {createCollector,publicIPv4}=require('../server/horaires-collecte-sites.cjs');
const officialUrl='https://garage.example.com/contact';
const officialHtml='<script type="application/ld+json">{"name":"Garage Test","openingHours":["Mo-Fr 08:00-12:00","Mo-Fr 14:00-18:00"]}</script><p>Retrait des véhicules sur rendez-vous obligatoire.</p>';
test('official page extracts structured hours and appointment evidence without confirmation',()=>{
  const r=extractEvidence(officialHtml,officialUrl);
  assert.equal(r.verifie,false);assert.equal(r.structured.length,1);
  assert.ok(r.evidence.some(x=>x.includes('rendez-vous obligatoire')));
});
test('collector refuses private and special-use IP addresses',()=>{
  for(const ip of ['127.0.0.1','10.1.2.3','169.254.169.254','192.168.1.1','172.16.0.1','100.64.0.1','::1'])assert.equal(publicIPv4(ip),false);
  assert.equal(publicIPv4('8.8.8.8'),true);
});
test('collector refuses pages outside approved list before DNS lookup',async()=>{
  const collect=createCollector({approvedPages:[officialUrl],lookup:async()=>{throw new Error('DNS must not run');}});
  await assert.rejects(collect('https://garage.example.com/other'),/Page non autorisée/);
});
test('collector refuses mixed public and private DNS answers',async()=>{
  const collect=createCollector({approvedPages:[officialUrl],lookup:async()=>[{address:'8.8.8.8'},{address:'127.0.0.1'}],fetchPage:async()=>{throw new Error('Must not download');}});
  await assert.rejects(collect(officialUrl),/Adresse réseau non publique/);
});
test('approved collector downloads pinned public address and preserves unverified status',async()=>{
  const collect=createCollector({approvedPages:[officialUrl],lookup:async()=>[{address:'8.8.8.8'}],fetchPage:async(u,ip)=>{assert.equal(u.href,officialUrl);assert.equal(ip,'8.8.8.8');return officialHtml;}});
  const result=await collect(officialUrl);
  assert.equal(result.verifie,false);assert.equal(result.source,officialUrl);
});

test('unnumbered logistics site requires explicit matching site identity',()=>{
  const ref={etablissements:[{nom:'BCAuto Enchères - DVTA Parc 2',site:'DVTA Parc 2',rue:'Impasse des Sables',ville:'Ingrandes',code_postal:'86220',pays:'FR'}]};
  const origin={street:'Impasse des Sables',city:'Ingrandes',postal_code:'86220',country:'France'};
  assert.equal(HE.reference({origin},'origin',ref),null);
  assert.equal(HE.reference({origin:{...origin,company:'BCA'}},'origin',ref),null);
  assert.equal(HE.reference({origin:{...origin,site:'DVTA Parc 2'}},'origin',ref),ref.etablissements[0]);
  assert.equal(HE.reference({origin:{...origin,site:'DVTA Parc 2',postal_code:'86221'}},'origin',ref),null);
});

test('unnumbered site has the same cache and registry key only when explicitly identified',()=>{
  const catalogue=require('../data/horaires-etablissements-sources.json');
  const {registreDepuisCatalogue}=require('../server/horaires-registre.cjs');
  const origin={street:'Impasse des Sables',city:'Ingrandes',postal_code:'86220',country:'France'};
  const m={...heMission,origin:{...origin,site:'DVTA Parc 2'}};
  const key=HE.key(m,'origin',catalogue);
  assert.ok(key);
  assert.equal(HE.key({...m,origin},'origin',catalogue),null);
  assert.ok(registreDepuisCatalogue(catalogue).some(e=>e.key===key));
  assert.ok(HE.recherches([m],{},heNow,catalogue).some(e=>e.key===key));
});

test('multi-day windows allow a mission before when the first common day is later than the selected mission start',()=>{
  const weekly={depart:{jours:{lundi:['09:00-12:00','13:00-17:00'],mardi:['09:00-12:00','14:00-17:00'],mercredi:['09:00-12:00','14:00-17:00'],jeudi:['09:00-12:00','13:00-17:00'],vendredi:['09:00-12:00','13:00-17:00'],samedi:null,dimanche:null}},arrivee:{jours:{lundi:['08:00-18:30'],mardi:['08:00-18:30'],mercredi:['08:00-18:30'],jeudi:['08:00-18:30'],vendredi:['08:00-18:30'],samedi:['08:00-18:30'],dimanche:['08:00-18:30']}}};
  const source={...target,external_id:'5391783',origin:p(45),destination:p(47),pickup_start:'2026-12-06T23:00:00Z',pickup_end:'2026-12-10T22:59:00Z',delivery_start:null,delivery_end:'2026-12-10T22:59:00Z',distance_km:164,horaires:{depart:{jours:{lundi:['08:00-18:30'],mardi:['08:00-18:30'],mercredi:['08:00-18:30'],jeudi:['08:00-18:30'],vendredi:['08:00-18:30']}},arrivee:{jours:{lundi:['08:00-12:00','13:00-16:00'],mardi:['08:00-12:00','13:00-16:00'],mercredi:['08:00-12:00','13:00-16:00'],jeudi:['08:00-12:00','13:00-16:00'],vendredi:['08:00-12:00','13:00-16:00']}}}};
  const candidate={...first,external_id:'5386300',origin:p(44),destination:p(45),pickup_start:'2026-12-07T23:00:00Z',pickup_end:'2026-12-10T22:59:00Z',delivery_start:null,delivery_end:'2026-12-10T22:59:00Z',distance_km:48,horaires:weekly};
  const x=RT.avants(source,[candidate],{marge_minutes:60},{...opts,maintenant:Date.parse('2026-12-07T18:00:00+01:00')});
  assert.equal(x.length,1);assert.equal(new Date(x[0].finMission).toISOString().slice(0,10),'2026-12-08');
});
test('multi-day windows allow a following mission when its pickup window starts before the actual junction day',()=>{
  const source={...first,external_id:'5386300',origin:p(44),destination:p(45),pickup_start:'2026-12-07T23:00:00Z',pickup_end:'2026-12-10T22:59:00Z',delivery_start:null,delivery_end:'2026-12-10T22:59:00Z',distance_km:48,horaires:{depart:{jours:{lundi:['09:00-12:00'],mardi:['09:00-12:00'],mercredi:['09:00-12:00']}},arrivee:{jours:{lundi:['08:00-18:30'],mardi:['08:00-18:30'],mercredi:['08:00-18:30']}}}};
  const candidate={...first,external_id:'5391783',origin:p(45),destination:p(47),pickup_start:'2026-12-06T23:00:00Z',pickup_end:'2026-12-10T22:59:00Z',delivery_start:null,delivery_end:'2026-12-10T22:59:00Z',distance_km:164,horaires:{depart:{jours:{lundi:['08:00-18:30'],mardi:['08:00-18:30'],mercredi:['08:00-18:30']}},arrivee:{jours:{lundi:['08:00-12:00','13:00-16:00'],mardi:['08:00-12:00','13:00-16:00'],mercredi:['08:00-12:00','13:00-16:00']}}}};
  const x=RT.retours(source,[candidate],{marge_minutes:5},{maintenant:Date.parse('2026-12-07T18:00:00+01:00')});
  assert.equal(x.compatibles.length,1);assert.equal(new Date(x.compatibles[0].arrivee).toISOString().slice(0,10),'2026-12-08');
});

test('mission avant follows the configured radius',()=>{const c={...first,destination:p(45.4)};assert.equal(RT.avants(target,[c],{marge_minutes:60,rayon_retour_km:80},opts).ecartes.horsZone,0);assert.equal(RT.avants(target,[c],{marge_minutes:60,rayon_retour_km:40},opts).ecartes.horsZone,1);});
test('mission avant reports why candidates are rejected',()=>{const r=search({...first,pickup_start:'2026-12-06T08:00:00+01:00'});assert.equal(r.ecartes.autreJour,1);});
test('mission avant ranks by hourly gain, not by junction cost',()=>{const old=global.CPCalc.rentabiliteComplete;global.CPCalc.rentabiliteComplete=m=>({connu:true,net:m.fee,parHeure:m.fee});try{const r=RT.avants(target,[{...first,fee:10},{...first,external_id:'9',fee:90}],{marge_minutes:60},{...opts,dureesAvant:{'DriiveMe|1':2,'DriiveMe|9':2}});assert.deepEqual(r.map(x=>x.mission.external_id),['9','1']);}finally{global.CPCalc.rentabiliteComplete=old;}});
test('chain total counts the home return only after the last mission',()=>{const old=global.CPCalc.rentabiliteComplete,vus=[];global.CPCalc.rentabiliteComplete=(m,r,o)=>{vus.push(o.retourKm);return{connu:true,net:50-(o.retourKm?20:0)};};try{const e=k=>({mission:{},liaison:{km:1},retourDomicileKm:k});assert.deepEqual(RT.totalChaine([e(300),e(40)],{}),{net:80,nombre:2,retourCompris:true});assert.deepEqual(vus,[null,40]);}finally{global.CPCalc.rentabiliteComplete=old;}});
