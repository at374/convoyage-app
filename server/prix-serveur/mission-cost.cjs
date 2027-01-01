'use strict';
function missionCost({revenueCents,legs=[],otherCosts=[],maxWalkMeters=3000}){
 const money=n=>Number.isSafeInteger(n)&&n>=0;
 const missing=legs.filter(l=>!money(l.cents)||l.verified!==true).map(l=>l.id);
 const walkKnown=legs.every(l=>Number.isFinite(l.walkMeters)&&l.walkMeters>=0);
 const walkMeters=walkKnown?legs.reduce((s,l)=>s+l.walkMeters,0):null;
 const complete=legs.length>0&&missing.length===0&&otherCosts.every(money)&&money(revenueCents);
 const costCents=complete?legs.reduce((s,l)=>s+l.cents,0)+otherCosts.reduce((s,n)=>s+n,0):null;
 return {missing,walkMeters,walkEligible:walkKnown&&walkMeters<=maxWalkMeters,costCents,netCents:complete?revenueCents-costCents:null};
}
module.exports={missionCost};
if(require.main===module){
 const a=require('node:assert/strict');
 const base={revenueCents:10000,legs:[{id:'aller',cents:3390,verified:true,walkMeters:1000},{id:'retour',cents:1695,verified:true,walkMeters:1500}],otherCosts:[500]};
 a.equal(missionCost(base).netCents,4415);
 a.equal(missionCost(base).walkEligible,true);
 a.equal(missionCost({...base,maxWalkMeters:2000}).walkEligible,false);
 a.equal(missionCost({...base,legs:[{id:'jonction',cents:null,walkMeters:0}]}).netCents,null);
 console.log('Synthetic mission cost tests passed');
}
