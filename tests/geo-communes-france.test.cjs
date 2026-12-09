const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
// 29/11/2026 (Laurent : "oui on intègre les 35000 entrées") : avant ce jeu de données, la liste de secours VILLES
// ne couvrait que quelques dizaines de villes à la main. Une requête Supabase directe sur les missions réelles de
// l'utilisateur a montré 400+ villes de départ distinctes, quasiment aucune couverte — d'où "plus aucune distance
// à vol d'oiseau n'est filtrée" : ce n'était pas une régression, mais un problème d'échelle. chargerCommunesFrance
// charge le centre GPS officiel de chaque commune de France (geo.api.gouv.fr, via scripts/build_communes_france.py
// exécuté en CI) pour que la quasi-totalité des communes françaises se résolvent instantanément, sans géocodage réseau.

function fausseFetch(json) {
  return async () => ({ ok: true, json: async () => json });
}

test('chargerCommunesFrance() ajoute les communes du fichier à VILLES/trouverVille, une seule fois', async () => {
  const G = require('../geo.js');
  // Padding pour passer le garde-fou anti-fichier-tronqué (>= 30000 lignes), comme le vrai fichier de production.
  const padding = Array.from({length: 30000}, (_, i) => ['9' + String(10000 + i), 'Commune' + i, '01', 45 + i * 0.0001, 5 + i * 0.0001]);
  const jeu = [
    ['74225', 'Rumilly', '74', 45.86694, 5.94028],
    ['69123', 'Quincieux', '69', 45.9333, 4.7833],
    ...padding,
  ];
  const n = await G.chargerCommunesFrance(fausseFetch(jeu));
  assert.equal(n, jeu.length);
  const rumilly = G.trouverVille('Rumilly', '74');
  assert.ok(rumilly, 'Rumilly doit être trouvable après chargement');
  assert.equal(rumilly.source, 'commune_france');
  assert.ok(Math.abs(rumilly.lat - 45.86694) < 1e-4 && Math.abs(rumilly.lng - 5.94028) < 1e-4);

  // Un second chargement ne duplique rien (comme chargerVillesFrontalieres) : la fonction renvoie 0.
  const n2 = await G.chargerCommunesFrance(fausseFetch(jeu));
  assert.equal(n2, 0);
});

test('chargerCommunesFrance() ne doit jamais écraser une entrée déjà connue (ex. Cluses/Publier, cas spéciaux)', async () => {
  const G = require('../geo.js');
  // Cluses est déjà dans la liste de secours V (source 'reference') avant tout chargement du jeu de données complet.
  const cluses = G.trouverVille('Cluses', '74');
  assert.ok(cluses);
  assert.equal(cluses.source, 'reference', 'une entrée déjà présente (hand-curated) doit primer sur le jeu de données en vrac');
});

test('chargerCommunesFrance() refuse un fichier manifestement tronqué/invalide (garde-fou)', async () => {
  // Nouvelle instance isolée du module pour ne pas interférer avec les tests précédents (communesFranceChargees déjà à true).
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  await assert.rejects(() => G.chargerCommunesFrance(fausseFetch([['74225', 'Rumilly', '74', 45.86694, 5.94028]])));
  delete require.cache[require.resolve('../geo.js')];
});

test('data/communes-france.json (produit par la CI) contient bien les villes testées, si le fichier existe déjà en local', () => {
  const p = path.join(__dirname, '..', 'data', 'communes-france.json');
  if (!fs.existsSync(p)) return; // pas encore généré dans cet environnement : la CI s'en charge, rien à tester ici.
  const d = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.ok(Array.isArray(d) && d.length >= 30000, 'jeu de données suspect (trop peu de communes)');
  const noms = new Set(d.map(x => x[1]));
  for (const v of ['Rumilly', 'Epagny Metz-Tessy', 'Quincieux', 'Cluses', 'Publier']) assert.ok(noms.has(v), v + ' manquante');
});


test('variantes de communes françaises : ligatures, apostrophes et CEDEX', async () => {
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  const rows = [
    ['67204','Hœnheim','67',48.6,7.75],
    ['59009',"Villeneuve-d'Ascq",'59',50.6,3.14],
    ['21355','Longvic','21',47.28,5.06]
  ];
  await G.chargerCommunesFrance(fausseFetch(Array.from({length:30000},(_,i)=>rows[i%rows.length])));
  assert.equal(G.trouverVille('Hoenheim','67').codeInsee,'67204');
  assert.equal(G.trouverVille("Villeneuve- D\\'Ascq",'59').codeInsee,'59009');
  assert.equal(G.trouverVille('Longvic CEDEX 02','21').codeInsee,'21355');
  assert.equal(G.trouverVille('Hoenheim','74'),null);
  delete require.cache[require.resolve('../geo.js')];
});

