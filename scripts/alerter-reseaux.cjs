#!/usr/bin/env node
// 24/12/2026 (Laurent : « tous les moteurs doivent être mis à jour régulièrement pour ne pas bloquer, tu dois
// mettre en place une vérification automatique ») : scripts/verifier-reseaux.cjs détecte déjà chaque jour les
// réseaux en échec (calendrier expiré ou aucune course trouvée), mais l'étape workflow qui l'exécute a
// `continue-on-error: true` (volontaire : un réseau en échec ne doit jamais bloquer la publication des ~750
// autres), donc le job reste « vert » et personne n'est prévenu. Ce script lit le résumé JSON produit par
// verifier-reseaux.cjs et ouvre/actualise une Issue GitHub quand des réseaux restent en échec, puis la ferme
// automatiquement quand tout redevient OK — sans jamais faire échouer le workflow lui-même.
// Usage : node scripts/alerter-reseaux.cjs chemin/vers/verification-reseaux.json
'use strict';
const fs=require('fs'),cp=require('child_process');
const jsonPath=process.argv[2];
const TITLE='🚨 Vérification quotidienne des réseaux transport — réseaux en échec';
const MARKER='<!-- alerter-reseaux.cjs : ne pas modifier cette ligne, utilisée pour retrouver cette issue -->';

function gh(args,opts){
 const res=cp.spawnSync('gh',args,{encoding:'utf8',...opts});
 if(res.status!==0){
  console.error('[alerter-reseaux] échec gh '+args.join(' ')+' : '+(res.stderr||res.stdout||'').slice(0,500));
  return null;
 }
 return res.stdout;
}

function findExistingIssue(repo){
 // On ne peut pas filtrer par titre côté API REST liste ; on relit les issues ouvertes et on cherche le marqueur.
 const out=gh(['api',repo+'/issues?state=open&per_page=100','--jq','.[] | select(.pull_request == null) | {number, body}']);
 if(!out)return null;
 for(const line of out.split('\n')){
  if(!line.trim())continue;
  try{
   const issue=JSON.parse(line);
   if(typeof issue.body==='string'&&issue.body.includes(MARKER))return issue.number;
  }catch(_){/* ligne non-JSON, ignorée */}
 }
 return null;
}

function buildBody(data){
 const lines=[MARKER,'',
  'Détecté automatiquement par `scripts/verifier-reseaux.cjs` (exécuté chaque jour par `.github/workflows/build-regional-gtfs.yml`).',
  '',
  '**'+data.ok+' / '+data.total+' réseaux OK ; '+data.expired+' calendriers expirés ; '+data.failed+' échecs.**',
  '',
  'Généré le '+data.generatedAt+'.',
  '',
  '| Réseau | Fichier | Statut | Détail |','|---|---|---|---|'];
 for(const p of data.problems)lines.push('| '+[p.id,p.file,p.statut,p.detail].join(' | ')+' |');
 lines.push('','Voir `docs/VERIFICATION-RESEAUX.md` pour le détail complet (y compris les réseaux OK). Cette Issue se ferme automatiquement d\u2019elle-même dès que tous les réseaux repassent OK.');
 return lines.join('\n');
}

function main(){
 if(!jsonPath){console.error('[alerter-reseaux] usage : node scripts/alerter-reseaux.cjs chemin.json');process.exit(0);}
 if(!fs.existsSync(jsonPath)){console.log('[alerter-reseaux] '+jsonPath+' absent, rien à faire.');process.exit(0);}
 const repo=process.env.GH_REPO||process.env.GITHUB_REPOSITORY;
 if(!repo){console.log('[alerter-reseaux] GITHUB_REPOSITORY absent (hors CI ?), rien à faire.');process.exit(0);}
 const repoApi='repos/'+repo;
 let data;
 try{data=JSON.parse(fs.readFileSync(jsonPath,'utf8'));}
 catch(e){console.error('[alerter-reseaux] JSON illisible : '+e.message);process.exit(0);}

 const existing=findExistingIssue(repoApi);
 if(!data.problems||!data.problems.length){
  if(existing){
   gh(['api',repoApi+'/issues/'+existing+'/comments','-f','body=Tous les réseaux sont repassés OK ('+data.generatedAt+'). Fermeture automatique.']);
   gh(['api',repoApi+'/issues/'+existing,'-X','PATCH','-f','state=closed']);
   console.log('[alerter-reseaux] Issue #'+existing+' fermée (plus aucun réseau en échec).');
  } else {
   console.log('[alerter-reseaux] Aucun réseau en échec, rien à signaler.');
  }
  return;
 }
 const body=buildBody(data);
 if(existing){
  gh(['api',repoApi+'/issues/'+existing,'-X','PATCH','-f','title='+TITLE,'-f','body='+body]);
  console.log('[alerter-reseaux] Issue #'+existing+' mise à jour ('+data.problems.length+' réseau(x) en échec).');
 } else {
  const out=gh(['api',repoApi+'/issues','-f','title='+TITLE,'-f','body='+body,'-f','labels[]=bug']);
  console.log('[alerter-reseaux] Nouvelle Issue créée ('+data.problems.length+' réseau(x) en échec).');
  if(out){try{console.log((JSON.parse(out).html_url)||'');}catch(_){/* ignore */}}
 }
}
main();
