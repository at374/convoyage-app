'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/driiveme-sync.cjs'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/001_sync_cycles.sql'), 'utf8');

test('DriiveMe rotation batches stop at the end and cannot skip departments', () => {
  assert.match(source, /passes\.slice\(cur0, Math\.min\(cur0 \+ LOT, passes\.length\)\)/);
  assert.match(source, /const curseurSuivant = connexion \? cur0 : \(cur0 \+ aLire\.length\) % passes\.length/);
});

test("04/12/2026 — urgence prod (suite) : marquerMissionsAbsentes n'est plus appelée, même défaut structurel que la purge précise par zone (un tour complet sans erreur ne prouve pas que chaque mission a été revue, seulement que chaque chef-lieu a répondu)", () => {
  assert.match(source, /cur0 === 0 \? new Date\(\)\.toISOString\(\) : \(cyclePrecedent\?\.cycle_started_at \|\| null\)/);
  assert.match(source, /!cyclePrecedent\?\.cycle_started_at \|\| !!cyclePrecedent\.failed/);
  assert.match(source, /if \(curseurSuivant === 0 && !connexion\)/);
  assert.doesNotMatch(source, /await marquerMissionsAbsentes\(SUPABASE_URL/);
  assert.match(source, /async function marquerMissionsAbsentes\(url, key, userId, cycleStartedAt\)/); // conservée, non appelée
  assert.match(source, /if \(depsOk !== aLire\.length \|\| statut !== 'ok'\) cycleFailed = true/);
});

test('DriiveMe purge is scoped to this user, platform, available missions and old last_seen_at', () => {
  assert.match(source, /user_id: 'eq\.' \+ userId/);
  assert.match(source, /platform: 'eq\.' \+ PLATFORM/);
  assert.match(source, /kind: 'eq\.disponible', status: 'eq\.disponible'/);
  assert.match(source, /last_seen_at: 'lt\.' \+ cycleStartedAt/);
  assert.match(source, /body: JSON\.stringify\(\{ status: 'plus_vue' \}\)/);
});

test('cycle state migration is service-role only and user isolated', () => {
  assert.match(migration, /primary key \(user_id, platform\)/i);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on public\.plateforme_sync_cycles from anon, authenticated/i);
  assert.match(migration, /grant all on public\.plateforme_sync_cycles to service_role/i);
});

test('overlapping national and regional scans upsert one row per side and department, newest successful scan first', async () => {
  const start = source.indexOf('function dedupliquerPassesReussies(');
  const end = source.indexOf('async function marquerMissionsDisparuesPrecisement(', start);
  assert.ok(start >= 0 && end > start);
  const calls = [];
  const save = new Function('PLATFORM', 'supabaseUpsert', source.slice(start,end)+';return enregistrerPassesReussies;')('DriiveMe', async (...args) => calls.push(args));
  const recent = '2026-12-04T15:02:00.000Z', older = '2026-12-04T15:00:00.000Z';
  await save('https://example.invalid','test-key','user-test',[
    {cote:'depart',dep:'74',debut:recent},
    {cote:'depart',dep:'74',debut:older},
    {cote:'arrivee',dep:'74',debut:older},
    {cote:'depart',dep:'69',debut:older},
    {cote:'depart',dep:'69',debut:recent}
  ]);
  assert.equal(calls.length,1);
  assert.equal(calls[0][2],'plateforme_passes_etat');
  assert.equal(calls[0][4],'user_id,platform,cote,dep');
  assert.deepEqual(calls[0][3].map(({cote,dep,lu_le})=>[cote,dep,lu_le]),[
    ['depart','74',recent],['arrivee','74',older],['depart','69',recent]
  ]);
  await save('https://example.invalid','test-key','user-test',[]);
  assert.equal(calls.length,1);
});

test('precise purge retains the newest successful timestamp and protects missions seen this cycle', async () => {
  const start=source.indexOf('function dedupliquerPassesReussies(');
  const end=source.indexOf('// Filet de secours',start);
  assert.ok(start>=0&&end>start);
  const calls=[];
  const missions=[
    {external_id:'absente',from_department:'74',last_seen_at:'2026-12-04T15:01:00Z'},
    {external_id:'vue',from_department:'74',last_seen_at:'2026-12-04T15:01:00Z'},
    {external_id:'recente',from_department:'74',last_seen_at:'2026-12-04T15:03:00Z'},
    {external_id:'autre',from_department:'73',last_seen_at:'2026-12-04T15:01:00Z'}
  ];
  const fetchMock=async (url,options)=>{
    calls.push({url,options});
    return {ok:true,json:async()=>url.includes('/missions?')?missions:[]};
  };
  const purge=new Function('PLATFORM','fetch','supabaseUpsert',source.slice(start,end)+';return marquerMissionsDisparuesPrecisement;')('DriiveMe',fetchMock,async()=>{});
  assert.equal(await purge('https://example.invalid','key','user',[
    {cote:'depart',dep:'74',debut:'2026-12-04T15:02:00Z'},
    {cote:'depart',dep:'74',debut:'2026-12-04T15:00:00Z'}
  ],new Set(['vue'])),1);
  const patch=calls.find(c=>c.options.method==='PATCH');
  assert.ok(patch);
  assert.equal(new URL(patch.url).searchParams.get('external_id'),'in.(absente)');
  assert.equal(new URL(patch.url).searchParams.get('status'),'eq.disponible');
});

