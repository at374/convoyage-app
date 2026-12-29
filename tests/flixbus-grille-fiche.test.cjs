'use strict';
// 29/12/2026 (Laurent : FlixBus 766 « Grille complète indisponible dans la fiche ») : pour un car national,
// le fichier national doit être lu avant les réseaux de bus locaux du secteur.
const test=require('node:test'),assert=require('node:assert/strict');
test('FlixBus, BlaBlaCar et SNCF : le fichier national est la première source de la grille',()=>{
 const url='https://example.org/national.zip';
 globalThis.CP_NATIONAL_GTFS_RESOURCES={flixbus:{url},blablacarBus:{url},sncf:{url}};
 const hub=require('../transport-mission-hub.js');
 for(const provider of ['FlixBus','BlaBlaCar Bus','SNCF']){
  const sources=hub.scheduleSourceCandidatesForLeg({mode:'Car',line:'766',provider,departure:'2027-01-05T07:05:00+01:00',
   fromPoint:{lat:45.9018,lon:6.1217},toPoint:{lat:45.721,lon:5.078}});
  assert.equal(sources[0].networkUrls[0],url,provider);
 }
});

test('les fichiers FlixBus et Trenitalia France sont publiés en heure française',()=>{
 const {execFileSync}=require('node:child_process');
 const out=execFileSync('python3',['-c',`
import glob,zipfile,csv,io
for f in glob.glob('data/gtfs/national-flixbus-*.zip')+['data/gtfs/reseau-national-trenitalia-france.zip']:
    z=zipfile.ZipFile(f)
    print(sorted({a['agency_timezone'] for a in csv.DictReader(io.TextIOWrapper(z.open('agency.txt'),'utf-8-sig'))}))
`],{cwd:require('node:path').join(__dirname,'..'),encoding:'utf8'}).trim().split('\n');
 assert.ok(out.length>=8);
 for(const line of out)assert.equal(line,"['Europe/Paris']");
});
