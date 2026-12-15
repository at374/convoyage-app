/* Read-only adapter for theoretical SNCF station-to-station itineraries.
 * Never invent a fare, confirmed service, door-to-door access or walking time.
 */
(function(root){
  'use strict';
  function adaptSNCF(itineraries){
    return (Array.isArray(itineraries)?itineraries:[]).filter(it=>it&&typeof it==='object'&&!Array.isArray(it)).map((it,index)=>({
      id:'sncf-theoretical-'+index,
      provider:'SNCF',
      departure:it.departure,
      arrival:it.arrival,
      priceEUR:null,
      exactOrigin:false,
      exactDestination:false,
      accessVerified:false,
      legs:(Array.isArray(it.legs)?it.legs:[]).filter(leg=>leg&&typeof leg==='object'&&!Array.isArray(leg)).map(leg=>({
        provider:'SNCF',
        line:leg.line||null,
        from:leg.from||null,
        to:leg.to||null,
        departure:leg.departure,
        arrival:leg.arrival,
        serviceConfirmed:false,
        // Raw GTFS/SNCF feeds cannot certify tariffs by self-declaration.
        verifiedPriceEUR:null,
        fareVerified:false,
        fareSource:null,
        fareValidFrom:null,
        fareValidUntil:null,
        passAccepted:false,
        passProduct:null,
        passEligibilityVerified:false,
        passEligibilitySource:null,
        passValidFrom:null,
        passValidUntil:null
      })),
      source:'SNCF GTFS théorique',
      fareStatus:'Prix non vérifié',
      detailStatus:'Accès aux gares, correspondances et circulation réelle à vérifier'
    }));
  }
  /* Generic GTFS stop-to-stop results: conservative until a provider verifies
   * exact addresses, access, operating service and fares independently.
   */
  function adaptGTFS(itineraries,provider){
    const name=typeof provider==='string'&&provider.trim()?provider.trim():'Réseau GTFS';
    return (Array.isArray(itineraries)?itineraries:[]).filter(it=>it&&typeof it==='object'&&!Array.isArray(it)).map((it,index)=>({
      id:'gtfs-'+index,
      provider:name,
      departure:it.departure,
      arrival:it.arrival,
      priceEUR:null,
      exactOrigin:false,
      exactDestination:false,
      accessVerified:false,
      legs:(Array.isArray(it.legs)?it.legs:[]).filter(leg=>leg&&typeof leg==='object'&&!Array.isArray(leg)).map(leg=>({
        provider:name,
        line:leg.line||leg.route||null,
        from:leg.from||leg.fromStop||null,
        to:leg.to||leg.toStop||null,
        departure:leg.departure,
        arrival:leg.arrival,
        serviceConfirmed:false,
        verifiedPriceEUR:leg.verifiedPriceEUR,
        fareVerified:false,
        fareSource:null,
        fareValidFrom:null,
        fareValidUntil:null,
        passAccepted:false,
        passProduct:null,
        passEligibilityVerified:false,
        passEligibilitySource:null,
        passValidFrom:null,
        passValidUntil:null
      })),
      source:name+' GTFS théorique',
      fareStatus:'Prix non vérifié',
      detailStatus:'Accès aux arrêts, correspondances et circulation réelle à vérifier'
    }));
  }
  // A timestamp may be an epoch millisecond number or an ISO string.
  // Invalid values must not become 1970 dates.
  function toISO(value){
    const ms=typeof value==='number'?value:
      typeof value==='string'?Date.parse(value):NaN;
    return Number.isFinite(ms)&&Math.abs(ms)<=8640000000000000?new Date(ms).toISOString():null;
  }
  function adaptRegional(itineraries,provider){
    return adaptGTFS((Array.isArray(itineraries)?itineraries:[]).filter(it=>it&&typeof it==='object'&&!Array.isArray(it)).map(it=>({
      departure:toISO(it.startTime),
      arrival:toISO(it.endTime),
      legs:(Array.isArray(it.legs)?it.legs:[]).filter(leg=>leg&&typeof leg==='object'&&!Array.isArray(leg)).map(leg=>({
        ...leg,
        departure:toISO(leg.departure??leg.startTime),
        arrival:toISO(leg.arrival??leg.endTime)
      }))
    })),provider||'Régional');
  }
  // Reject impossible calendar dates that Date.parse may normalize silently.
  function validFareBoundary(value){
    if(typeof value!=='string')return false;
    if(/^\d{4}-\d{2}-\d{2}$/.test(value)){
      const ms=Date.parse(value);
      return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value;
    }
    return Number.isFinite(Date.parse(value));
  }
  // Fare evidence is injected only after adapting untrusted schedule feeds.
  // Each item must identify the itinerary, leg index and exact departure.
  function applyFareEvidence(journeys,evidence=[]){
    const records=Array.isArray(evidence)?evidence:[];
    return (Array.isArray(journeys)?journeys:[]).filter(journey=>journey&&typeof journey==='object'&&!Array.isArray(journey)).map(journey=>({
      ...journey,
      legs:(Array.isArray(journey.legs)?journey.legs:[]).map((leg,index)=>{
        if(!leg||typeof leg!=='object'||Array.isArray(leg))return leg;
        // Never attach a fare to an incompletely identified journey or leg.
        // Otherwise undefined === undefined can accidentally match missing fields.
        const identified=typeof journey.id==='string'&&journey.id.trim()&&
          ['provider','line','from','to','departure','arrival'].every(key=>
            typeof leg[key]==='string'&&leg[key].trim());
        const match=identified&&records.find(item=>item&&item.journeyId===journey.id&&
          item.legIndex===index&&item.departure===leg.departure&&
          item.provider===leg.provider&&item.line===leg.line&&
          item.from===leg.from&&item.to===leg.to&&
          item.arrival===leg.arrival&&
          item.fareVerified===true&&typeof item.fareSource==='string'&&
          item.fareSource.trim()&&typeof item.verifiedPriceEUR==='number'&&
          Number.isFinite(item.verifiedPriceEUR)&&item.verifiedPriceEUR>=0&&
          Number.isSafeInteger(Math.round(item.verifiedPriceEUR*100))&&
          Math.abs(item.verifiedPriceEUR*100-Math.round(item.verifiedPriceEUR*100))<1e-7&&
          item.fareValidFrom&&item.fareValidUntil&&
          validFareBoundary(item.fareValidFrom)&&
          validFareBoundary(item.fareValidUntil)&&
          ( /^\d{4}-\d{2}-\d{2}$/.test(item.fareValidFrom)?
            leg.departure.slice(0,10)>=item.fareValidFrom:
            Date.parse(item.fareValidFrom)<=Date.parse(leg.departure))&&
          ( /^\d{4}-\d{2}-\d{2}$/.test(item.fareValidUntil)?
            leg.departure.slice(0,10)<=item.fareValidUntil:
            Date.parse(leg.departure)<=Date.parse(item.fareValidUntil))&&
          (!item.fareRetrievedAt || (Number.isFinite(Date.parse(item.fareRetrievedAt))&&
          Date.parse(item.fareRetrievedAt)<=Date.now())));
        return match?{...leg,verifiedPriceEUR:match.verifiedPriceEUR,
          fareVerified:true,fareSource:match.fareSource,
          fareRetrievedAt:match.fareRetrievedAt||null,
          fareConditions:typeof match.fareConditions==='string'?match.fareConditions:null,
          fareValidFrom:match.fareValidFrom,fareValidUntil:match.fareValidUntil}:leg;
      })
    }));
  }
  // Convert trusted, explicitly validated catalogue records into exact leg evidence.
  function catalogueEvidence(journeys,catalogue){
    const records=Array.isArray(catalogue?.records)?catalogue.records:[];
    return (Array.isArray(journeys)?journeys:[]).flatMap(journey=>
      (Array.isArray(journey?.legs)?journey.legs:[]).flatMap((leg,index)=>{
        if(!leg||!journey.id)return [];
        const matches=records.filter(r=>r.status==='verified'&&
          ['provider','line','from','to'].every(k=>typeof r[k]==='string'&&r[k].trim()&&r[k]===leg[k])&&
          (!r.direction||r.direction===leg.direction)&&r.validFrom&&r.validUntil&&
          typeof r.source==='string'&&r.source.startsWith('https://'));
        if(matches.length!==1)return [];
        const r=matches[0];
        return [{journeyId:journey.id,legIndex:index,provider:leg.provider,line:leg.line,
          from:leg.from,to:leg.to,departure:leg.departure,arrival:leg.arrival,
          fareVerified:true,verifiedPriceEUR:r.amountEUR,fareSource:r.source,
          fareValidFrom:r.validFrom,fareValidUntil:r.validUntil,
          fareRetrievedAt:r.verificationDate,fareConditions:r.conditions}];
      }));
  }
  function withVerifiedFares(journeys,options={}){
    if(options.catalogue)journeys=applyFareEvidence(journeys,catalogueEvidence(journeys,options.catalogue));
    const calculator=root.CPTransportFares;
    return (Array.isArray(journeys)?journeys:[]).filter(journey=>journey&&typeof journey==='object'&&!Array.isArray(journey)).map(journey=>{
      if(!calculator||typeof calculator.fare!=='function')
        return {...journey,priceEUR:null,fareStatus:'Tarif non vérifié'};
      const result=calculator.fare(journey.legs,{...options,travelDate:options.travelDate||journey.departure});
      return {...journey,priceEUR:result.known?result.totalEUR:null,
        fareStatus:result.status,fareBreakdown:result.breakdown};
    });
  }
  const api={adaptSNCF,adaptGTFS,adaptRegional,applyFareEvidence,catalogueEvidence,withVerifiedFares};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.CPTransportAdapters=Object.assign(root.CPTransportAdapters||{},api);
})(typeof window!=='undefined'?window:globalThis);
