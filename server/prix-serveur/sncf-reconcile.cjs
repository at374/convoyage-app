'use strict';
// A schedule match is evidence, not proof of the commercial fare.
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const fields=['originUic','destinationUic','departure','arrivalTime','connections'];
function reconcile(offer,target,schedules){
 if(!offer||!target||!Array.isArray(schedules)||!Number.isSafeInteger(offer.cents)||offer.cents<=0||offer.source!=='mappy'||offer.cardCode!==null)return null;
 if(!/^\d{8}$/.test(target.originUic)||!/^\d{8}$/.test(target.destinationUic)||!Number.isInteger(target.connections)||target.connections<1)return null;
 const observed={...offer,originUic:offer.stationIdentity?.originUic,destinationUic:offer.stationIdentity?.destinationUic};
 if(!fields.every(k=>observed[k]===target[k]))return null;
 const matches=schedules.filter(s=>fields.every(k=>s[k]===target[k]));
 if(matches.length!==1)return null;
 const s=matches[0];
 if(!Array.isArray(s.via)||!Array.isArray(target.via)||s.via.length!==target.connections||target.via.length!==target.connections||!s.via.every((v,i)=>norm(v)&&norm(v)===norm(target.via[i])))return null;
 if(Array.isArray(offer.via)&&offer.via.length&& (offer.via.length!==s.via.length||!offer.via.every((v,i)=>norm(v)===norm(s.via[i]))))return null;
 return {...offer,via:s.via,verified:false,evidence:'unique_sncf_schedule_candidate'};
}
module.exports={reconcile};
if(require.main===module){
 const a=require('node:assert/strict');
 const t={originUic:'87746008',destinationUic:'87723197',departure:'2027-01-02-10-39',arrivalTime:'13:10',connections:1,via:['Aix-les-Bains']};
 const o={departure:t.departure,arrivalTime:t.arrivalTime,connections:1,stationIdentity:{originUic:t.originUic,destinationUic:t.destinationUic},cents:3390,source:'mappy',cardCode:null};
 a.equal(reconcile(o,t,[t]).verified,false);
 a.equal(reconcile(o,t,[t,t]),null);
 a.equal(reconcile(o,t,[]),null);
 a.equal(reconcile(o,t,[{...t,via:['Chambery']}]),null);
 a.equal(reconcile({...o,via:['Chambery']},t,[t]),null);
 console.log('SNCF reconciliation tests passed');
}
