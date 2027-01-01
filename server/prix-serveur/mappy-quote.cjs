'use strict';
const {matchFareByUic,sameStation}=require('./mappy-match.cjs');
const {resolveStation,resolveRailStation}=require('./station-codes.cjs');
const {stationPairQueries}=require('./mappy-search.cjs');
const {mappySearchTime}=require('./mappy-window.cjs');
// Public Mappy place labels checked on the actual site. Plain city names can
// point to a city centre or another station and hide the expected train.
const MAPPY_LABELS={FRNCY:'Annecy Gare',FRLPD:'Lyon Part-Dieu',FRQAM:'Amiens Gare',FRPNO:'Paris Gare du Nord',FRLPE:'Lyon Perrache Gare',FRGNB:'Grenoble Gare'};
const stations=require('./stations-sncf.json');
// Prices from Mappy are valid for one exact public train itinerary, not for nearby stations or departures.
function inspectRequestedMappyTrain(a,rows=stations){
 const t=a?.train;
 if(!t||typeof a.origin!=='string'||typeof a.destination!=='string'||!a.origin.trim()||!a.destination.trim()||a.origin.length>160||a.destination.length>160)return {reason:'invalidIdentity'};
 if(!/^\d{4}-\d{2}-\d{2}$/.test(a.date||'')||!/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time||'')||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.arrivalTime||'')||t.arrivalTime<=a.time||
    t.departure!==a.date+'-'+a.time.replace(':','-'))return {reason:'invalidTime'};
 if(!Number.isSafeInteger(t.connections)||t.connections<0||!Array.isArray(t.via)||t.via.length!==t.connections||t.via.some(v=>typeof v!=='string'||!v.trim()))return {reason:'invalidVia'};
 const from=resolveRailStation(a.origin,a.originPoint,rows),to=resolveRailStation(a.destination,a.destinationPoint,rows);
 if(!from.station||!to.station)return {reason:'invalidStation',...(from.station?{}:{originReason:from.reason}),...(to.station?{}:{destinationReason:to.reason})};
 if(sameStation(from.station.uic,to.station.uic))return {reason:'sameStation'};
 const target={...t,originUic:String(from.station.uic),destinationUic:String(to.station.uic),originCode:from.station.commercialCode,destinationCode:to.station.commercialCode};
 return {target,from:from.station,to:to.station,originMethod:from.method,destinationMethod:to.method};
}
function requestedMappyTrain(a,rows=stations){
 return inspectRequestedMappyTrain(a,rows).target||null;
}
function matchRequestedMappyFare(offers,a,rows=stations){
 const info=inspectRequestedMappyTrain(a,rows);
 if(!info.target)return null;
 const offer=matchFareByUic(offers,info.target);
 if(!offer)return null;
 const pointResolved=info.originMethod==='point'||info.destinationMethod==='point';
 const shareableCanonical=sameStation(resolveStation(info.from.name,rows)?.uic,info.from.uic)&&sameStation(resolveStation(info.to.name,rows)?.uic,info.to.uic);
 return {...offer,canonicalOrigin:info.from.name,canonicalDestination:info.to.name,pointResolved,shareableCanonical};
}
function mappyQuoteSearchArgs(a,rows=stations,info=inspectRequestedMappyTrain(a,rows)){
 if(!info.target)return null;
 // Use the resolved public station, not the original private application label
 // or any coordinate, in the external Mappy query.
 const id=r=>String(r.uic).split(';')[0].trim();
 const pair=stationPairQueries(id(info.from),id(info.to),rows);
 if(!pair)return null;
 const official=pair.official;
 const label=(station,i)=>{
  const preferred=MAPPY_LABELS[station.commercialCode]||official[i];
  return sameStation(resolveStation(preferred,rows)?.uic,station.uic)?preferred:id(station);
 };
 return {origin:label(pair.from,0),destination:label(pair.to,1),date:a.date,time:mappySearchTime(a.time,true),prefill:true};
}
module.exports={inspectRequestedMappyTrain,requestedMappyTrain,matchRequestedMappyFare,mappyQuoteSearchArgs};
if(require.main===module){
 const a=require('node:assert/strict');
 const rows=[{name:'Annecy',uic:'87746008'},{name:'Lyon Part Dieu',uic:'87723197'},{name:'Lyon Perrache',uic:'87722025'}];
 const req={origin:'Annecy',destination:'Lyon Part Dieu',date:'2027-01-02',time:'06:52',train:{departure:'2027-01-02-06-52',arrivalTime:'08:53',connections:0,via:[]}};
 const offer={origin:'FRNCY',destination:'FRLPD',departure:req.train.departure,arrivalTime:req.train.arrivalTime,connections:0,cents:3490,source:'mappy',cardCode:null,stationIdentity:{originUic:'87746008',destinationUic:'87723197'}};
 a.equal(matchRequestedMappyFare([offer],req,rows).cents,3490);
 a.deepEqual(mappyQuoteSearchArgs(req,rows),{origin:'Annecy Gare',destination:'Lyon Part-Dieu',date:'2027-01-02',time:'06:07',prefill:true});
 a.equal(mappyQuoteSearchArgs({...req,origin:'Lyon'},rows),null);
 a.equal(mappyQuoteSearchArgs({...req,time:'06:53'},rows),null);
 const geoRows=[
  {...rows[0],point:{lat:45.901965,lon:6.121835}},
  {...rows[1],point:{lat:45.760559,lon:4.859355}},
  {...rows[2],point:{lat:45.748476,lon:4.825733}}
 ];
 const labelled={...req,origin:'Gare SNCF',destination:'Lyon Part Dieu Villette',originPoint:geoRows[0].point,destinationPoint:geoRows[1].point};
 a.deepEqual(mappyQuoteSearchArgs(labelled,geoRows),{origin:'Annecy Gare',destination:'Lyon Part-Dieu',date:'2027-01-02',time:'06:07',prefill:true});
 const corrected=matchRequestedMappyFare([offer],labelled,geoRows);
 a.equal(corrected.cents,3490);a.equal(corrected.canonicalOrigin,'Annecy');a.equal(corrected.pointResolved,true);a.equal(corrected.shareableCanonical,true);
 a.equal(inspectRequestedMappyTrain({...labelled,originPoint:geoRows[1].point},geoRows).reason,'sameStation');
 a.equal(inspectRequestedMappyTrain({...labelled,origin:'Annecy',originPoint:geoRows[2].point},geoRows).originReason,'coordinateConflict');
 a.equal(inspectRequestedMappyTrain({...req,time:'06:53'},rows).reason,'invalidTime');

 const north=[{name:'Amiens',uic:'87313874'},{name:'Paris Gare du Nord',uic:'87271031;87271023;87271007'}];
 const northReq={origin:'Amiens',destination:'Paris Nord',date:'2027-01-02',time:'09:20',train:{departure:'2027-01-02-09-20',arrivalTime:'10:54',connections:0,via:[]}};
 a.deepEqual(mappyQuoteSearchArgs(northReq,north),{origin:'Amiens Gare',destination:'Paris Gare du Nord',date:'2027-01-02',time:'08:35',prefill:true});
 a.equal(matchRequestedMappyFare([offer],{...req,destination:'Lyon Perrache'},rows),null);
 a.equal(matchRequestedMappyFare([offer],{...req,time:'06:53'},rows),null);
 a.equal(matchRequestedMappyFare([offer],{...req,train:{...req.train,arrivalTime:'08:54'}},rows),null);
 a.equal(matchRequestedMappyFare([offer],{...req,train:{...req.train,connections:1,via:['Aix-les-Bains']}},rows),null);
 a.equal(matchRequestedMappyFare([offer],{...req,date:'2027-01-03'},rows),null);
 a.equal(matchRequestedMappyFare([{...offer,cardCode:'liberte'}],req,rows),null);
 console.log('Exact Mappy request-to-fare validation passed');
}

