'use strict';
const {createHash}=require('node:crypto');
function junctionKey({userId,first,second,cards=[],walkMaxKm,scooter,earliestDeparture,latestArrival}){
 if(!userId||!first?.platform||!first?.external_id||!second?.platform||!second?.external_id)return null;
 const start=Date.parse(earliestDeparture),end=Date.parse(latestArrival);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||!Number.isFinite(walkMaxKm)||walkMaxKm<0)return null;
 const key=m=>[m.platform,m.external_id];
 if(JSON.stringify(key(first))===JSON.stringify(key(second)))return null;
 const cardList=cards.filter(c=>c&&typeof c.code==='string').map(c=>[c.code,c.validFrom||null,c.validUntil||null,c.enabled!==false]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 return createHash('sha256').update(JSON.stringify(['junction-v1',userId,key(first),first.destination||null,key(second),second.origin||null,start,end,walkMaxKm,scooter||null,cardList])).digest('hex');
}
module.exports={junctionKey};
if(require.main===module){
 const a=require('node:assert/strict'),t={userId:'a',first:{platform:'hiflow',external_id:'1'},second:{platform:'hiflow',external_id:'2'},earliestDeparture:'2027-01-02T10:00:00Z',latestArrival:'2027-01-02T12:00:00Z',walkMaxKm:3};
 a.ok(junctionKey(t));a.notEqual(junctionKey(t),junctionKey({...t,userId:'b'}));a.notEqual(junctionKey(t),junctionKey({...t,walkMaxKm:2}));a.equal(junctionKey({...t,second:t.first}),null);a.equal(junctionKey({...t,latestArrival:t.earliestDeparture}),null);
 console.log('Junction identity tests passed');
}
