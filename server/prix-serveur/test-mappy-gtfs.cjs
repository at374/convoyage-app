'use strict';
const assert=require('node:assert/strict');
const {createGtfsObservation}=require('./mappy-gtfs.cjs');
const now=Date.now();
const req={origin:'Annecy',destination:'Lyon Part Dieu',date:'2027-01-05',time:'07:43',train:{departure:'2027-01-05-07-43',arrivalTime:'09:52',connections:1,via:['Aix-les-Bains le Revard']}};
const offer={origin:'FRNCY',destination:'FRLPD',departure:req.train.departure,arrivalTime:'09:52',connections:1,cents:3490,source:'mappy',cardCode:null,observedAt:now,stationIdentity:{originUic:'87746008',destinationUic:'87723197'}};
const result={source:'SNCF GTFS theoretical timetable',price_verified:false,date:req.date,origin_uic:'87746008',destination_uic:'87723197',departure:'07:43',arrival:'09:52',candidate_stations:['87741132'],direct_trips:[],candidates:[{via_uic:'87741132'}]};
(async()=>{
 let calls=0;
 const observe=createGtfsObservation({archive:'synthetic',clock:()=>now,runner:async()=>{calls++;return result;}});
 const o=await observe([offer],req);
 assert.equal(o.observedCents,3490);assert.equal(o.viaStatus,'correlated_unique');assert.equal(o.priceVerified,false);
 assert.equal(o.cents,undefined);assert.equal(o.source,undefined);
 assert.deepEqual(await observe([offer],req),o);assert.equal(calls,1);
 assert.equal(await observe([{...offer,observedAt:now-10800000}],req),null);
 assert.equal(await observe([{...offer,origin:'FRLPE'}],req),null);
 assert.equal(await observe([offer,{...offer,cents:3500}],req),null);
 assert.equal(await observe([{...offer,via:['Chambéry']}],req),null);
 assert.equal(await observe([offer],{...req,train:{...req.train,via:['Chambéry Challes les Eaux']}}),null);
 const ambiguous=createGtfsObservation({archive:'synthetic',clock:()=>now,runner:async()=>({...result,candidate_stations:['87741132','87741009']})});
 assert.equal((await ambiguous([offer],req)).viaStatus,'ambiguous');
 const direct=createGtfsObservation({archive:'synthetic',clock:()=>now,runner:async()=>({...result,direct_trips:['direct']})});
 assert.equal(await direct([offer],req),null);
 assert.equal(await createGtfsObservation({archive:'',runner:async()=>result})([offer],req),null);
 const coach=createGtfsObservation({archive:'synthetic',clock:()=>now,runner:async args=>{assert.equal(args.at(-1),'--include-coach');return {...result,scope:'rail_and_coach'};}});
 const co=await coach([offer],{...req,observationOnly:true});assert.equal(co.modeUnconfirmed,true);assert.equal(co.priceVerified,false);
 assert.equal(await observe([offer],{...req,observationOnly:true}),null);
 const directReq={...req,observationOnly:true,train:{...req.train,connections:0,via:[]}};
 const directOffer={...offer,connections:0};
 const coachDirect=createGtfsObservation({archive:'synthetic',clock:()=>now,runner:async()=>({...result,scope:'rail_and_coach',direct_trips:['service'],candidate_stations:[],candidates:[]})});
 const d=await coachDirect([directOffer],directReq);
 assert.equal(d.viaStatus,'direct_timetable');assert.equal(d.requestedVia,null);assert.deepEqual(d.candidateStations,[]);assert.equal(d.priceVerified,false);assert.equal(d.modeUnconfirmed,true);
 assert.equal(await coachDirect([directOffer],{...directReq,observationOnly:false}),null);
 assert.equal(await coach([directOffer],directReq),null);
 assert.equal(await coachDirect([offer],directReq),null);
 console.log('GTFS observation isolation regressions passed');
 if(process.env.PRIX_GTFS_ARCHIVE){
  // Replay the previously observed public Mappy fare, not a fresh commercial query.
  const real=await createGtfsObservation()([offer],req);
  console.log('GTFS_REAL_TIMETABLE_REPLAY',JSON.stringify(real));
  assert.equal(real?.requestedVia,'Aix-les-Bains le Revard');
  assert.equal(real?.priceVerified,false);
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