test("04/12/2026 — purge précise désactivée en urgence : enregistrerPassesReussies est du bookkeeping sans effet sur le statut, seul l'échec du filet de secours (ancienneté) est reporté comme partiel", () => {
  assert.doesNotMatch(source, /await marquerMissionsDisparuesPrecisement\(SUPABASE_URL/);
  assert.match(source, /enregistrement des passes réussies échoué \(sans effet sur la purge\)/);
  assert.match(source, /if \(statut === 'ok'\) statut = 'partiel';[\s\S]*?detail = \[detail, 'purge par ancienneté échouée : '/);
});

test('sync lock skips overlapping requests including alert evaluation and releases on completion', async () => {
  const start=source.indexOf('function creerVerrouSynchronisation()');
  const end=source.indexOf('const executerSynchronisation =',start);
  assert.ok(start>=0&&end>start);
  const create=new Function(source.slice(start,end)+';return creerVerrouSynchronisation;')();
  const execute=create();
  let finish, calls=0;
  const first=execute(async()=>{calls++; await new Promise(resolve=>{finish=resolve;});return {statut:'ok'};});
  assert.deepEqual(await execute(async()=>{calls++;}),{statut:'deja_en_cours'});
  assert.equal(calls,1);
  finish();
  assert.deepEqual(await first,{statut:'ok'});
  assert.equal(await execute(async()=>++calls),2);
});
test('sync lock releases after failure', async()=>{
  const start=source.indexOf('function creerVerrouSynchronisation()');
  const end=source.indexOf('const executerSynchronisation =',start);
  const execute=new Function(source.slice(start,end)+';return creerVerrouSynchronisation();')();
  await assert.rejects(execute(async()=>{throw new Error('test failure');}),/test failure/);
  assert.equal(await execute(async()=>42),42);
});
test('HTTP handler protects both sync and filtered alerts in the same lock',()=>{
  const handler=source.slice(source.indexOf('const server = http.createServer'));
  assert.match(handler,/await executerSynchronisation\(async \(\) => \{[\s\S]*?await runSync\(\)[\s\S]*?await evaluerAlertesFiltrees\([\s\S]*?return result;\s*\}\)/);
});

test('department city lookup retries known alternatives and rejects wrong departments',async()=>{
  const a=source.indexOf('async function dmVille('),b=source.indexOf('async function dmPages(',a);
  const geo=require('../server/driiveme-sync-deploy/driiveme-vendor/geo.js');
  const dm=require('../server/driiveme-sync-deploy/driiveme-vendor/driiveme.js');
  const calls=[];
  const lookup=new Function('CPGeo','CPDriiveMe','dmFetch',source.slice(a,b)+';return dmVille;')(geo,dm,async(_page,_url,opts)=>{
    const name=new URLSearchParams(opts.body).get('query');calls.push(name);
    return {statut:200,texte:JSON.stringify({suggestions:name==='Massy'?[{id:42,name:'Massy',subName:'91300'}]:name==='Koungou'?[{id:43,name:'Koungou',subName:'97600'}]:[{id:99,name:'Paris',subName:'75001'}]})};
  });
  const cache={};
  assert.deepEqual(await lookup(null,'91',cache),{id:42,nom:'Massy',couvertureConfirmee:false});
  assert.deepEqual(await lookup(null,'976',cache),{id:43,nom:'Koungou',couvertureConfirmee:false});
  const n=calls.length;
  assert.equal((await lookup(null,'91',cache)).id,42);
  assert.equal(calls.length,n);
});
test('city lookup does not retry after authentication or rate limit failure',async()=>{
  const a=source.indexOf('async function dmVille('),b=source.indexOf('async function dmPages(',a);
  const geo=require('../server/driiveme-sync-deploy/driiveme-vendor/geo.js');
  for(const statut of [401,403,429]){
    let calls=0;
    const lookup=new Function('CPGeo','CPDriiveMe','dmFetch',source.slice(a,b)+';return dmVille;')(geo,{},async()=>{calls++;return {statut};});
    await assert.rejects(lookup(null,'91',{}),e=>statut===401?e.connexion===true:e.bloque===true);
    assert.equal(calls,1);
  }
});

test('fallback city missions are retained without authorizing department purge',async()=>{
  const a=source.indexOf('async function traiterLot('),b=source.indexOf('// ---------- Pause progressive',a);
  assert.ok(a>=0&&b>a);
  const lot=new Function('dmVille','dmPages','sleepAvecGigue','PAUSE_VILLE_MS',source.slice(a,b)+';return traiterLot;')(
    async(_page,dep)=>({id:42,nom:'Test',couvertureConfirmee:dep==='74'}),
    async()=>({complet:true,missions:[{external_id:'mission-1'}]}),async()=>{},0);
  const result=await lot(null,[{cote:'depart',dep:'91'},{cote:'arrivee',dep:'74'}],{});
  assert.equal(result.statut,'partiel');
  assert.equal(result.depsOk,1);
  assert.deepEqual(result.passesReussies.map(p=>[p.cote,p.dep]),[['arrivee','74']]);
  assert.ok(result.missionsBucket['mission-1']);
  assert.match(result.detail,/purge exclue/);
});


test('DriiveMe pagination does not certify a repeated full page as complete', async () => {
  const start = source.indexOf('async function dmPages(');
  const end = source.indexOf('// Traite un lot de départements', start);
  assert.ok(start >= 0 && end > start);
  const ids = Array.from({length:20}, (_,i)=>({external_id:String(100000+i),fee:100}));
  const parse = () => ({cartes:20,missions:ids});
  const dmPages = new Function('MAX_PAGES','TAILLE_PAGE','PAUSE_PAGE_MS','sleepAvecGigue','CPDriiveMe','dmFetch','env','lireCurseur','ecrireCurseur',source.slice(start,end)+';return dmPages;')(
    10,20,3000,async()=>{}, {parseListe:parse}, async()=>({statut:200,texte:'page'}),()=> 'test',async()=>0,async()=>{}
  );
  const result = await dmPages({},'depart','city-1');
  assert.equal(result.pages,2);
  assert.equal(result.missions.length,20);
  assert.equal(result.complet,false);
});

test('DriiveMe pagination confirms completion only after a short final page', async () => {
  const start = source.indexOf('async function dmPages(');
  const end = source.indexOf('// Traite un lot de départements', start);
  let call=0;
  const dmPages = new Function('MAX_PAGES','TAILLE_PAGE','PAUSE_PAGE_MS','sleepAvecGigue','CPDriiveMe','dmFetch','env','lireCurseur','ecrireCurseur',source.slice(start,end)+';return dmPages;')(
    10,20,3000,async()=>{}, {parseListe:()=>({cartes:++call===1?20:7,missions:Array.from({length:call===1?20:7},(_,i)=>({external_id:String(call*1000+i),fee:100}))})},
    async()=>({statut:200,texte:'page'}),()=> 'test',async()=>0,async()=>{}
  );
  const result=await dmPages({},'depart','city-1');
  assert.equal(result.pages,2);
  assert.equal(result.complet,true);
});

test('DriiveMe pagination reaching its page cap with full pages remains incomplete', async () => {
  const start = source.indexOf('async function dmPages(');
  const end = source.indexOf('// Traite un lot de départements', start);
  let page=0;
  const dmPages = new Function('MAX_PAGES','TAILLE_PAGE','PAUSE_PAGE_MS','sleepAvecGigue','CPDriiveMe','dmFetch','env','lireCurseur','ecrireCurseur',source.slice(start,end)+';return dmPages;')(
    10,20,3000,async()=>{}, {parseListe:()=>({cartes:20,missions:Array.from({length:20},(_,i)=>({external_id:String(++page*1000+i),fee:100}))})},
    async()=>({statut:200,texte:'page'}),()=> 'test',async()=>0,async()=>{}
  );
  const result=await dmPages({},'depart','city-1');
  assert.equal(result.pages,10);
  assert.equal(result.complet,false);
});

test('DriiveMe source state is OK when every national pass is confirmed, or when the only gap is an unconfirmed coverage (not a real failure)', () => {
  // 22/12/2026 (Laurent : « je veux que tout soit au vert quand il n'y a pas de problème particulier ») :
  // une ville alternative non confirmée ou une pagination à son plafond ne sont pas des pannes (missions
  // quand même lues, purge exclue pour ces zones) — seulementCouvertureNonConfirmee le distingue d'une
  // vraie panne (ville introuvable, exception réseau, blocage), qui continue d'empêcher ok=true comme avant.
  assert.match(source, /const ok = !cloudflareBloque && !blocageSilencieux &&/);
  assert.match(source, /\(statut === 'ok' && depsOk === aLire\.length\) \|\| \(statut === 'partiel' && seulementCouvertureNonConfirmee\)/);
  assert.match(source, /let seulementCouvertureNonConfirmee = true;/);
});


test('old available mission recheck restores exact windows without overwriting on parse failure',()=>{
  const start=source.indexOf('patchBody = { last_seen_at: new Date().toISOString() };');
  const end=source.indexOf('const infos = CPDriiveMe.parseInfos',start);
  assert.ok(start>=0&&end>start);
  assert.match(source,/select:'external_id,detail_url,last_seen_at,pickup_start,/);
  const dm=require('../server/driiveme-sync-deploy/driiveme-vendor/driiveme.js');
  const run=new Function('CPDriiveMe','rd','m','let patchBody;'+source.slice(start,end)+';return patchBody;');
  const slot=(d,mo,h)=>'<span class="strong">'+d+' '+mo+'</span><br><span>'+h+'</span>';
  const html='Départ entre le'+slot(31,'décembre','09:20')+slot(31,'décembre','09:35')+'Arrivée entre le'+slot(1,'janvier','14:00')+slot(1,'janvier','17:00');
  const m={pickup_start:'2026-12-31T00:00:00Z'};
  const patch=run(dm,{texte:html},m);
  assert.match(patch.pickup_start,/^2026-12-31/);
  assert.match(patch.delivery_start,/^2027-01-01/);
  assert.ok(patch.pickup_end&&patch.delivery_end);
  assert.deepEqual(Object.keys(run(dm,{texte:'invalid'},m)),['last_seen_at']);
});


test('exhausted address retries rotate within a two-slot quota',()=>{
  const start=source.indexOf('const incompletes = aRelire.filter');
  const end=source.indexOf('const RATTRAPAGE_RESERVE',start);
  assert.ok(start>=0&&end>start);
  const rows=[1,2,3,4,5].map(i=>({external_id:String(i),adresse_tentatives:i===5?1:8}));
  const bucket=Object.fromEntries(rows.map(x=>[x.external_id,{}]));
  const run=new Function('aRelire','missionsBucket','MAX_TENTATIVES_ADRESSE','Date',source.slice(start,end)+';return idsARattraper;');
  assert.deepEqual(run(rows,bucket,8,{now:()=>0}),['1','2','5']);
  assert.deepEqual(run(rows,bucket,8,{now:()=>600000}),['2','3','5']);
  assert.deepEqual(run(rows,bucket,8,{now:()=>1800000}),['4','1','5']);
  assert.deepEqual(run([],{},8,{now:()=>0}),[]);
  assert.match(source,/tentativesAJour\[id\] = Math\.min\(MAX_TENTATIVES_ADRESSE,/);
});

test('pagination resumes independently and never certifies a resumed segment',async()=>{
 const start=source.indexOf('async function dmPages('),end=source.indexOf('// Traite un lot de départements',start);
 const cursors=new Map(), requested=[]; let current=0, blocked=false;
 const run=new Function('MAX_PAGES','TAILLE_PAGE','PAUSE_PAGE_MS','sleepAvecGigue','CPDriiveMe','dmFetch','env','lireCurseur','ecrireCurseur',source.slice(start,end)+';return dmPages;')(
 10,20,0,async()=>{}, {parseListe:()=>({cartes:current===25?1:20,missions:[{external_id:String(current),fee:100}]})},
 async(_,url)=>{current=Number(new URL(url,'https://example.invalid').searchParams.get('page'));requested.push(current);return {statut:blocked?429:200,texte:'page'};},
 ()=> 'test',async(u,k,id,c)=>cursors.get(c)||0,async(u,k,id,p,c)=>cursors.set(c,p));
 assert.equal((await run({},'depart','1')).complet,false);
 assert.equal(cursors.get('DriiveMe-page:depart:1'),11);
 assert.equal((await run({},'depart','1')).complet,false);
 assert.equal(cursors.get('DriiveMe-page:depart:1'),21);
 blocked=true;await assert.rejects(run({},'depart','1'),/429/);blocked=false;
 assert.equal(cursors.get('DriiveMe-page:depart:1'),21);
 assert.equal((await run({},'depart','1')).complet,false);
 assert.equal(cursors.get('DriiveMe-page:depart:1'),1);
 await run({},'arrivee','1');
 assert.equal(cursors.get('DriiveMe-page:arrivee:1'),11);
 assert.equal(cursors.get('DriiveMe-page:depart:1'),1);
});
