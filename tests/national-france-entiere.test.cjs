'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const racine=path.join(__dirname,'..');
function ressources(){
  const html=fs.readFileSync(path.join(racine,'index.html'),'utf8');
  const marque=html.indexOf('window.CP_NATIONAL_GTFS_RESOURCES'),debut=html.lastIndexOf('<script>',marque)+8,fin=html.indexOf('</script>',marque);
  const window={};vm.runInNewContext(html.slice(debut,fin),{window,Object,URL,location:{href:'https://x/'},document:{baseURI:'https://x/'}});
  return window.CP_NATIONAL_GTFS_RESOURCES;
}
test('chaque extrait national déclaré existe sur le disque',()=>{
  const r=ressources(),liste=Object.entries(r).filter(([k])=>/_(france|toulouse_bordeaux)$/.test(k));
  assert.equal(liste.length,6); // + ALSA France–Espagne (02/01/2027)
  for(const [k] of liste){const [op,...zone]=k.split('_');assert.ok(fs.existsSync(path.join(racine,'data/gtfs','national-'+op+'-'+zone.join('-')+'.zip')),k);}
});
test('France entière vient après les axes et couvre Nantes–Rennes, hors de tout axe',()=>{
  const cles=Object.keys(ressources()).filter(k=>k.startsWith('flixbus_'));
  assert.equal(cles.at(-1),'flixbus_france');
  const r=ressources(),dans=(b,p)=>p[0]>=b[0]-.05&&p[0]<=b[2]+.05&&p[1]>=b[1]-.05&&p[1]<=b[3]+.05;
  const couvrent=cles.filter(k=>dans(r[k].bounds,[47.2176,-1.5418])&&dans(r[k].bounds,[48.1035,-1.6723]));
  assert.deepEqual(couvrent,['flixbus_france']);
});
