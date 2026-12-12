const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const loader=require('../transport-gtfs-loader.js');
const gtfs=require('../transport-gtfs-index.js');
const path=require('node:path');
const root=path.resolve(__dirname,'..');

test('Valmobus hiver : repli Zenbus vide, calendrier et passages dans les deux sens',async()=>{
 const bytes=execFileSync('python3',['-I','-c',`
import tempfile, runpy, zipfile, sys, datetime
from unittest.mock import patch
m=runpy.run_path('scripts/build_regional_gtfs.py')
winter=runpy.run_path('scripts/valmobus_hiver.py')
class WinterDate(datetime.date):
    @classmethod
    def today(cls): return cls(2026,12,19)
with tempfile.TemporaryDirectory() as d, patch.object(datetime,'date',WinterDate):
    p=d+'/empty.zip'
    with zipfile.ZipFile(p,'w') as z: z.writestr('trips.txt','trip_id\\n')
    import contextlib
    with contextlib.redirect_stdout(sys.stderr):
        assert m['valmobus_source'](p,'zenbus')==winter['SOURCE']
        assert m['valmobus_source'](p,'zenbus')=='zenbus'
    sys.stdout.buffer.write(open(p,'rb').read())
`],{cwd:root});
 const feed=await loader.loadResource({format:'GTFS',url:'https://local.test/valmobus.zip'},
  {fetcher:async()=>new Response(bytes),retainSourceTables:false});
 const {index,files}=feed;
 assert.equal(index.sourceTrips,136);
 assert.equal(index.counts.stopTimes,319);
 const runs=(date,from,to)=>gtfs.directTrips(files,index,date,from,to);
 const has=(from,to,dep,arr)=>assert.ok(runs('2026-12-19',from,to).some(t=>t.departure===dep+':00'&&t.arrival===arr+':00'),dep);
 has('pre','coeur','06:33','06:43');
 has('coeur','pre','18:05','18:14');
 has('coeur','pre','24:35','24:44');
 has('fey','pre','07:30','07:39');
 has('pre','fey','07:49','07:58');
 has('fey','coeur','08:20','08:41');
 has('coeur','fey','08:51','09:12');
 assert.ok(!runs('2026-12-19','fey','coeur').some(t=>t.departure==='07:30:00'));
 for(const [date,count] of [['2026-12-18',0],['2026-12-19',136],['2027-03-07',136],['2027-03-08',116],['2027-04-10',116],['2027-04-11',0]]){
  const active=gtfs.activeServices(files,date);
  assert.equal([...index.tripById.values()].filter(t=>active.has(t.service_id)).length,count,date);
 }
});
