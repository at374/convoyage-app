'use strict';
const {parseFare}=require('./mappy-fare.cjs');
const {identifyOffer,resolveStation}=require('./station-codes.cjs');
const {sameStation,matchFareByUic}=require('./mappy-match.cjs');
const stations=require('./stations-sncf.json');
// Read the actual Mappy card together with its reservation link; never open it.
function unavailableTrain(description){
 return /(?:^|\n)\s*(?:(?:train|trajet|offre)\s+)?(?:complet(?:e|s|es)?|indisponible|sold out|aucune place disponible|plus de places disponibles)\s*[.!]?\s*(?=\n|$)/i.test(String(description||''));
}
function parseMappyCard(description,href,date){
 if(unavailableTrain(description))return null;
 const fare=parseFare(href);
 if(!fare||!fare.departure.startsWith(date+'-'))return null;
 const line=String(description||'').replace(/\s+/g,' ').trim();
 const m=/Départ\s+(.+?)\s*-\s*(\d{2})h(\d{2})\s+de\s+(.+?)\s+Arrivée\s+(.+?)\s*-\s*(\d{2})h(\d{2})\s+à\s+(.+?)\s+2(?:ème|e)\s+classe\s*-\s*(Direct|\d+\s+correspondances?)/i.exec(line);
 if(!m||m[1].trim()!==m[5].trim()||fare.departure!==date+'-'+m[2]+'-'+m[3])return null;
 return {...fare,originName:m[4].trim(),destinationName:m[8].trim(),arrivalTime:m[6]+':'+m[7],connections:m[9].toLowerCase()==='direct'?0:parseInt(m[9],10),description};
}
async function dismissMappyOverlays(p){
 // Mappy's consent overlays can appear in succession, including while a tip is open.
 // Re-evaluate the visible buttons after a transient interception, with a fixed retry limit.
 let lastError=null;
 for(let i=0;i<5;i++){
  const reject=p.getByRole('button',{name:/^(Continue without agreeing|Continuer sans accepter|Tout refuser|Refuser tout|I refuse|Je refuse)$/i});
  const tip=p.locator('.ReactModal__Overlay:visible').filter({hasText:'Le saviez-vous ?'}).locator('button:visible');
  const target=await reject.count()?reject.first():(await tip.count()===1?tip:null);
  if(!target)return;
  try{await target.click({timeout:2300});lastError=null;}
  catch(e){lastError=e;await p.waitForTimeout(350);}
 }
 if(lastError)throw lastError;
}
// Public Mappy itinerary URL, as observed after validating the date in its UI.
// This is a page address, not a call to a rail or Mappy API.
function mappyDatedUrl({origin,destination,date,time}){
 if(!origin||!destination||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('Invalid dated Mappy query');
 return 'https://fr.mappy.com/itineraire#/recherche/'+encodeURIComponent(origin)+'/'+encodeURIComponent(destination)+'?departureDateTime='+encodeURIComponent(date+'T'+time);
}
function hasMappyDate(url,date,time){
 try{
  const u=new URL(url);
  return u.hostname==='fr.mappy.com'&&new URLSearchParams(u.hash.split('?')[1]||'').get('departureDateTime')===date+'T'+time;
 }catch{return false;}
}
// If the result list is extended in place, avoid re-opening previously
// harvested cards. A replacement or reorder must be read from its beginning.
function safeMoreLink(href,target){
 if(target&&target.toLowerCase()!=='_self')return false;
 if(!href)return true;
 try{return new URL(href).hostname==='fr.mappy.com'&&new URL(href).protocol==='https:';}catch{return false;}
}
function moreCardStart(before,after){
 return after.length>before.length&&before.every((x,i)=>x===after[i])?before.length:0;
}
async function searchMappy(browser,{origin,destination,date,time,maxOffers=12,prefill=false,signal,targetTrain,attemptDeadlineMs=Infinity}){
 if(!origin||!destination||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time))throw Error('Invalid train search');
 if(signal?.aborted)throw Error('Mappy search deadline reached');
 const context=await browser.newContext({locale:'fr-FR',timezoneId:'Europe/Paris',viewport:{width:1440,height:1000}});
 // Closing only this search's context cancels an outstanding Playwright
 // navigation/click and releases the shared worker queue, not the browser.
 let closePromise;
 const close=()=>closePromise??=(context.close().catch(()=>{}));
 const abort=()=>{void close();};
 signal?.addEventListener('abort',abort,{once:true});
 try{
 if(signal?.aborted){await close();throw Error('Mappy search deadline reached');}
 const p=await context.newPage();
 // Limit top-level navigation for every page, including a newly opened tab.
 await context.route('**/*',route=>{
  const req=route.request();
  if(req.isNavigationRequest()&&new URL(req.url()).hostname!=='fr.mappy.com'){
   let top=true;try{top=!req.frame().parentFrame();}catch(_){}
   if(top)return route.abort();
  }
  return route.continue();
 });
 if(prefill){
  await p.goto(mappyDatedUrl({origin,destination,date,time}),{waitUntil:'domcontentloaded',timeout:30000});
  await p.waitForTimeout(8000);
  await dismissMappyOverlays(p);
 }else{
  await p.goto('https://fr.mappy.com/itineraire#/train/'+encodeURIComponent(origin)+'/'+encodeURIComponent(destination)+'/train',{waitUntil:'domcontentloaded',timeout:30000});
  await p.waitForTimeout(8000);
  await dismissMappyOverlays(p);
  await p.getByText('Partir maintenant',{exact:true}).click({timeout:10000});
  await p.getByText('On part plus tard...',{exact:true}).click({timeout:10000});
  await p.locator('input[type=date]:visible').fill(date);
  await p.locator('input[type=time]:visible').fill(time);
  await p.getByText('Valider',{exact:true}).filter({visible:true}).click();
  await p.waitForTimeout(8000);
  await dismissMappyOverlays(p);
 }
 const cards=p.locator('li').filter({hasText:/Départ (aujourd['’]hui|demain|le )/i});
 // The dated URL can already be in rail mode. Do not require a separate
 // tab click when actual train cards are already visible.
 if(!await cards.first().isVisible()){
  try{await p.locator('[title="Train"]:visible').click({timeout:15000});}
  catch(e){
   if(process.env.MAPPY_CARD_DIAG==='1'||process.env.MAPPY_TRAIN_DIAG==='1')console.log('MAPPY_TRAIN_TAB_DIAG',JSON.stringify({origin,destination,date,time,url:p.url(),cardCount:await cards.count().catch(()=>0),body:(await p.locator('body').innerText().catch(()=> '')).slice(0,6000)}));
   // A concurrent render may have exposed the cards during the click.
   if(!await cards.first().isVisible().catch(()=>false)){
    // Confirmed public car-route screen, with the requested date retained
    // and no Train tab: this is no rail offer, not an automation failure.
    const carPage=hasMappyDate(p.url(),date,time)&&/\/voiture\//.test(new URL(p.url()).hash)&&await p.getByText('Sans péage',{exact:true}).isVisible().catch(()=>false);
    if(carPage){
     if(process.env.MAPPY_CARD_DIAG==='1'||process.env.MAPPY_TRAIN_DIAG==='1')console.log('MAPPY_NO_RAIL_MODE',JSON.stringify({origin,destination,date,time}));
     return [];
    }
    throw e;
   }
  }
 }
 await dismissMappyOverlays(p);
 let cardsVisible=true;
 await cards.first().waitFor({state:'visible',timeout:23000}).catch(()=>{cardsVisible=false;});
 await dismissMappyOverlays(p);
 if(!hasMappyDate(p.url(),date,time))throw Error('Mappy did not retain the requested departure date/time');
 if(!cardsVisible&&(process.env.MAPPY_CARD_DIAG==='1'||process.env.MAPPY_TRAIN_DIAG==='1'))console.log('MAPPY_EMPTY_DIAG',JSON.stringify({origin,destination,date,time,url:p.url(),cardCount:await cards.count(),body:(await p.locator('body').innerText().catch(()=> '')).slice(0,6000)}));
 const offers=[];let detailCaptured=false;
 const limit=Math.max(1,Math.min(30,Number(maxOffers)||12));
 const collect=async(start=0,extra=false)=>{
 for(let i=start,n=Math.min(await cards.count(),limit);i<n&&offers.length<limit;i++){
 if(extra&&attemptDeadlineMs-Date.now()<12000)break;
 const card=cards.nth(i),link=card.locator('a[href*="price="]').first();
 if(!await link.count())await card.click({timeout:5000}).catch(()=>{});
 await link.waitFor({state:'attached',timeout:5000}).catch(()=>{});
 // The details button opens a different Mappy route and does not expose
 // the intermediate rail station in the observed Lyon–Grenoble offer.
 // Keep the offer card intact. Connections without a verified via remain unpriced.
 const description=await card.innerText();
 if(process.env.MAPPY_CARD_DIAG==='1' && /\d+\s+correspondances?/i.test(description)){
  console.log('MAPPY_CONNECTION_CARD',JSON.stringify({description:description.slice(0,4000),controls:await card.locator('button,[role=button],summary').evaluateAll(es=>es.map(e=>({text:(e.innerText||'').trim(),title:e.getAttribute('title'),aria:e.getAttribute('aria-label')}))).catch(()=>[])}));
 }
 for(const href of await card.getByRole('link',{name:'Réserver',exact:true}).evaluateAll(es=>es.map(e=>e.href))){
  const candidate=parseMappyCard(description,href,date);
  if(candidate&&candidate.connections>0&&process.env.MAPPY_CARD_DIAG==='1'){
   try{
    const raw=new URL(href).hostname==='clk.tradedoubler.com'?href.slice(href.indexOf('&url=')+5):href;
    const target=new URL(raw.startsWith('https%3A')?decodeURIComponent(raw):raw);
    if(target.hostname==='www.sncf-connect.com')console.log('MAPPY_CONNECTION_LINK_KEYS',JSON.stringify({departure:candidate.departure,keys:[...new Set(target.searchParams.keys())]}));
   }catch(_){}
  }
  if(candidate&&!offers.some(x=>['departure','arrivalTime','connections','cents','origin','destination','originName','destinationName'].every(k=>x[k]===candidate[k])))offers.push(candidate);
  if(candidate&&candidate.connections>0&&!detailCaptured&&process.env.MAPPY_CARD_DIAG==='1'){
   const detail=card.getByRole('button',{name:'Voir détails',exact:true});
   if(await detail.count()===1){
    detailCaptured=true;
    try{
     console.log('MAPPY_CONNECTION_TARGET',JSON.stringify({departure:candidate.departure,arrivalTime:candidate.arrivalTime,cents:candidate.cents}));
     await detail.click({timeout:5000});await p.waitForTimeout(4500);
     console.log('MAPPY_DETAIL_CONTROLS',JSON.stringify(await p.locator('button,[role=button],summary,[aria-expanded]').evaluateAll(es=>es.filter(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0).map(e=>({text:(e.innerText||'').trim().slice(0,200),title:e.getAttribute('title'),aria:e.getAttribute('aria-label'),expanded:e.getAttribute('aria-expanded')})).slice(0,100)).catch(()=>[])));
     console.log('MAPPY_CONNECTION_DETAILS',JSON.stringify({url:p.url(),text:(await p.locator('body').innerText()).slice(0,12000)}));
     await p.goBack({waitUntil:'domcontentloaded',timeout:10000});await dismissMappyOverlays(p);
    }catch(e){console.log('MAPPY_CONNECTION_DETAILS_ERROR',String(e.message||e).slice(0,300));}
   }
  }
 }

 }
 };
 await collect();
 // Mappy initially lists only a few trains. One extra public page can
 // expose the missing departure. Retain all earlier offers and verify
 // the same date and station identity as before. No open booking links.
 const hasTarget=targetTrain&&matchFareByUic(offers.map(o=>({...o,stationIdentity:identifyOffer(o,stations)})),targetTrain);
 if(cardsVisible&&offers.length<limit&&!hasTarget&&!signal?.aborted&&attemptDeadlineMs-Date.now()>=16000){
  const more=p.getByText('Voir plus de trajets',{exact:true}).filter({visible:true});
  if(await more.count()===1){
   const control=await more.evaluate(e=>{const a=e.closest('a');return {href:a?.href||null,target:a?.target||null,tag:e.tagName};});
   if(!safeMoreLink(control.href,control.target)){
    if(process.env.MAPPY_CARD_DIAG==='1'||process.env.MAPPY_PAGINATION_DIAG==='1')console.log('MAPPY_MORE_EXTERNAL_SKIPPED',JSON.stringify({tag:control.tag,host:control.href?new URL(control.href).hostname:null}));
   }else{
   const initialOffers=offers.length,before=await cards.allTextContents();
   try{
    await more.click({timeout:3000});
    // Wait for new/reordered public cards, not an arbitrary fixed sleep.
    await p.waitForFunction(previous=>{
     const list=Array.from(document.querySelectorAll('li')).filter(e=>/Départ (aujourd['’]hui|demain|le )/i.test(e.textContent||'')).map(e=>e.textContent||'');
     return list.length!==previous.length||list.some((text,i)=>text!==previous[i]);
    },before,{timeout:4000}).catch(()=>{});
    await dismissMappyOverlays(p);
    if(!hasMappyDate(p.url(),date,time))throw Error('More journeys changed search date/time');
    const after=await cards.allTextContents();
    if(after.length!==before.length||after.some((x,i)=>x!==before[i]))await collect(moreCardStart(before,after),true);
    if(process.env.MAPPY_CARD_DIAG==='1'||process.env.MAPPY_PAGINATION_DIAG==='1')console.log('MAPPY_MORE_DIAG',JSON.stringify({origin,destination,date,time,before:before.length,after:after.length,offersBefore:initialOffers,offersAfter:offers.length}));
   }catch(e){if(process.env.MAPPY_CARD_DIAG==='1'||process.env.MAPPY_PAGINATION_DIAG==='1')console.log('MAPPY_MORE_DIAG_ERROR',String(e.message||e).slice(0,300));}
   }
  }
 }
 if(cardsVisible&&!offers.length&&process.env.MAPPY_CARD_DIAG==='1')console.log('MAPPY_UNPARSED_DIAG',JSON.stringify({origin,destination,date,time,cardCount:await cards.count(),cards:(await cards.allTextContents()).slice(0,5).map(s=>s.slice(0,1000))}));
 return offers.map(offer=>({...offer,stationIdentity:identifyOffer(offer,stations)}));
 }finally{signal?.removeEventListener('abort',abort);await close();}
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
 const differs=(x,y)=>x.some((v,i)=>v.toLowerCase()!==y[i].toLowerCase());
 if(differs(raw,official))queries.push(official);
 // If the caller already used the canonical "Gare de ..." wording, keep
 // one other explicit public label available, provided it identifies the
 // very same registry station. Never broaden to an unqualified city.
 if(queries.length===1){
  const suffix=[from,to].map(s=>/\bgare\b/i.test(s.name)?s.name:s.name+' Gare');
  if(differs(raw,suffix)&&suffix.every((v,i)=>sameStation(resolveStation(v,rows)?.uic,[from,to][i].uic)))queries.push(suffix);
 }
 return {from,to,official,queries};
}
async function searchMappyExact(browser,args,{searcher=searchMappy,rows=stations,onAttempt=()=>{},deadlineMs=Infinity}={}){
 const pair=stationPairQueries(args.origin,args.destination,rows);
 if(!pair)return [];
 const exact=o=>sameStation(o.stationIdentity?.originUic,pair.from.uic)&&sameStation(o.stationIdentity?.destinationUic,pair.to.uic)&&(!pair.from.commercialCode||o.origin===pair.from.commercialCode)&&(!pair.to.commercialCode||o.destination===pair.to.commercialCode);
 let lastError=null,hadResponse=false;
 // A dated page needs unambiguous station names as early as possible.
 // Keep the older UI method's order, and the original alternatives as a fallback.
 // The public manual date control can return exact station offers that
 // the prefilled URL does not expose (observed Lyon Perrache–Grenoble).
 // Use the alternate station wording in that manual search, within the
 // same two-attempt and wall-clock budget. No station validation changes.
 const alternative=pair.queries.find(q=>q.some((v,i)=>v.toLowerCase()!==pair.official[i].toLowerCase()))||pair.official;
 const queries=args.prefill?[{pair:pair.official,prefill:true},{pair:alternative,prefill:false}]:pair.queries.map(pair=>({pair,prefill:false}));
 for(const [index,attempt] of queries.entries()){
  const [origin,destination]=attempt.pair,prefill=attempt.prefill;
  const remaining=deadlineMs-Date.now();
  // A second wording is useful only when enough time remains for a real page
  // search. Never allow fallbacks to run after the requesting mission's budget.
  if(remaining<=0||(index>0&&remaining<25000))break;
  const controller=new AbortController();
  // Reserve enough time for a second public station wording when available.
  const attemptBudget=Number.isFinite(remaining)&&remaining>=60000&&index+1<queries.length?remaining-35000:remaining;
  const started=Date.now();
  const timer=Number.isFinite(attemptBudget)?setTimeout(()=>controller.abort(),attemptBudget):null;
  try{
   const offers=await searcher(browser,{...args,origin,destination,prefill,signal:controller.signal,attemptDeadlineMs:started+attemptBudget});
   if(controller.signal.aborted)throw Error('Mappy search deadline reached');
   hadResponse=true;
   const accepted=offers.filter(exact);
   const unidentified=offers.filter(o=>!o.stationIdentity).length;
   const substituted=offers.filter(o=>o.stationIdentity&&(!sameStation(o.stationIdentity.originUic,pair.from.uic)||!sameStation(o.stationIdentity.destinationUic,pair.to.uic))).length;
   onAttempt({origin,destination,prefill,elapsedMs:Date.now()-started,observed:offers.map(o=>({origin:o.originName,destination:o.destinationName,connections:o.connections})),accepted:accepted.length,unidentified,substituted,codeMismatch:Math.max(0,offers.length-unidentified-substituted-accepted.length)});
   if(accepted.length)return accepted;
  }catch(e){lastError=e;onAttempt({origin,destination,prefill,elapsedMs:Date.now()-started,timedOut:controller.signal.aborted,error:String(e.message||e).slice(0,200)});}
  finally{clearTimeout(timer);}
 }
 if(!hadResponse&&lastError)throw lastError;
 return [];
}
module.exports={searchMappy,searchMappyExact,stationPairQueries,parseMappyCard,mappyDatedUrl,hasMappyDate,moreCardStart,safeMoreLink};
if(require.main===module){
 const a=require('node:assert/strict');
 (async()=>{
  const rows=[{name:'Lyon Perrache',uic:'87722025'},{name:'Lyon-Saint-Exupéry TGV',uic:'87762906'},{name:'Grenoble',uic:'87747006'}];
  const args={origin:'Lyon Perrache Gare',destination:'Grenoble Gare',date:'2027-01-02',time:'08:00'};
  const wrong={originName:'Lyon-Saint-Exupéry TGV',destinationName:'Grenoble',origin:'FRJDQ',destination:'FRGNB',stationIdentity:{originUic:'87762906',destinationUic:'87747006'}};
  const correct={...wrong,originName:'Lyon Perrache',origin:'FRLPE',stationIdentity:{originUic:'87722025',destinationUic:'87747006'}};
  const calls=[];
  const result=await searchMappyExact(null,args,{rows,searcher:async(_,q)=>{calls.push([q.origin,q.destination]);return calls.length===1?[wrong]:[wrong,correct];}});
  a.deepEqual(calls,[['Lyon Perrache Gare','Grenoble Gare'],['Gare de Lyon Perrache','Gare de Grenoble']]);
  a.deepEqual(result,[correct]);
  calls.length=0;
  a.deepEqual(await searchMappyExact(null,{...args,prefill:true},{rows,searcher:async(_,q)=>{calls.push([q.origin,q.destination]);return [correct];}}),[correct]);
  a.deepEqual(calls,[['Gare de Lyon Perrache','Gare de Grenoble']]);
  calls.length=0;
  a.deepEqual(await searchMappyExact(null,{...args,prefill:true},{rows,searcher:async(_,q)=>{calls.push([q.origin,q.destination]);return calls.length===1?[wrong]:[correct];}}),[correct]);
  a.deepEqual(calls,[['Gare de Lyon Perrache','Gare de Grenoble'],['Lyon Perrache Gare','Grenoble Gare']]);
  const methods=[];
  const fromManual=await searchMappyExact(null,{...args,prefill:true},{rows,searcher:async(_,q)=>{methods.push(q.prefill);return q.prefill?[]:[wrong,correct];}});
  a.deepEqual(methods,[true,false]);a.deepEqual(fromManual,[correct]);
  a.deepEqual(await searchMappyExact(null,args,{rows,searcher:async()=>[wrong]}),[]);
  let n=0;
  a.deepEqual(await searchMappyExact(null,args,{rows,searcher:async()=>{n++;return [correct];}}),[correct]);a.equal(n,1);
  const deadlineAttempts=[];
  const started=Date.now();
  await a.rejects(()=>searchMappyExact(null,args,{rows,deadlineMs:started+30,searcher:(_,q)=>new Promise((resolve,reject)=>q.signal.addEventListener('abort',()=>reject(Error('timeout')),{once:true})),onAttempt:x=>deadlineAttempts.push(x)}),/timeout/);
  a.equal(deadlineAttempts.length,1);a.equal(deadlineAttempts[0].timedOut,true);
  a.equal(safeMoreLink('https://www.sncf-connect.com/redirect','_self'),false);
  a.equal(safeMoreLink('https://fr.mappy.com/itineraire','_blank'),false);
  a.equal(safeMoreLink('https://fr.mappy.com/itineraire',''),true);
  a.equal(safeMoreLink(null,null),true);
  a.equal(moreCardStart(['a','b'],['a','b','c']),2);
  a.equal(moreCardStart(['a','b'],['b','c']),0);
  a.equal(moreCardStart(['a','b'],['a','b']),0);
  a.equal(stationPairQueries('Lyon','Grenoble',rows),null);
  a.deepEqual(stationPairQueries('87722025','87747006',rows).queries,[['Gare de Lyon Perrache','Gare de Grenoble'],['Lyon Perrache Gare','Grenoble Gare']]);
  a.equal(stationPairQueries('Lyon Perrache','Lyon Perrache',rows),null);
  const prefilled=mappyDatedUrl({origin:'Lyon Perrache Gare',destination:'Grenoble Gare',date:'2027-01-02',time:'11:15'});
  a.equal(prefilled,'https://fr.mappy.com/itineraire#/recherche/Lyon%20Perrache%20Gare/Grenoble%20Gare?departureDateTime=2027-01-02T11%3A15');
  a.equal(hasMappyDate(prefilled,'2027-01-02','11:15'),true);
  a.equal(hasMappyDate(prefilled,'2027-01-02','11:16'),false);
  a.equal(hasMappyDate(prefilled.replace('fr.mappy.com','example.com'),'2027-01-02','11:15'),false);
  a.equal(hasMappyDate(prefilled.split('?')[0],'2027-01-02','11:15'),false);
  a.throws(()=>mappyDatedUrl({origin:'Amiens',destination:'Paris Nord',date:'2027-01-02',time:'25:00'}));
  // Live Mappy card observed 2027-01-01. No ticket purchase or SNCF API call.
  const text='en TER 1 min Départ demain - 11h57 de Lyon Perrache Arrivée demain - 13h39 à Grenoble 2ème classe - 1 correspondance';
  const href='https://clk.tradedoubler.com/click?a=2942000&url=https://www.sncf-connect.com/redirect?redirection_type=SEARCH&origin_transporter_code=FRLPE&destination_transporter_code=FRGNB&nb_pax=1&outward_date=2027-01-02-11-57&price=2790';
  const offer=parseMappyCard(text,href,'2027-01-02');
   for(const status of ['Complet','Train complet','Aucune place disponible','Indisponible','Plus de places disponibles'])a.equal(parseMappyCard(text+'\n'+status,href,'2027-01-02'),null);
  a.equal(offer.cents,2790);a.equal(offer.originName,'Lyon Perrache');a.equal(offer.destinationName,'Grenoble');a.equal(offer.arrivalTime,'13:39');a.equal(offer.connections,1);
  a.equal(parseMappyCard(text,href,'2027-01-03'),null);
  a.equal(parseMappyCard(text.replace('Arrivée demain','Arrivée le 3 janvier'),href,'2027-01-02'),null);
  a.equal(parseMappyCard(text.replace('11h57','12h57'),href,'2027-01-02'),null);
  const {matchFareByUic}=require('./mappy-match.cjs');
  const identified={...offer,stationIdentity:identifyOffer(offer,rows)};
  a.ok(identified.stationIdentity);
  a.equal(matchFareByUic([identified],{...offer,originUic:'87722025',destinationUic:'87747006',via:['Lyon Part Dieu']}),null);
  a.equal(identifyOffer({...offer,origin:'FRLPD'},rows),null);
  console.log('Exact station search, live Mappy card regression and bounded fallback tests passed');
 })().catch(e=>{console.error(e);process.exitCode=1;});
}


