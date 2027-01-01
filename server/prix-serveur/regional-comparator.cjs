'use strict';
const {cardsFromSettings}=require('./cartes-reglages.cjs');
const {rate}=require('./national-ter-2027.cjs');
const {hdfRate}=require('./hdf-card-rules.cjs');
const {estimateFluo}=require('./fluo-card-rules.cjs');
const {aleopRate}=require('./aleop-card-rules.cjs');
const {tempoRate}=require('./tempo-card-rules.cjs');
const {remiRate}=require('./remi-card-rules.cjs');
const {breizhgoFare}=require('./breizhgo-card-rules.cjs');
const {aquitaineRate}=require('./aquitaine-card-rules.cjs');
const {mobigoRate}=require('./mobigo-card-rules.cjs');
const {lioRate}=require('./lio-card-rules.cjs');
const {zouRate}=require('./zou-card-rules.cjs');
function estimate(t){
 if(t.travelClass!==2||t.serviceType!=='TER'||t.fromRegion!==t.toRegion)return null;
 const special=t.fromRegion==='grand_est'?estimateFluo(t):t.fromRegion==='bretagne'?breizhgoFare(t):null;
 if(special)return {...special,verified:false,cardCode:t.card};
 if(t.baseType!=='official_normal_fare'||!Number.isSafeInteger(t.normalFareCents)||t.normalFareCents<=0)return null;
 if(t.service==='NOMAD_RESA')return null;
 const fn={hdf:hdfRate,pays_de_la_loire:aleopRate,normandie:tempoRate,centre_val_de_loire:remiRate,nouvelle_aquitaine:aquitaineRate,bourgogne_franche_comte:mobigoRate,occitanie:lioRate,paca:zouRate}[t.fromRegion];
 const national=['avantage_jeune','avantage_adulte','avantage_senior','liberte'].includes(t.card);
 const n=national?rate(t):fn?fn(t):null;
 if(!Number.isFinite(n)||n<=0||n>100)return null;
 return {cardCode:t.card,cents:Math.round(t.normalFareCents*(100-n)/100),rate:n,verified:false,source:'Regional tariff estimate; commercial price pending'};
}
function compare(trip,cards=[]){
 const estimates=cards.map(c=>estimate({...trip,card:c.code})).filter(Boolean).sort((a,b)=>a.cents-b.cents);
 return {estimates,bestEstimate:estimates[0]??null};
}
function compareForConvoyeur(trip,settings){return compare(trip,cardsFromSettings(settings,trip.date));}
module.exports={estimate,compare,compareForConvoyeur};
if(require.main===module){
 const a=require('node:assert/strict'),t={serviceType:'TER',service:'TER',travelClass:2,fromRegion:'hdf',toRegion:'hdf',scope:'intraregional_hdf',date:'2027-01-02',normalFareCents:2600,baseType:'official_normal_fare'};
 a.equal(compare(t,[{code:'avantage_adulte'},{code:'hdf_ter'}]).bestEstimate.cents,1300);
 a.equal(compare({...t,baseType:'mappy'},[{code:'hdf_ter'}]).bestEstimate,null);
 a.equal(compare(t,[{code:'hdf_ter'}]).bestEstimate.verified,false);
 a.equal(compareForConvoyeur(t,{cartes_sncf:[{code:'hdf_ter',validUntil:'2026-12-31'},{code:'avantage_adulte'}]}).bestEstimate.cents,1950);
 a.equal(compareForConvoyeur(t,{carte_sncf:'hdf_ter',cartes_sncf:[]}).bestEstimate,null);
 console.log('Regional comparator tests passed');
}
