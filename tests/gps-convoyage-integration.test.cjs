const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');

test('GPS convoyage : position enregistrée pendant le déplacement, à cadence de 10 minutes', () => {
  assert.match(app, /SUIVI_CONVOYAGE_INTERVALLE_MS = 10 \* 60000/);
  assert.match(app, /function suiviConvoyageEnregistrer\(m, t, pos, ts\)/);
  assert.match(app, /suiviConvoyageEnregistrer\(m,t,pos,ts\)/);
  assert.match(app, /state\.status = 'en_route'/);
  assert.match(app, /state\.samples = .*slice\(-36\)/);
});

test('GPS convoyage : ETA routière toutes les 5 minutes et déclenchement à 15 minutes', () => {
  assert.match(app, /SUIVI_CONVOYAGE_ETA_INTERVALLE_MS = 5 \* 60000/);
  assert.match(app, /routes\.estimate\(/);
  assert.match(app, /minutes <= 15/);
  assert.match(app, /cp-livraison-approche/);
  assert.match(app, /etaDepartureAt/);
  assert.match(app, /function suiviConvoyageEtaMaj\(\)/);
  assert.match(app, /setTimeout\(suiviConvoyageEtaMaj,SUIVI_CONVOYAGE_ETA_INTERVALLE_MS\)/);
  assert.match(app, /Recalcule l'ETA avec la dernière position connue sans réveiller le GPS/);
});

test('Pont Android : service natif démarré, points et arrivées récupérés, arrêt explicite', () => {
  assert.match(app, /window\.CPNatif\.demarrerSuiviGps\(/);
  assert.match(app, /window\.CPNatif\.prendrePointsSuiviGps\(\)/);
  assert.match(app, /window\.CPNatif\.prendreArriveesSuiviGps\(\)/);
  assert.match(app, /window\.CPNatif\.arreterSuiviGps\(\)/);
});

test('Pré-calcul des transports : seuil T-15, panneau conservé masqué et minuteur nettoyé', () => {
  assert.match(app, /const transportPrefetchTimers = new Map\(\)/);
  assert.match(app, /!arriveeGps\(key\)&&!lireLocal\(SUIVI_CONVOYAGE_KEY,\{\}\)\[key\]\?\.approcheDeclencheeAt/);
  assert.match(app, /setInterval\(tickPrefetch, 30000\)/);
  assert.match(app, /prefetchPanel\.dataset\.cpPrefetched = 'true'/);
  assert.match(app, /prefetchPanel\.style\.display = 'none'/);
});

test('Actualisation indépendante : chaque section dispose de son bouton et ne relance que sa tâche', () => {
  assert.match(app, /Actualiser '\+key/);
  assert.match(app, /transportRefreshLabel=key/);
  assert.match(app, /startTransportHub\(false,key\)/);
  assert.match(app, /onlyLabel\|\|refreshLabel\|\|\(refresh\?'':autoLabel\)/);
  assert.match(app, /const cachedViews=!onlyJonction&&stored\?\.views&&\(!refresh\|\|!!refreshLabel\)/);
  assert.match(app, /const resetLabels=tasks\.map\(t=>t\.label\)/);
  assert.ok(app.includes('existingSearch.signature===searchSignature'));
});

test('Cache indépendant : les signatures Aller, Jonction et Retour sont persistées séparément', () => {
  assert.match(app, /const taskSignatures=Object\.fromEntries\(allTasks/);
  assert.match(app, /stored\.partSignatures\?\.\[label\]===taskSignatures\[label\]/);
  assert.ok(app.includes('partSignatures:{...latest?.partSignatures,'));
  assert.ok(app.includes('filter(k=>!search.views[k].cpCachedPreview)'));
  assert.ok(app.includes('map(k=>[k,taskSignatures[k]])'));
  assert.ok(app.includes('search.views[label]={...previous,cpCachedPreview:true}'));
  assert.ok(app.includes('!stored.views[label]?.cpCachedPreview'));
});


test('GPS T-15 : la recherche complète des transports se déclenche même après fermeture de la fiche', () => {
  assert.match(app, /document\.addEventListener\('cp-livraison-approche'/);
  assert.match(app, /function lancerPrefetchLivraison\(key\)/);
  assert.match(app, /missionTiming\(m\)\.key === key/);
  assert.match(app, /button\.click\(\)/);
  assert.match(app, /panel\.dataset\.cpPrefetched = 'true'/);
  assert.match(app, /\$\('feuille'\)\.hidden = true/);
  assert.match(app, /setInterval\(viderPrefetchLivraison, 30000\)/);
});


test('GPS convoyage : aucun réveil permanent hors mission, reprise à la prochaine fenêtre et cadence espacée', () => {
  assert.match(app, /function delaiAvantProchainSuivi\(now = Date\.now\(\)\)/);
  assert.match(app, /function actualiserSuiviApresSynchro\(\)/);
  assert.match(app, /actualiserSuiviApresSynchro\(\);/);
  assert.match(app, /const echantillonDu = force \|\| suiviDerniereLectureAt === 0 \|\| elapsed >= SUIVI_CONVOYAGE_INTERVALLE_MS/);
  assert.match(app, /missions\.length \? \(echantillonDu \? SUIVI_CONVOYAGE_INTERVALLE_MS : Math\.max\(1000,[\s\S]*: delaiAvantProchainSuivi\(\)/);
  assert.match(app, /SUIVI_CONVOYAGE_INTERVALLE_MS = 10 \* 60000/);
  assert.doesNotMatch(app, /navigator\.geolocation\.watchPosition/);
  assert.match(app, /!\['annulee','terminee','cancelled','canceled','completed'\]/);
});

test('Recherche sélective : l’heure dépassée seule ne termine jamais l’Aller', () => {
  const {runInNewContext}=require('node:vm');
  const start=app.indexOf("        const convoyage=lireLocal(SUIVI_CONVOYAGE_KEY,{})[missionKey];");
  const end=app.indexOf("        const individual=",start);
  assert.ok(start>0&&end>start);
  const select=overrides=>runInNewContext('(function(){'+app.slice(start,end)+';return scope;})()',{
    lireLocal:()=>({}), SUIVI_CONVOYAGE_KEY:'gps', missionKey:'m', m:{status:'acceptee',pickup_start:'2026-01-01'},
    arriveeGps:()=>null,next:null,liveDelayPlan:null,onlyJonction:false,onlyLabel:null,refresh:false,refreshLabel:null,
    ...overrides
  });
  assert.equal(select({}), 'Aller');
  assert.equal(select({lireLocal:()=>({m:{status:'prise_en_charge'}})}), 'Aller');
  assert.equal(select({lireLocal:()=>({m:{status:'en_route'}})}), 'Retour');
  assert.equal(select({lireLocal:()=>({m:{status:'en_route'}}),next:{}}), 'Jonction');
  assert.equal(select({arriveeGps:()=>({arrivee:'2026-12-01'}),next:{}}), 'Jonction');
  assert.equal(select({m:{status:'terminee'}}), 'Retour');
  assert.equal(select({refresh:true}), '');
  assert.equal(select({onlyLabel:'Retour',next:{}}), 'Retour');
  assert.equal(select({onlyJonction:true}), 'Jonction');
  assert.equal(select({liveDelayPlan:{},next:{}}), 'Jonction décalée');
});
