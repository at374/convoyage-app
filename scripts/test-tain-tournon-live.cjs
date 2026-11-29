const assert = require('node:assert/strict');
const fs = require('node:fs');
const gtfs = require('../transport-gtfs-index.js');
const files = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const index = gtfs.buildIndex(files);
const seen = new Map();
const day = new Date();
for (let offset = 0; offset < 31; offset++) {
  const date = new Date(day.getTime() + offset * 86400000).toISOString().slice(0,10);
  const active = gtfs.activeServices(files,date);
  for (const [id,trip] of index.tripById) {
    if (!active.has(trip.service_id)) continue;
    const line = index.routeById.get(trip.route_id)?.route_short_name;
    if (!line || seen.has(line)) continue;
    const stops = index.timesByTrip.get(id) || [];
    for (let i=0;i<stops.length-1 && !seen.has(line);i++) {
      for (let j=i+1;j<stops.length && !seen.has(line);j++) {
        const a=stops[i], b=stops[j];
        if (a.pickup_type==='1'||b.drop_off_type==='1'||a.stop_id===b.stop_id) continue;
        const demand = ['2','3'].includes(a.pickup_type)||['2','3'].includes(b.drop_off_type);
        const result = gtfs.directTrips(files,index,date,a.stop_id,b.stop_id).find(x=>x.tripId===id && x.onDemand===demand);
        if (!result) continue;
        assert.equal(result.serviceConfirmed,false);
        if (line.startsWith('TAD') && !demand) continue;
        seen.set(line,{date,from:index.stopById.get(a.stop_id).stop_name,to:index.stopById.get(b.stop_id).stop_name,departure:result.departure,arrival:result.arrival,onDemand:demand});
      }
    }
  }
}
console.log(JSON.stringify(Object.fromEntries(seen),null,2));
for(const line of ['L1','TAD 11','TAD 15']) assert.ok(seen.has(line),'No valid journey for '+line);
