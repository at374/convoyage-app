const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
const start = source.indexOf('  function ancreLectureMissions()');
const end = source.indexOf('  function afficher()',start);
assert.ok(start >= 0 && end > start);
const calls = [];
let cards = [];
const zone = {querySelectorAll:()=>cards,querySelector:()=>cards[0]||null};
const ctx = {etat:{onglet:'missions'},listeAffichee:[],window:{innerHeight:800,scrollBy:v=>calls.push(v.top)},$:id=>id==='liste'?zone:null};
const helpers = vm.runInNewContext(source.slice(start,end)+'\n({ancreLectureMissions,restaurerLectureMissions})',ctx);
function render(rows) {
  ctx.listeAffichee = rows.map(([platform,external_id])=>({platform,external_id,kind:'disponible'}));
  cards = rows.map(([, ,top,height=200],i)=>({dataset:{i:String(i)},getBoundingClientRect:()=>({top,bottom:top+height,height})}));
}
function check(before,after,expected) {
  calls.length=0; render(before);
  const anchors=helpers.ancreLectureMissions();
  render(after); helpers.restaurerLectureMissions(anchors);
  assert.deepEqual(calls,expected);
}
const a=['Hiflow','1',-40], b=['Otoqi','2',160], c=['Hiflow','3',360];
check([a,b,c],[['PopValet','4',-40],['Hiflow','1',160],['Otoqi','2',360]], [200]);
check([a,b,c],[['Otoqi','2',-40],['Hiflow','3',160]],[-200]);
check([a,b,c],[a,b,c],[]);
check([a,b,c],[a,b,c,['PopValet','4',560]],[]);
check([a,b,c],[['PopValet','1',-40],['Hiflow','1',160]], [200]);
check([a,b,c],[['PopValet','5',0]],[]);
check([a,b,c],[['Hiflow','1',0,0],['Otoqi','2',360]], [200]);
ctx.etat.onglet='agenda';
check([a,b,c],[['Hiflow','1',160]],[]);
ctx.etat.onglet='missions';
ctx.document={querySelector:()=>({getBoundingClientRect:()=>({bottom:80})})};
ctx.$=id=>id==='liste'?zone:id==='onglets'?{hidden:false,getBoundingClientRect:()=>({top:720})}:null;
check([['Hiflow','1',-120,190],['Otoqi','2',90]], [['Hiflow','1',-20,190],['Otoqi','2',290]], [200]);
check([['Hiflow','1',730]], [['Hiflow','1',930]], []);
check([['Hiflow','1',80]], [['Hiflow','1',180]], [100]);
// Check the automatic refresh dispatcher with controlled scroll timestamps and timers.
let clock=1000, pending=new Map(), timerId=0, full=0, partial=0;
ctx.performance={now:()=>clock};
ctx.dernierDefilement=-Infinity;
ctx.setTimeout=(fn,delay)=>{pending.set(++timerId,{fn,at:clock+delay});return timerId;};
ctx.clearTimeout=id=>pending.delete(id);
ctx.afficher=()=>{full++;};
ctx.majPastille=()=>{full++;};
ctx.alertesVisibles = () => ctx.etat.alertes;
ctx.etat.alertes=[];ctx.etat.missions=[];
ctx.estDisponible=()=>true;
ctx.FI={deliveryCarNonRevue:()=>false};
ctx.deliveryCarSource=()=>null;
ctx.document.querySelectorAll=()=>[];
ctx.listeMissions=()=>{partial++;};
const refresh=vm.runInContext('rafraichirLectureMissions',vm.isContext(ctx)?ctx:vm.createContext(ctx));
render([['Hiflow','1',100]]);
refresh(); assert.equal(partial,1);
ctx.dernierDefilement=clock; refresh(true); refresh(); assert.equal(full,0); assert.equal(pending.size,1);
const run=at=>{
  const [id,timer]=[...pending.entries()][0];
  assert.equal(timer.at,at);
  pending.delete(id);clock=at;timer.fn();
};
clock=9000;ctx.dernierDefilement=clock;
run(11000);assert.equal(full,0);assert.equal(partial,1);
run(19000);assert.equal(full,1);assert.equal(partial,2);
ctx.dernierDefilement=clock;refresh(true,true);
run(19250);assert.equal(full,2);assert.equal(partial,3);
ctx.etat.onglet='agenda';refresh(true);assert.equal(full,3);
refresh();assert.equal(partial,3);
console.log('Mission reading anchor, idle delay and manual refresh scenarios passed');

// Exercise the exact DOM write guard from listeMissions without rendering unrelated UI.
const guard=source.slice(source.indexOf('    if (zoneListe.__cpRenderedHtml === htmlListe)'),source.indexOf('    for (const b of zoneListe.querySelectorAll',source.indexOf('    if (zoneListe.__cpRenderedHtml === htmlListe)')));
assert.ok(guard.includes('zoneListe.innerHTML = htmlListe'));
let writes=0;
const element={set innerHTML(value){writes++;}};
const apply=new Function('zoneListe','htmlListe',guard);
apply(element,'mission A');apply(element,'mission A');assert.equal(writes,1);
apply(element,'mission B');assert.equal(writes,2);
apply(element,'');apply(element,'');assert.equal(writes,3);
console.log('Identical refresh DOM write guard passed');
