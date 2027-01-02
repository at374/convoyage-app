'use strict';
// Live public price test: no fabricated timetable, no booking page, no private mission.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {searchMappyExact}=require('./mappy-search.cjs');
const {matchRequestedMappyFare}=require('./mappy-quote.cjs');
const {resolveStation}=require('./station-codes.cjs');
const rows=require('./stations-sncf.json');
const H=require('../../transport-mission-hub.js');
const date=process.env.PUBLIC_DATE,offset=process.env.UTC_OFFSET;
if(!date||!offset)throw Error('Missing date');
const A='Annecy',B='Aix-les-Bains le Revard',C='Lyon Part Dieu';
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
const dep=o=>o.departure.slice(-5).replace('-',':');
const direct=o=>o.connections===0&&o.departure.startsWith(date+'-')&&minutes(o.arrivalTime)>minutes(dep(o));
const iso=t=>new Date(date+'T'+t+':00'+offset).toISOString();
(async()=>{
 const browser=await chromium.launch();
 try{
  async function search(origin,destination,time){
   const run=prefill=>searchMappyExact(browser,{origin,destination,date,time,prefill},{deadlineMs:Date.now()+95000,onAttempt:a=>console.log('SPLIT_STATION_ATTEMPT',JSON.stringify(a))});
   let offers=[],firstError=null;
   try{offers=await run(true);}catch(e){firstError=e;console.log('SPLIT_PREFILL_ERROR',String(e.message||e).slice(0,300));}
   // Diagnostic only: try the date controls in the public interface if
   // the prefilled route has no accepted railway offer.
   if(!offers.length){
    console.log('SPLIT_MANUAL_FALLBACK',JSON.stringify({origin,destination,date,time}));
    try{offers=await run(false);}catch(e){console.log('SPLIT_MANUAL_ERROR',String(e.message||e).slice(0,300));if(firstError)throw new AggregateError([firstError,e],'Both public search methods failed');}
   }
   console.log('SPLIT_OFFERS',JSON.stringify({origin,destination,date,time,offers:offers.map(o=>({departure:o.departure,arrivalTime:o.arrivalTime,connections:o.connections,cents:o.cents,origin:o.originName,destination:o.destinationName}))}));
   return offers;
  }
  const first=(await search(A,B,'05:45')).filter(direct);
  if(!first.length){console.log('SPLIT_RESULT',JSON.stringify({status:'no_exact_first_leg',verifiedQuotes:0}));return;}
  const selected=first.sort((a,b)=>minutes(a.arrivalTime)-minutes(b.arrivalTime))[0];
  const start=Math.max(0,minutes(selected.arrivalTime)-5),time=String(Math.floor(start/60)).padStart(2,'0')+':'+String(start%60).padStart(2,'0');
  const second=(await search(B,C,time)).filter(direct).filter(o=>minutes(dep(o))-minutes(selected.arrivalTime)>=15&&minutes(dep(o))-minutes(selected.arrivalTime)<=180);
  if(!second.length){console.log('SPLIT_RESULT',JSON.stringify({status:'no_exact_second_leg_with_margin',verifiedQuotes:0}));return;}
  const next=second.sort((a,b)=>minutes(a.arrivalTime)-minutes(b.arrivalTime))[0];
  const whole=await search(A,C,'05:45');
  const point=s=>resolveStation(s,rows).point;
  const leg=(o,from,to)=>({kind:'transit',mode:'Train',provider:'SNCF',line:'TER',from,to,fromPoint:point(from),toPoint:point(to),departure:iso(dep(o)),arrival:iso(o.arrivalTime)});
  const legs=[leg(selected,A,B),leg(next,B,C)];
  const publicOffers=[...whole,selected,next].map(o=>({...o,observedAt:Date.now()}));
  global.CP_MAPPY_QUOTE=async l=>{
   const time= new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(l.departure));
   const arrivalTime=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(l.arrival));
   return matchRequestedMappyFare(publicOffers,{origin:l.from,destination:l.to,originPoint:l.fromPoint,destinationPoint:l.toPoint,date,time,train:{departure:date+'-'+time.replace(':','-'),arrivalTime,connections:l.connections,via:l.via}});
  };
  const p=await H.completeMappyPrice({legs,price:{status:'unknown',amounts:{}}});
  assert.ok(p,'No exact fare from observed public offers');
  if(p.status==='plafond'){
   assert.equal(Math.round(p.amounts.EUR*100),selected.cents+next.cents);
   assert.ok(p.legFares.every(f=>f.mappySeparate));
  }else assert.equal(p.status,'verified');
  console.log('SPLIT_RESULT',JSON.stringify({status:p.status,verifiedQuotes:p.status==='plafond'?2:1,first:{departure:dep(selected),arrival:selected.arrivalTime,cents:selected.cents},second:{departure:dep(next),arrival:next.arrivalTime,cents:next.cents},cents:Math.round(p.amounts.EUR*100),label:p.label}));
 }finally{delete global.CP_MAPPY_QUOTE;await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
