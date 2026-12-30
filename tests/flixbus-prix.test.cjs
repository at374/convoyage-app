const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const l={departure:'2027-01-06T08:05:00+01:00',arrival:'2027-01-06T10:00:00+01:00'};
const data=(status,dep='2027-01-06T08:05:00+01:00')=>({trips:[{results:{x:{status,departure:{date:dep},arrival:{date:'2027-01-06T10:00:00+01:00'},price:{total:8.49,total_with_platform_fee:9.88}}}}]});
test('prix FlixBus : seulement pour le départ exact, frais compris',()=>{
 assert.deepEqual(H.flixbusTrip(data('available'),l),{price:9.88});
 assert.deepEqual(H.flixbusTrip(data('full'),l),{full:true});
 assert.equal(H.flixbusTrip(data('available','2027-01-06T09:05:00+01:00'),l),null);
 assert.equal(H.flixbusTrip({},l),null);
});
