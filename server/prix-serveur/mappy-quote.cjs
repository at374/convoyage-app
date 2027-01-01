'use strict';
const {matchFareByUic}=require('./mappy-match.cjs');
const {resolveStation}=require('./station-codes.cjs');
const {stationPairQueries}=require('./mappy-search.cjs');
const {mappySearchTime}=require('./mappy-window.cjs');
// Public Mappy place labels checked on the actual site. Plain city names can
// point to a city centre or another station and hide the expected train.
const MAPPY_LABELS={FRNCY:'Annecy Gare',FRLPD:'Lyon Part-Dieu',FRQAM:'Amiens Gare',FRPNO:'Paris Gare du Nord',FRLPE:'Lyon Perrache Gare',FRGNB:'Grenoble Gare'};
const stations=require('./stations-sncf.json');
// Prices from Mappy are valid for one exact public train itinerary, not for nearby stations or departures.
function requestedMappyTrain(a,rows=stations){
 const t=a?.train;
 if(!t||typeof a.origin!=='string'||typeof a.destination!=='string'||a.origin.length>160||a.destination.length>160)return null;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(a.date||'')||!/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time||'')||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.arrivalTime||'')||t.arrivalTime<=a.time||
    t.departure!==a.date+'-'+a.time.replace(':','-')||!Number.isSafeInteger(t.connections)||t.connections<0||
    !Array.isArray(t.via)||t.via.length!==t.connections||t.via.some(v=>typeof v!=='string'||!v.trim()))return null;
 const from=resolveStation(a.origin,rows),to=resolveStation(a.destination,rows);
 if(!from||!to)return null;
 return {...t,originUic:String(from.uic),destinationUic:String(to.uic),originCode:from.commercialCode,destinationCode:to.commercialCode};
}
function matchRequestedMappyFare(offers,a,rows=stations){
 const target=requestedMappyTrain(a,rows);
 return target?matchFareByUic(offers,target):null;
}
function mappyQuoteSearchArgs(a,rows=stations){
 const target=requestedMappyTrain(a,rows);
 if(!target)return null;
 const pair=stationPairQueries(a.origin,a.destination,rows);
 if(!pair)return null;
 const official=pair.queries.at(-1);
 const label=(station,i)=>{
  const preferred=MAPPY_LABELS[station.commercialCode]||official[i];
  return String(resolveStation(preferred,rows)?.uic)===String(station.uic)?preferred:String(station.uic);
 };
 return {origin:label(pair.from,0),destination:label(pair.to,1),date:a.date,time:mappySearchTime(a.time,true)};
}
module.exports={requestedMappyTrain,matchRequestedMappyFare,mappyQuoteSearchArgs};
if(require.main===module){
 const a=require('node:assert/strict');
 const rows=[{name:'Annecy',uic:'87746008'},{name:'Lyon Part Dieu',uic:'87723197'},{name:'Lyon Perrache',uic:'87722025'}];
 const req={origin:'Annecy',destination:'Lyon Part Dieu',date:'2027-01-02',time:'06:52',train:{departure:'2027-01-02-06-52',arrivalTime:'08:53',connections:0,via:[]}};
 const offer={origin:'FRNCY',destination:'FRLPD',departure:req.train.departure,arrivalTime:req.train.arrivalTime,connections:0,cents:3490,source:'mappy',cardCode:null,stationIdentity:{originUic:'87746008',destinationUic:'87723197'}};
 a.equal(matchRequestedMappyFare([offer],req,rows).cents,3490);
 a.deepEqual(mappyQuoteSearchArgs(req,rows),{origin:'Annecy Gare',destination:'Lyon Part-Dieu',date:'2027-01-02',time:'06:07'});
 a.equal(mappyQuoteSearchArgs({...req,origin:'Lyon'},rows),null);
 a.equal(mappyQuoteSearchArgs({...req,time:'06:53'},rows),null);
 const north=[{name:'Amiens',uic:'87313874'},{name:'Paris Gare du Nord',uic:'87271031;87271023;87271007'}];
 const northReq={origin:'Amiens',destination:'Paris Nord',date:'2027-01-02',time:'09:20',train:{departure:'2027-01-02-09-20',arrivalTime:'10:54',connections:0,via:[]}};
 a.deepEqual(mappyQuoteSearchArgs(northReq,north),{origin:'Amiens Gare',destination:'Paris Gare du Nord',date:'2027-01-02',time:'08:35'});
 a.equal(matchRequestedMappyFare([offer],{...req,destination:'Lyon Perrache'},rows),null);
 a.equal(matchRequestedMappyFare([offer],{...req,time:'06:53'},rows),null);
 a.equal(matchRequestedMappyFare([offer],{...req,train:{...req.train,arrivalTime:'08:54'}},rows),null);
 a.equal(matchRequestedMappyFare([offer],{...req,train:{...req.train,connections:1,via:['Aix-les-Bains']}},rows),null);
 a.equal(matchRequestedMappyFare([offer],{...req,date:'2027-01-03'},rows),null);
 a.equal(matchRequestedMappyFare([{...offer,cardCode:'liberte'}],req,rows),null);
 console.log('Exact Mappy request-to-fare validation passed');
}