test('DriiveMe : un code postal allemand absent de l’index postal est retrouvé par le nom de ville', async () => {
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  const rows = Array.from({length:30000},(_,i)=>['9'+String(10000+i),'Commune fictive '+i,'01',45,5]);
  await G.chargerCommunesFrance(fausseFetch(rows));
  const norm = s => String(s||'').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/[’'\\x60\\-_.]/g,' ').replace(/\\s+/g,' ').trim();
  const shard = name => { let h=0; for(const c of norm(name)) h=(h*31+c.codePointAt(0))&255; return h.toString(16).padStart(2,'0'); };
  const m = {platform:'DriiveMe',from_city:'Frankfurt',from_postal_code:'60549',origin:{city:'Frankfurt',postal_code:'60549'}};
  const fetchFn = async url => ({ok:true,json:async()=>url.includes('pays-europe-noms/')?({frankfurt:['DE']}):({})});
  assert.equal(G.paysMission(m,'origin'),null);
  assert.equal(await G.chargerPaysEuropeMission(m,'origin',fetchFn),true);
  assert.equal(G.paysMission(m,'origin'),'DE');
  delete require.cache[require.resolve('../geo.js')];
});

test('variantes européennes : nom, code postal, GPS et pays restent cohérents', async () => {
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  await G.chargerCommunesEurope('CH',fausseFetch([[1,'Cœur','Coeur',[],46,6],[2,"L'Abbaye","L'Abbaye",[],46.6,6.3]]));
  await G.chargerCodesPostauxEurope('CH',fausseFetch([['1344',"L'Abbaye"],['1111','Cœur']]));
  assert.equal(G.trouverVilleEurope("L\\'Abbaye",'CH').id,2);
  assert.equal(G.trouverVilleEurope('Coeur','CH').id,1);
  assert.equal(G.verifierCodePostalEurope("L\\'Abbaye",'CH','1344'),true);
  assert.equal(G.verifierCodePostalEurope('Coeur','CH','1344'),false);
  assert.equal(G.verifierGpsEurope("L\\'Abbaye",'CH',46.6,6.3),true);
  assert.equal(G.trouverVilleEurope('Coeur','IT'),null);
  delete require.cache[require.resolve('../geo.js')];
});


test('arrondissements de Paris, Lyon et Marseille se résolvent vers leur commune officielle', async () => {
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  const rows = [
    ['75056','Paris','75',48.8566,2.3522],
    ['69123','Lyon','69',45.7640,4.8357],
    ['13055','Marseille','13',43.2965,5.3698],
  ];
  await G.chargerCommunesFrance(fausseFetch(Array.from({length:30000},(_,i)=>rows[i%rows.length])));
  for (const alias of ['Paris 09','Paris 9e','Paris 09e arrondissement','Paris 20e']) {
    assert.equal(G.trouverVille(alias,'75')?.codeInsee,'75056',alias);
    assert.equal(G.departementMission({from_city:alias,from_department:'75',origin:{postal_code:'75009'}},'origin'),'75',alias);
  }
  for (const alias of ['Lyon 3e','Lyon 03','Lyon 1er arrondissement']) {
    assert.equal(G.trouverVille(alias,'69')?.codeInsee,'69123',alias);
  }
  for (const alias of ['Marseille 13e','Marseille 02','Marseille 16e arrondissement']) {
    assert.equal(G.trouverVille(alias,'13')?.codeInsee,'13055',alias);
  }
  assert.equal(G.trouverVille('Paris 21','75'),null,'un numéro hors des 20 arrondissements ne doit pas être normalisé');
  delete require.cache[require.resolve('../geo.js')];
});

test('département INSEE prioritaire sur le code postal aéroportuaire, sans confusion étrangère ou homonyme', async () => {
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  const rows = [
    ['91479','Paray-Vieille-Poste','91',48.71,2.36],
    ['01001','Commune Homonyme','01',46,5],
    ['02001','Commune Homonyme','02',49,3]
  ];
  await G.chargerCommunesFrance(fausseFetch(Array.from({length:30000},(_,i)=>rows[i%rows.length])));
  const m = {from_city:'Paray-Vieille-Poste',from_department:'94',origin:{postal_code:'94390'}};
  assert.equal(G.departementMission(m,'origin'),'91');
  assert.equal(G.departementMission({to_city:'Paray-Vieille-Poste',to_department:'94'},'destination'),'91');
  assert.equal(G.departementMission({from_city:'Commune Homonyme',from_department:'02'},'origin'),'02');
  assert.equal(G.departementMission({from_city:'Paray-Vieille-Poste',from_department:'CH'},'origin'),null);
  delete require.cache[require.resolve('../geo.js')];
});

 test('Vauciennes: homonymes, département erroné, GPS et code postal contradictoires', async () => {
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  const rows = [['60658','Vauciennes','60',49.23,3.04],['51597','Vauciennes','51',49.05,3.89]];
  await G.chargerCommunesFrance(fausseFetch(Array.from({length:30000},(_,i)=>rows[i%2])));
  const mission = origin => ({from_city:'Vauciennes',from_department:'02',origin});
  assert.equal(G.departementMission(mission({postal_code:'60117'}),'origin'),'60');
  assert.equal(G.departementMission(mission({postal_code:'51480'}),'origin'),'51');
  assert.equal(G.departementMission(mission({lat:49.23,lng:3.04}),'origin'),'60');
  assert.equal(G.departementMission(mission({lat:49.05,lng:3.89,postal_code:'60117'}),'origin'),null);
  assert.equal(G.departementMission(mission({}),'origin'),null);
  assert.equal(G.communeMissionAmbigue(mission({postal_code:'60117'}),'origin'),false);
  assert.equal(G.communeMissionAmbigue(mission({}),'origin'),true);
  assert.equal(G.communeMissionAmbigue(mission({lat:49.05,lng:3.89,postal_code:'60117'}),'origin'),true);
  assert.equal(G.departementMission({to_city:'Vauciennes',to_department:'02',destination:{postal_code:'51480'}},'destination'),'51');
  delete require.cache[require.resolve('../geo.js')];
});

test('une adresse BAN locale départage des homonymes quand le code postal ne correspond à aucun', async () => {
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  const rows = [['60658','Vauciennes','60',49.23,3.04],['51597','Vauciennes','51',49.05,3.89]];
  await G.chargerCommunesFrance(fausseFetch(Array.from({length:30000},(_,i)=>rows[i%2])));
  await G.chargerAdressesHomonymes(fausseFetch({vauciennes:[
    ['10','','Rue Exemple','60',49.23,3.04],['11','','Rue Exemple','60'],['11','','Rue Exemple','51']
  ]}));
  const m = (street, postal_code='02600') => ({from_city:'Vauciennes',from_department:'02',origin:{street,postal_code}});
  assert.equal(G.departementMission(m('10 rue Exemple'),'origin'),'60');
  assert.deepEqual(G.coordonnees(m('10 rue Exemple'),'origin'),{lat:49.23,lng:3.04,precision:'adresse'});
  const pointLocal = await G.chercherPoint(m('10 rue Exemple'),'origin',() => { throw Error('Requête externe inattendue'); });
  assert.deepEqual(pointLocal.point,{lat:49.23,lng:3.04,precision:'adresse'});
  assert.equal(pointLocal.trouve,true);
  assert.equal(G.coordonnees(m('10 rue Exemple','51480'),'origin').precision,'ville');
  assert.equal(G.departementMission(m('11 rue Exemple'),'origin'),null);
  assert.equal(G.departementMission(m('12 rue Exemple'),'origin'),null);
  assert.equal(G.departementMission(m('10 rue Exemple','51480'),'origin'),'51');
  delete require.cache[require.resolve('../geo.js')];
});

test('les centres des arrondissements ne remplacent pas la commune principale', async () => {
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  const rows = [['75056','Paris','75',48.8566,2.3522],['75109','Paris 9e Arrondissement','75',48.876,2.337],['75120','Paris 20e Arrondissement','75',48.864,2.399],['69123','Lyon','69',45.764,4.8357],['69383','Lyon 3e Arrondissement','69',45.75,4.86],['13055','Marseille','13',43.2965,5.3698],['13209','Marseille 9e Arrondissement','13',43.23,5.43]];
  await G.chargerCommunesFrance(fausseFetch(Array.from({length:30000},(_,i)=>rows[i%rows.length])));
  assert.equal(G.trouverVille('Paris','75').codeInsee,'75056');
  assert.equal(G.trouverVille('Paris 09','75').codeInsee,'75109');
  assert.equal(G.trouverVille('Paris 09','75').lat,48.876);
  assert.equal(G.trouverVille('Paris 20e','75').codeInsee,'75120');
  assert.equal(G.trouverVille('Lyon 03','69').codeInsee,'69383');
  assert.equal(G.trouverVille('Marseille 09','13').codeInsee,'13209');
  assert.equal(G.departementMission({from_city:'Paris 09',origin:{postal_code:'75009'}},'origin'),'75');
  delete require.cache[require.resolve('../geo.js')];
});


test('DriiveMe : repli européen par nom après échec postal, même avec index en cache', async () => {
  delete require.cache[require.resolve('../geo.js')];
  const G = require('../geo.js');
  await G.chargerCommunesFrance(fausseFetch(Array.from({length:30000},(_,i)=>['9'+String(10000+i),'Commune fictive '+i,'01',45,5])));
  let postalReads=0;
  const fetchFn=async url=>({ok:true,json:async()=>{
    if(url.includes('pays-europe-noms/')) return {frankfurt:['DE']};
    postalReads++; return {};
  }});
  const m={platform:'DriiveMe',from_city:'Frankfurt',origin:{city:'Frankfurt',postal_code:'60549'}};
  const first={...m,from_city:'Ville inconnue',origin:{city:'Ville inconnue',postal_code:'60549'}};
  await G.chargerPaysEuropeMission(first,'origin',fetchFn);
  assert.equal(G.paysMission(m,'origin'),null);
  await G.chargerPaysEuropeMission(m,'origin',fetchFn);
  assert.equal(G.paysMission(m,'origin'),'DE');
  assert.equal(postalReads,1);
  delete require.cache[require.resolve('../geo.js')];
});
