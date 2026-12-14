const g=require(process.cwd()+'/transport-gtfs-index.js'), f={}
for(const n of ['calendar','calendar_dates','stops','stop_times','routes','trips','agency']) f[n+'.txt']=require('node:child_process').execFileSync('unzip',['-p','data/gtfs/valloire-hiver.zip',n+'.txt'],{encoding:'utf8'})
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
const archaz="L'Archaz"
for(const d of [day,'2026-12-18','2027-01-04','2027-02-05','2027-03-06','2027-04-11']){
 assert.deepEqual(trips('Cinéma',archaz,d).filter(t=>t.line==='H3').map(t=>t.departure),[...Array.from({length:13},(_,i)=>{const m=520+40*i;return `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}:00`}), '17:30:00','18:10:00'])
 assert.ok(trips('Place du Serroz','Cinéma',d).some(t=>t.line==='H4' && t.arrival==='08:38:00'))
 assert.deepEqual(trips('Office de Tourisme','Cinéma',d).filter(t=>t.line==='H4').map(t=>t.departure),[...Array.from({length:13},(_,i)=>{const m=544+40*i;return `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}:00`}), '17:54:00'])
 assert.equal(trips(archaz,'Cinéma',d).length,0)
}
for(const d of ['2026-12-19','2027-01-03','2027-02-06','2027-03-05']){
 const returns=trips(archaz,'Cinéma',d).filter(t=>t.line==='H3')
 assert.deepEqual(returns.map(t=>t.departure),['08:30:30',...Array.from({length:20},(_,i)=>{const m=541+30*i;return `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}:30`})])
 assert.equal(new Set(returns.map(t=>t.tripId)).size,21)
 assert.equal(trips('Cinéma',archaz,d).length,0)
 assert.equal(trips('Office de Tourisme','Place du Serroz',d).length,3)
}
for(const d of ['2026-12-11','2027-04-12']) assert.equal(g.activeServices(f,d).size,0)
