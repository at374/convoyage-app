const test=require('node:test'),assert=require('node:assert/strict');
const F=require('../transport-fare-grids.js');
test('L’va, Montélibus, Aléo, Maelis : prix officiel sous chaque nom de flux, rien en TAD',()=>{
 for(const [prix,noms] of [[1.2,['Réseau urbain L’va']],[1,['MONTELIBUS','Montélibus réseau urbain','Montélibus Montélimar']],
  [1.3,['Réseau urbain Aléo','Aléo Moulins','Aléo — Moulins Communauté (source directe)']],[1.2,['Réseau urbain Maelis','Maelis Montluçon']]])
  for(const provider of noms){
   const leg={kind:'transit',mode:'Bus',provider,line:'A',from:'x',to:'y',departure:'2027-01-05T09:00:00+01:00'};
   assert.equal(F.fareFor(leg)?.amount,prix,provider);
   assert.notEqual(F.fareFor({...leg,line:'TAD 1'})?.amount,prix,provider);
  }
});
