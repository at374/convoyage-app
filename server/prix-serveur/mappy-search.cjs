'use strict';
const {parseFare}=require('./mappy-fare.cjs');
const {identifyOffer,resolveStation}=require('./station-codes.cjs');
const {sameStation}=require('./mappy-match.cjs');
const stations=require('./stations-sncf.json');
async function searchMappy(browser,{origin,destination,date,time,maxOffers=12}){
 if(!origin||!destination||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time))throw Error('Invalid train search');
 const context=await browser.newContext({locale:'fr-FR',timezoneId:'Europe/Paris',viewport:{width:1440,height:1000}});
 try{
 const p=await context.newPage();
 await p.goto('https://fr.mappy.com/itineraire#/train/'+encodeURIComponent(origin)+'/'+encodeURIComponent(destination)+'/train',{waitUntil:'domcontentloaded',timeout:30000});
 await p.waitForTimeout(8000);
 const tip=p.locator('.ReactModal__Overlay:visible').filter({hasText:'Le saviez-vous ?'});
 if(await tip.locator('button:visible').count()===1)await tip.locator('button:visible').click();
 await p.getByText('Partir maintenant',{exact:true}).click({timeout:10000});
 await p.getByText('On part plus tard...',{exact:true}).click({timeout:10000});
 await p.locator('input[type=date]:visible').fill(date);
 await p.locator('input[type=time]:visible').fill(time);
 await p.getByText('Valider',{exact:true}).filter({visible:true}).click();
 await p.waitForTimeout(8000);
 await p.locator('[title="Train"]:visible').click({timeout:15000});
 await p.waitForTimeout(8000);
 const cards=p.locator('li').filter({hasText:/Départ (aujourd'hui|demain|le )/});
 await cards.first().waitFor({state:'visible',timeout:15000}).catch(()=>{});
 const offers=[];
 for(let i=0,n=Math.min(await cards.count(),Math.max(1,Math.min(30,Number(maxOffers)||12)));i<n;i++){
 const card=cards.nth(i),link=card.locator('a[href*="price="]').first();
 if(!await link.count())await card.click({timeout:5000}).catch(()=>{});
 await link.waitFor({state:'attached',timeout:5000}).catch(()=>{});
 const detail=card.getByText('Voir détails',{exact:true});
 if(await detail.count()===1){
  await detail.click({timeout:5000}).catch(e=>{if(process.env.MAPPY_DIAG==='1')console.log('DETAIL_CLICK',String(e.message).slice(0,300));});
  if(process.env.MAPPY_DIAG==='1'){await p.waitForTimeout(1500);console.log('DETAIL_BODY', (await p.locator('body').innerText()).slice(0,14000));}
 }
 const description=await card.innerText();
 for(const href of await card.locator('a').evaluateAll(es=>es.map(e=>e.href))){
 const fare=parseFare(href);
 if(fare&&fare.departure.startsWith(date+'-')){
 const arrival=/Arrivée([^\n]*?) - (\d{2})h(\d{2}) à /i.exec(description);
 const departureLabel=/Départ([^\n]*?) - (\d{2})h(\d{2}) de /i.exec(description);
 const changes=/2ème classe - (Direct|\d+ correspondances?)/i.exec(description);
 const originName=/Départ[^\n]*? - \d{2}h\d{2} de ([^\n]+)/i.exec(description)?.[1]?.trim();
 const destinationName=/Arrivée[^\n]*? - \d{2}h\d{2} à ([^\n]+)/i.exec(description)?.[1]?.trim();
 if(arrival&&departureLabel&&fare.departure===date+'-'+departureLabel[2]+'-'+departureLabel[3]&&arrival[1].trim()===departureLabel[1].trim()&&changes&&originName&&destinationName){
 const candidate={...fare,originName,destinationName,arrivalTime:arrival[2]+':'+arrival[3],arrivalLabel:arrival[0],connections:changes[1].toLowerCase()==='direct'?0:parseInt(changes[1],10),description};
 if(!offers.some(x=>['departure','arrivalTime','connections','cents','origin','destination','originName','destinationName'].every(k=>x[k]===candidate[k])))offers.push(candidate);
 }
 }
 }
 }
 return offers.map(offer=>({...offer,stationIdentity:identifyOffer(offer,stations)}));
 }finally{await context.close();}
}
// Mappy's door-to-door search can substitute a nearby station. Keep the requested
// station identity immutable, and try one alternative wording if that happens.
function stationQuery(station){
 const name=station.name.trim();
 if(/\bgare\b/i.test(name))return name;
 return /^[aeiouyhàâéèêëîïôùûü]/i.test(name)?"Gare d'"+name:"Gare de "+name;
}
function stationPairQueries(origin,destination,rows=stations){
 const from=resolveStation(origin,rows),to=resolveStation(destination,rows);
 if(!from||!to||sameStation(from.uic,to.uic))return null;
 const official=[stationQuery(from),stationQuery(to)];
 const raw=[origin,destination].map((v,i)=>/^(?:stop_area:SNCF:)?\d{8}$/i.test(String(v).trim())?official[i]:String(v).trim());
 const queries=[raw];
 if(raw.some((v,i)=>v.toLowerCase()!==official[i].toLowerCase()))queries.push(official);
 return {from,to,queries};
}
async function searchMappyExact(browser,args,{searcher=searchMappy,rows=stations,onAttempt=()=>{}}={}){
 const pair=stationPairQueries(args.origin,args.destination,rows);
 if(!pair)return [];
 const exact=o=>sameStation(o.stationIdentity?.originUic,pair.from.uic)&&sameStation(o.stationIdentity?.destinationUic,pair.to.uic)&&(!pair.from.commercialCode||o.origin===pair.from.commercialCode)&&(!pair.to.commercialCode||o.destination===pair.to.commercialCode);
 let lastError=null,hadResponse=false;
 for(const [origin,destination] of pair.queries){
  try{
   const offers=await searcher(browser,{...args,origin,destination});
   hadResponse=true;
   const accepted=offers.filter(exact);
   onAttempt({origin,destination,observed:offers.map(o=>({origin:o.originName,destination:o.destinationName,connections:o.connections})),accepted:accepted.length});
   if(accepted.length)return accepted;
  }catch(e){lastError=e;onAttempt({origin,destination,error:String(e.message||e).slice(0,200)});}
 }
 if(!hadResponse&&lastError)throw lastError;
 return [];
}
module.exports={searchMappy,searchMappyExact,stationPairQueries};
if(require.main===module){
 const a=require('node:assert/strict');
 (async()=>{
  const rows=[{name:'Lyon Perrache',uic:'87722025'},{name:'Lyon-Saint-Exupéry TGV',uic:'87762906'},{name:'Grenoble',uic:'87747006'}];
  const args={origin:'Lyon Perrache Gare',destination:'Grenoble Gare',date:'2027-01-02',time:'08:00'};
  const wrong={originName:'Lyon-Saint-Exupéry TGV',destinationName:'Grenoble',origin:'FRJDQ',destination:'FRGNB',stationIdentity:{originUic:'87762906',destinationUic:'87747006'}};
  const correct={...wrong,originName:'Lyon Perrache',origin:'FRXXX',stationIdentity:{originUic:'87722025',destinationUic:'87747006'}};
  const calls=[];
  const result=await searchMappyExact(null,args,{rows,searcher:async(_,q)=>{calls.push([q.origin,q.destination]);return calls.length===1?[wrong]:[wrong,correct];}});
  a.deepEqual(calls,[['Lyon Perrache Gare','Grenoble Gare'],['Gare de Lyon Perrache','Gare de Grenoble']]);
  a.deepEqual(result,[correct]);
  a.deepEqual(await searchMappyExact(null,args,{rows,searcher:async()=>[wrong]}),[]);
  let n=0;
  a.deepEqual(await searchMappyExact(null,args,{rows,searcher:async()=>{n++;return [correct];}}),[correct]);a.equal(n,1);
  a.equal(stationPairQueries('Lyon','Grenoble',rows),null);
  a.deepEqual(stationPairQueries('87722025','87747006',rows).queries,[['Gare de Lyon Perrache','Gare de Grenoble']]);
  a.equal(stationPairQueries('Lyon Perrache','Lyon Perrache',rows),null);
  console.log('Exact station search and bounded fallback tests passed');
 })().catch(e=>{console.error(e);process.exitCode=1;});
}

