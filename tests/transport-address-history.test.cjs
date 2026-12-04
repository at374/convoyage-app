const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'..','app.js'),'utf8');
test('changed address archives old journeys separately for all transport directions',()=>{
 let disk={};
 const ctx={lireLocal:()=>disk,ecrireLocal:(_k,v)=>{disk=JSON.parse(JSON.stringify(v));}};
 vm.runInNewContext(source.slice(source.indexOf('  const sameTransportEndpoints ='),source.indexOf('  let gtfsAgendaSession ='))+';this.save=saveTransportViews;this.same=sameTransportEndpoints;',ctx);
 const point={lat:45.7,lon:4.8};
 const view=lat=>({total:1,task:{from:point,to:{lat,lon:4.9}},picks:[{id:lat}]});
 for(const label of ['Aller','Jonction','Retour']){
  const key='mission-'+label;
  ctx.save('cache',key,{views:{[label]:view(45.71)}});
  ctx.save('cache',key,{views:{[label]:view(45.72)}});
  const entry=disk[key];
  assert.equal(entry.views[label].task.to.lat,45.72);
  assert.equal(entry.endpointHistory[label][0].task.to.lat,45.71);
  assert.equal(entry.endpointHistory[label][0].cpObsoleteAddress,true);
  assert.equal(ctx.same(entry.endpointHistory[label][0],entry.views[label].task),false);
  ctx.save('cache',key,{views:{[label]:view(45.72)}});
  assert.equal(disk[key].endpointHistory[label].length,1);
 }
});
