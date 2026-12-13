const g=require(process.cwd()+'/transport-gtfs-index.js'), f={}
for(const n of ['calendar','stops','stop_times','routes','trips','agency']) f[n+'.txt']=require('node:child_process').execFileSync('unzip',['-p','data/gtfs/valloire-hiver.zip',n+'.txt'],{encoding:'utf8'})
const i=g.buildIndex(f), day='2026-12-16'
const trips=(a,b,d=day)=>g.directTrips(f,i,d,a,b)
const assert=require('node:assert/strict')
for(const [a,b,line] of [
 ['Centre','Espace Nordique','H1'],['Espace Nordique','Centre','H1'],
 ['Crêt de la Brive','Hameau du Col','H2'],
 ['Crêt de la Brive L4',"Résidence la Vallée d'Or Les Charbonnières",'H5'],
 ['Crêt de la Brive','Camping Caravaneige','H6']
]){
 assert.ok(trips(a,b).some(t=>t.line===line),line)
 for(const date of ['2026-12-11','2027-04-12']) assert.equal(trips(a,b,date).length,0)
}
assert.ok(trips('Centre','Espace Nordique').some(t=>t.departure==='10:30:00' && t.arrival==='10:45:00'))
