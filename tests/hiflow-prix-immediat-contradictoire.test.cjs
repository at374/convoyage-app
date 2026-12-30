const {test}=require('node:test');
const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
const garder=new Function(src.match(/function garderImmediat\(prev, m\) \{[\s\S]*?\n\}/)[0]+';return garderImmediat;')();
const avec={fee:70,fees:{prix_reservation_immediate:70}},sans={fee:38,fees:{}};
test('le prix immédiat annoncé une fois dans le passage est gardé, dans les deux ordres',()=>{
 for(const [a,b] of [[avec,sans],[sans,avec]]){
  const m={...a,...b,...garder(a,b)};
  assert.equal(m.fee,70);assert.equal(m.fees.prix_reservation_immediate,70);
 }
 assert.deepEqual(garder({},sans),{});
 assert.match(src,/\.\.\.m, \.\.\.garderImmediat\(prev, m\)/);
});
