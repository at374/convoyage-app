const test=require('node:test');
const assert=require('node:assert/strict');
const G=require('./transport-gtfs-index.js');
const F=require('./transport-gtfs-flex-courses.js');
const square=(x,y)=>[[x,y],[x+1,y],[x+1,y+1],[x,y+1],[x,y]];
test('Polygon with excluded hole and MultiPolygon',()=>{
 const geometry={type:'Polygon',coordinates:[square(2,48),[[2.2,48.2],[2.4,48.2],[2.4,48.4],[2.2,48.4],[2.2,48.2]]]};
 assert.equal(F.zoneContains(geometry,{lat:48.6,lon:2.6}),true);
 assert.equal(F.zoneContains(geometry,{lat:48.3,lon:2.3}),false);
 assert.equal(F.zoneContains(geometry,{lat:47,lon:2.6}),false);
 assert.equal(F.zoneContains({type:'MultiPolygon',coordinates:[[square(2,48)],[square(4,48)]]},{lat:48.5,lon:4.5}),true);
});
test('Zone-only service is discoverable but never a confirmed journey',()=>{
 const files={
 'agency.txt':'agency_name,agency_timezone\nTest,Europe/Paris\n',
 'routes.txt':'route_id,route_type,route_short_name\nR,3,TAD\n',
 'trips.txt':'route_id,service_id,trip_id\nR,S,T\n',
 'calendar_dates.txt':'service_id,date,exception_type\nS,20261203,1\n',
 'stop_times.txt':'trip_id,stop_sequence,location_id,start_pickup_drop_off_window,end_pickup_drop_off_window\nT,1,A,08:00:00,10:00:00\nT,2,B,09:00:00,12:00:00\n',
 'locations.geojson':JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',id:'A',geometry:{type:'Polygon',coordinates:[square(2,48)]}},{type:'Feature',id:'B',geometry:{type:'Polygon',coordinates:[square(4,48)]}}]})
 };
 const index=G.buildIndex(files),feed={files,index};
 const a={lat:48.5,lon:2.5},b={lat:48.5,lon:4.5};
 const candidates=F.nearby(feed,'2026-12-03',a,b,3000);
 assert.equal(candidates.length,1);
 assert.equal(candidates[0].journeyConfirmed,false);
 assert.equal(candidates[0].status,'Transport non confirmé');
 assert.equal(F.toHubRow(candidates[0],{}),null);
 assert.equal(F.nearby(feed,'2026-12-04',a,b,3000).length,0);
 assert.equal(F.nearby(feed,'2026-12-03',b,a,3000).length,0);
 assert.equal(F.nearby(feed,'2026-12-03',{lat:47.9,lon:2.5},b,3000).length,0);
});
