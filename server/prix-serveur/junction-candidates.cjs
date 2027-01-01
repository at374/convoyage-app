'use strict';
const id=m=>JSON.stringify([m.platform,String(m.external_id)]);
function junctionCandidates(first,missions,{finish,maxDays=3,limit=5}={}){
 const start=Number(finish);
 if(finish==null||finish===''||!Number.isFinite(start)||!Number.isFinite(maxDays)||maxDays<=0||!Number.isSafeInteger(limit)||limit<1)return [];
 const seen=new Set([id(first)]);
 return missions.filter(m=>m&&m.platform&&m.external_id!=null).map(m=>({m,end:Date.parse(m.pickup_end||m.pickup_start||'')}))
 .filter(x=>Number.isFinite(x.end)&&x.end-start>=900000&&x.end-start<=maxDays*86400000)
 .sort((a,b)=>a.end-b.end||id(a.m).localeCompare(id(b.m)))
 .filter(x=>{const k=id(x.m);if(seen.has(k))return false;seen.add(k);return true;}).slice(0,limit).map(x=>x.m);
}
module.exports={junctionCandidates};
if(require.main===module){
 const a=require('node:assert/strict'),first={platform:'Hiflow',external_id:'1'},finish=Date.parse('2027-01-02T10:00:00Z');
 const m=(n,t)=>({platform:'Hiflow',external_id:n,pickup_start:t});
 const next=m('2','2027-01-03T08:00:00Z'),late=m('3','2027-01-06T08:00:00Z'),early=m('4','2027-01-02T10:10:00Z');
 a.deepEqual(junctionCandidates(first,[late,next,early,next,{...first,pickup_start:next.pickup_start}],{finish}),[next]);
 a.deepEqual(junctionCandidates(first,[next],{finish:NaN}),[]);
 a.deepEqual(junctionCandidates(first,[next],{finish:null}),[]);
 a.deepEqual(junctionCandidates(first,[next],{finish:''}),[]);
 const boundary=m('5','2027-01-02T10:15:00Z');
 a.deepEqual(junctionCandidates(first,[early,boundary],{finish}),[boundary]);
 a.deepEqual(junctionCandidates(first,[next],{finish,maxDays:0}),[]);
 const many=Array.from({length:35},(_,i)=>m(String(i+100),new Date(finish+900000+i*60000).toISOString()));
 for(const limit of [5,10,20,30]){
   const selected=junctionCandidates(first,many,{finish,limit});
   a.equal(selected.length,limit);
   a.deepEqual(selected,many.slice(0,limit));
 }
 a.deepEqual(junctionCandidates(first,many,{finish,limit:0}),[]);
 console.log('Junction candidate tests passed');
}
