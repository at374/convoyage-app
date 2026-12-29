const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const s=fs.readFileSync('transport-mission-hub.js','utf8');
const moteur=s.slice(s.indexOf('P.moteur={'),s.indexOf('P.local_correspondances='));
test('le moteur enchaîne aussi les cars FlixBus et BlaBlaCar avec les bus locaux',()=>{
  assert.match(moteur,/\['flixbus','FlixBus'\],\['blablacarBus','BlaBlaCar Bus'\]/);
  assert.match(moteur,/nationalResourceForTrip\(opts\.nationalGTFSResources/);
  assert.match(moteur,/return 'Car'/);
});
