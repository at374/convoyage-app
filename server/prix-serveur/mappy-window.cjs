'use strict';
// Mappy's itinerary starts at a geographic point, not at the train door.
// Allow time for the access walk, but keep the requested train date and time
// separate: only matchFareByUic may validate the actual ticket.
function mappySearchTime(time,exactTrain){
 if(typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('Invalid train search time');
 if(!exactTrain)return time;
 const [h,m]=time.split(':').map(Number),minute=Math.max(0,h*60+m-45);
 return String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
}
module.exports={mappySearchTime};
if(require.main===module){
 const a=require('node:assert/strict');
 a.equal(mappySearchTime('09:20',true),'08:35');
 a.equal(mappySearchTime('08:01',true),'07:16');
 a.equal(mappySearchTime('00:05',true),'00:00');
 a.equal(mappySearchTime('00:00',true),'00:00');
 a.equal(mappySearchTime('09:20',false),'09:20');
 a.throws(()=>mappySearchTime('24:00',true));
 a.throws(()=>mappySearchTime('07:60',true));
 console.log('Mappy search access window tests passed');
}

