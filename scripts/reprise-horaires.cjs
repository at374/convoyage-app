'use strict';
const fs=require('node:fs'),{example}=require('./essai-escargot.cjs');
const base='audit/reprise/';
(async()=>{
 const data=JSON.parse(fs.readFileSync(base+'sources.json'));
 let count=0;
 for(const r of data.rows){
  if(r.etat!=='Extrait à tester')continue;
  try{
   r.exemple=await example(fs.readFileSync(base+r.id+'.zip'),r.url,[r.date]);
   r.etat=r.exemple?'Course directe retrouvée':'Extrait sans exemple direct';
   if(r.exemple)count++;
  }catch(e){r.etat='Indexation à reprendre · '+e.message.slice(0,100);}
 }
 console.log(data.rows.length,count);
 fs.writeFileSync(base+'resultats.json',JSON.stringify(data));
 if(!count)throw Error('Aucun trajet retrouvé');
})();
