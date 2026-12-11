const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
function setup(rows){
 const patches=[],reads=[];
 const code=source.slice(source.indexOf('const REGION_DEPARTMENTS ='),source.indexOf('function env(name)'));
 const reconcile=vm.runInNewContext(code+'\nreconcileRegion',{
 URLSearchParams,fetch:async url=>{reads.push(new URL(url));return {ok:true,json:async()=>rows}},
 supabasePatch:async (url,key,table,filter,patch)=>patches.push({filter:new URLSearchParams(filter),patch})
 });
 return {reconcile,patches,reads};
}
test('confirmed region removes absent IDs',async()=>{
 const {reconcile,patches,reads}=setup([{external_id:'1305645'},{external_id:'1305646'}]);
 assert.equal(await reconcile('https://example.test','key','user','Auvergne-Rhône-Alpes',new Set(['1305646']),'2026-12-09T06:00:00Z'),1);
 assert.equal(patches.length,1);
 assert.equal(patches[0].filter.get('external_id'),'in.(1305645)');
 assert.equal(patches[0].filter.get('kind'),'eq.disponible');
 assert.equal(patches[0].filter.get('status'),'eq.disponible');
 assert.match(reads[0].searchParams.get('from_department'),/69/);
 assert.equal(patches[0].filter.get('last_seen_at'),'lt.2026-12-09T06:00:00Z');
 assert.equal(patches[0].patch.status,'plus_vue');
});
test('confirmed empty region removes its old available IDs',async()=>{
 const {reconcile,patches}=setup([{external_id:'1305645'}]);
 assert.equal(await reconcile('https://example.test','key','user','Auvergne-Rhône-Alpes',new Set(),'2026-12-09T06:00:00Z'),1);
 assert.equal(patches.length,1);
});
test('unknown region cannot trigger regional removal',async()=>{
 const {reconcile,reads,patches}=setup([]);
 assert.equal(await reconcile('https://example.test','key','user','Wallonie',new Set(),'2026-12-09T06:00:00Z'),0);
 assert.equal(reads.length,0);assert.equal(patches.length,0);
});
test('cleanup call is not gated by every parsed mission having a postal department',()=>{
 const start=source.indexOf('        // The successful regional selection is the completeness proof.');
 const end=source.indexOf('      } catch (e) {',start);
 const block=source.slice(start,end);
 assert.match(block,/if \(REGION_DEPARTMENTS\[region\]\)/);
 assert.doesNotMatch(block,/\.every\(/);
 assert.match(block,/reconcileRegion\(/);
});

test('regional completeness confirms responses and accepts a repeated terminal page only when pagination ends',()=>{
 const pagination=source.slice(source.indexOf('async function tournerLesPages'),source.indexOf('async function scrapeRegion'));
 assert.match(pagination,/confirmedResponses\+\+/);
 assert.match(pagination,/responseSignature === lastSignature/);
 assert.match(pagination,/if \(ended\) \{ terminalRepeat = true; break; \}/);
 assert.match(source,/pagination\.confirmedResponses < pagination\.clicks \+ 1/);
 assert.doesNotMatch(pagination,/confirmed\.has\(sig\)/);
});
