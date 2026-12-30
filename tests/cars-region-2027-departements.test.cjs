const {test}=require('node:test');
const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../transport-fare-grids.js'),'utf8');
const g=eval(src.match(/const GRIDS=(\[[\s\S]*?\n\]);/)[1]).find(x=>x.network==='Cars Région (départements AURA)');
test('Cars Région 2027 : 4 € dans les départements, exceptions exclues',()=>{
 const re=new RegExp(g.operatorPattern,'i'),ex=new RegExp(g.excludeLines,'i');
 assert.equal(g.amount,4);assert.equal(g.validFrom,'2027-01-01');
 assert.ok(re.test('Cars Région Ain')&&re.test('Cars Région Haute-Savoie')&&!re.test('Cars Région Savoie')&&!re.test('Cars Région Loire'));
 for(const l of ['X33','Y02','Y84','272','274','Transaltitude'])assert.ok(ex.test(l),l);
 for(const l of ['A71','Y62','Y13','T20'])assert.ok(!ex.test(l),l);
});
