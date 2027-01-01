'use strict';
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function sameVia(o,t){if(!t.connections)return true;return Array.isArray(t.via)&&Array.isArray(o.via)&&t.via.length===t.connections&&o.via.length===t.via.length&&t.via.every((v,i)=>norm(v)&&norm(v)===norm(o.via[i]));}
function matchFare(offers,train){
 if(!train.origin||!train.destination||!train.departure||!train.arrivalTime||!Number.isInteger(train.connections))return null;
 const matches=offers.filter(o=>o.origin===train.origin&&o.destination===train.destination&&o.departure===train.departure&&o.arrivalTime===train.arrivalTime&&o.connections===train.connections&&sameVia(o,train)&&o.source==='mappy'&&o.cardCode===null&&Number.isSafeInteger(o.cents)&&o.cents>0);
 return matches.sort((a,b)=>a.cents-b.cents)[0]||null;
}
// A station registry entry may contain several official UICs for the same station.
// A single UIC may match its group; two groups must contain exactly the same codes.
function uicSet(value){
 const s=String(value??'').trim();
 return /^\d{8}(?:\s*;\s*\d{8})*$/.test(s)?new Set(s.split(/\s*;\s*/)):null;
}
function sameStation(a,b){
 const x=uicSet(a),y=uicSet(b);if(!x||!y)return false;
 if(x.size===1||y.size===1)return [...x].some(v=>y.has(v));
 return x.size===y.size&&[...x].every(v=>y.has(v));
}
function matchFareByUic(offers,train){
 if(!uicSet(train.originUic)||!uicSet(train.destinationUic)||sameStation(train.originUic,train.destinationUic))return null;
 const matches=offers.filter(o=>sameStation(o.stationIdentity?.originUic,train.originUic)&&sameStation(o.stationIdentity?.destinationUic,train.destinationUic)&&(!train.originCode||o.origin===train.originCode)&&(!train.destinationCode||o.destination===train.destinationCode)&&matchFare([o],{...train,origin:o.origin,destination:o.destination}));
 return matches.sort((a,b)=>a.cents-b.cents)[0]||null;
}
module.exports={matchFare,matchFareByUic,sameStation,uicSet};
if(require.main===module){
 const a=require('node:assert/strict');
 const t={origin:'FRNCY',destination:'FRLPD',departure:'2027-01-02-06-52',arrivalTime:'08:53',connections:0};
 const o={...t,cents:3490,source:'mappy',cardCode:null};
 a.equal(matchFare([o],t).cents,3490);
 for(const [k,v] of Object.entries({origin:'OTHER',destination:'OTHER',departure:'2027-01-03-06-52',arrivalTime:'09:53',connections:1}))a.equal(matchFare([o],{...t,[k]:v}),null);
 a.equal(matchFare([{...o,cardCode:'liberte'}],t),null);
 const u={...t,originUic:'87746008',destinationUic:'87723197'};
 const identified={...o,stationIdentity:{originUic:u.originUic,destinationUic:u.destinationUic}};
 a.equal(matchFareByUic([identified],u).cents,3490);
 a.equal(matchFareByUic([identified],{...u,destinationUic:'87722025'}),null);
 a.equal(matchFareByUic([o],u),null);
 const c={...t,connections:1,via:['Aix-les-Bains']};
 a.equal(matchFare([{...o,connections:1}],c),null);
 a.equal(matchFare([{...o,connections:1,via:['Chambéry']}],c),null);
 a.equal(matchFare([{...o,connections:1,via:['Aix les Bains']}],c).cents,3490);
 const paris={origin:'FRQAM',destination:'FRPNO',departure:'2027-01-02-09-20',arrivalTime:'10:54',connections:0,cents:2590,source:'mappy',cardCode:null,stationIdentity:{originUic:'87313874',destinationUic:'87271031;87271023;87271007'}};
 for(const destinationUic of ['87271031','87271023','87271007'])a.equal(matchFareByUic([paris],{...paris,originUic:'87313874',destinationUic}).cents,2590);
 a.equal(matchFareByUic([paris],{...paris,originUic:'87313049',destinationUic:'87271007'}),null);
 a.equal(matchFareByUic([paris],{...paris,originUic:'87313874',destinationUic:'87723197'}),null);
 a.equal(matchFareByUic([paris],{...paris,originUic:'87313874',destinationUic:'87271007;87271031;87271023',originCode:'FRQAM',destinationCode:'FRPNO'}).cents,2590);
 a.equal(matchFareByUic([paris],{...paris,originUic:'87313049',destinationUic:'87271031;87271023;87271007'}),null);
 a.equal(matchFareByUic([paris],{...paris,originUic:'87313874',destinationUic:'87271031;87723197'}),null);
 a.equal(matchFareByUic([paris],{...paris,originUic:'87313874',destinationUic:'87271031;text'}),null);
 a.equal(matchFareByUic([paris],{...paris,originUic:'87313874',destinationUic:'87271007',destinationCode:'FRPLY'}),null);
 console.log('Exact train fare matching tests passed');
}
