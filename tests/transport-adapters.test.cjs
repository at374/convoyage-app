const assert=require('node:assert/strict');
const {adaptSNCF,adaptGTFS,adaptRegional,applyFareEvidence,withVerifiedFares}=require('../transport-adapters.js');
const {evaluate,rank}=require('../transport-ranking.js');
const arrival='2026-11-02T08:15:00+01:00';
const departure='2026-11-02T07:00:00+01:00';
const raw=[{departure,arrival,price:1,transportConfirmed:true,legs:[{line:'TER',from:'Annecy',to:'Chambéry',departure,arrival}]}];
const adapted=adaptSNCF(raw);
assert.equal(adapted.length,1);
assert.equal(adapted[0].provider,'SNCF');
assert.equal(adapted[0].priceEUR,null);
assert.equal(adapted[0].exactDestination,false);
assert.equal(adapted[0].legs[0].serviceConfirmed,false);
assert.equal(evaluate(adapted[0],{deadline:'2026-11-02T09:00:00+01:00'}).feasible,false);
assert.equal(rank(adapted,{deadline:'2026-11-02T09:00:00+01:00'}).length,1);
assert.deepEqual(adaptSNCF(null),[]);
const bus=adaptGTFS([{departure,arrival,price:0,legs:[{route:'Y51',fromStop:'École Saint François',toStop:'Annecy',departure,arrival}]}],'Cars Région');
assert.equal(bus.length,1);
assert.equal(bus[0].provider,'Cars Région');
assert.equal(bus[0].legs[0].line,'Y51');
assert.equal(bus[0].priceEUR,null);
assert.equal(bus[0].legs[0].serviceConfirmed,false);
assert.equal(evaluate(bus[0],{deadline:'2026-11-02T09:00:00+01:00'}).feasible,false);
assert.deepEqual(adaptGTFS(null,'SIBRA'),[]);
const regional=adaptRegional([{startTime:Date.parse(departure),endTime:Date.parse(arrival),legs:[{route:'Y51'}]}]);
assert.equal(regional[0].departure,'2026-11-02T06:00:00.000Z');
assert.equal(regional[0].arrival,'2026-11-02T07:15:00.000Z');
assert.equal(regional[0].legs[0].serviceConfirmed,false);
const invalid=adaptRegional([{startTime:null,endTime:NaN,legs:[]}]);
assert.equal(invalid[0].departure,null);
assert.equal(invalid[0].arrival,null);
assert.equal(rank(invalid).length,0);
assert.equal(withVerifiedFares(adaptSNCF(raw))[0].priceEUR,null);
assert.equal(withVerifiedFares(adaptGTFS([{departure,arrival,legs:[{route:'Y51'}]}],'Cars Région'))[0].fareStatus,'Tarif non vérifié');
require('../transport-fares.js');
const passJourney=withVerifiedFares([{legs:[{provider:'SIBRA',fareVerified:true,fareSource:'source vérifiée',verifiedPriceEUR:2,passAccepted:true,passProduct:'SIBRA',passEligibilityVerified:true,passEligibilitySource:'conditions officielles'}]}],{sibraPassActive:true});
assert.equal(passJourney[0].priceEUR,0);
assert.equal(passJourney[0].fareStatus,'Tarif vérifié');
assert.equal(withVerifiedFares([{legs:[{provider:'TER'}]}])[0].priceEUR,null);
const datedLeg={provider:'TER',fareVerified:true,fareSource:'barème vérifié',verifiedPriceEUR:4,fareValidFrom:'2026-11-01T00:00:00+01:00',fareValidUntil:'2026-11-30T23:59:59+01:00'};
assert.equal(withVerifiedFares([{departure:'2026-11-02T08:00:00+01:00',legs:[datedLeg]}])[0].priceEUR,4);
assert.equal(withVerifiedFares([{departure:'2026-12-02T08:00:00+01:00',legs:[datedLeg]}])[0].priceEUR,null);
const sourced=adaptGTFS([{departure,arrival,legs:[{route:'Y51',verifiedPriceEUR:3,fareVerified:true,fareSource:'barème Cars Région',fareValidFrom:'2026-11-01T00:00:00+01:00',fareValidUntil:'2026-11-30T23:59:59+01:00'}]}],'Cars Région');
assert.equal(sourced[0].legs[0].fareSource,null);
assert.equal(withVerifiedFares(sourced)[0].priceEUR,null);
assert.equal(withVerifiedFares(adaptGTFS([{departure,arrival,legs:[{route:'Y51',verifiedPriceEUR:3}]}]))[0].priceEUR,null);
assert.equal(adaptRegional([{startTime:1e20,endTime:1e20,legs:[]}])[0].departure,null);
assert.equal(adaptRegional([{startTime:-1e20,endTime:1e20,legs:[]}])[0].arrival,null);
const regionalLeg=adaptRegional([{startTime:Date.parse(departure),endTime:Date.parse(arrival),legs:[{startTime:Date.parse(departure),endTime:Date.parse(arrival)}]}]);
assert.equal(regionalLeg[0].legs[0].departure,'2026-11-02T06:00:00.000Z');
assert.equal(regionalLeg[0].legs[0].arrival,'2026-11-02T07:15:00.000Z');
const evidence={journeyId:bus[0].id,legIndex:0,departure,provider:'Cars Région',line:'Y51',from:'École Saint François',to:'Annecy',arrival,verifiedPriceEUR:3,fareVerified:true,fareSource:'barème opérateur',fareValidFrom:'2026-11-01T00:00:00+01:00',fareValidUntil:'2026-11-30T23:59:59+01:00'};
assert.equal(withVerifiedFares(applyFareEvidence(bus,[evidence]))[0].priceEUR,3);
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...evidence,line:'Y52'}]))[0].priceEUR,null);
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...evidence,fareSource:''}]))[0].priceEUR,null);
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...evidence,to:'Chambéry'}]))[0].priceEUR,null);
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...evidence,arrival:'2026-11-02T08:30:00+01:00'}]))[0].priceEUR,null);
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...evidence,fareValidFrom:'2026-11-03T00:00:00+01:00'}]))[0].priceEUR,null);
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...evidence,fareValidUntil:'date incorrecte'}]))[0].priceEUR,null);
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...evidence,fareRetrievedAt:'2099-01-01T00:00:00Z'}]))[0].priceEUR,null);
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...evidence,fareRetrievedAt:'incorrect'}]))[0].priceEUR,null);
const retrieved=applyFareEvidence(bus,[{...evidence,fareRetrievedAt:'2026-10-01T10:00:00Z'}]);
assert.equal(retrieved[0].legs[0].fareRetrievedAt,'2026-10-01T10:00:00Z');
assert.equal(withVerifiedFares(retrieved)[0].priceEUR,3);
console.log('transport adapters: 46 assertions passed');

require('node:test')('adapted overnight itinerary never reuses first-leg tariff validity',()=>{
  const first={...datedLeg,departure:'2026-11-30T23:50:00+01:00'};
  const second={...datedLeg,departure:'2026-12-01T00:10:00+01:00'};
  const result=withVerifiedFares([{departure:first.departure,legs:[first,second]}])[0];
  assert.equal(result.priceEUR,null);
  assert.equal(result.fareStatus,'Tarif non vérifié');
  assert.equal(result.fareBreakdown[0].amountEUR,4);
  assert.equal(result.fareBreakdown[1].amountEUR,null);
});

assert.equal(adaptSNCF([null,{departure,arrival,legs:[null,{line:'TER',departure,arrival}]}]).length,1,'Malformed SNCF journeys must be skipped');
assert.equal(adaptSNCF([{departure,arrival,legs:[null,{line:'TER',departure,arrival}]}])[0].legs.length,1,'Malformed SNCF legs must be skipped');
assert.equal(adaptGTFS([null,{departure,arrival,legs:[null,{route:'Y51',departure,arrival}]}]).length,1,'Malformed GTFS journeys must be skipped');
assert.equal(adaptGTFS([{departure,arrival,legs:[null,{route:'Y51',departure,arrival}]}])[0].legs.length,1,'Malformed GTFS legs must be skipped');
assert.equal(adaptRegional([null,{startTime:Date.parse(departure),endTime:Date.parse(arrival),legs:[null,{startTime:Date.parse(departure),endTime:Date.parse(arrival)}]}]).length,1,'Malformed regional journeys must be skipped');

assert.equal(applyFareEvidence([null,{id:'empty',legs:[]}],[]).length,1,'Null journey cannot crash fare evidence application');
assert.equal(applyFareEvidence([{id:'bad-leg',legs:[null]}],[])[0].legs[0],null,'Null leg cannot crash fare evidence application');
assert.equal(withVerifiedFares([null,{id:'empty',legs:[]}]).length,1,'Null journey cannot crash fare totals');

const missingLine={...bus[0],legs:[{...bus[0].legs[0],line:undefined}]};
assert.equal(withVerifiedFares(applyFareEvidence([missingLine],[{...evidence,line:undefined}]))[0].priceEUR,null,'Incomplete line identity must not certify a fare');
const missingStop={...bus[0],legs:[{...bus[0].legs[0],from:undefined}]};
assert.equal(withVerifiedFares(applyFareEvidence([missingStop],[{...evidence,from:undefined}]))[0].priceEUR,null,'Missing boarding stop must not certify a fare');
const missingJourneyId={...bus[0],id:undefined};
assert.equal(withVerifiedFares(applyFareEvidence([missingJourneyId],[{...evidence,journeyId:undefined}]))[0].priceEUR,null,'Missing journey ID must not certify a fare');
assert.equal(withVerifiedFares(applyFareEvidence(bus,[evidence]))[0].priceEUR,3,'Complete evidence remains valid');

assert.equal(applyFareEvidence(bus,[{...evidence,verifiedPriceEUR:3.005}])[0].legs[0].fareVerified,false,'Fractional-cent evidence must be rejected at ingestion');
assert.equal(applyFareEvidence(bus,[{...evidence,verifiedPriceEUR:Number.MAX_SAFE_INTEGER}])[0].legs[0].fareVerified,false,'Unsafe monetary evidence must be rejected at ingestion');
assert.equal(applyFareEvidence(bus,[{...evidence,verifiedPriceEUR:3}])[0].legs[0].fareVerified,true,'Valid cent-precise evidence remains accepted');

const dateOnlyEvidence={...evidence,fareValidFrom:'2026-11-02',fareValidUntil:'2026-11-02'};
assert.equal(withVerifiedFares(applyFareEvidence(bus,[dateOnlyEvidence]))[0].priceEUR,3,'Date-only fare remains valid throughout its last local boarding day');
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...dateOnlyEvidence,fareValidUntil:'2026-11-01'}]))[0].priceEUR,null,'Fare expired the previous calendar day must be rejected');
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...dateOnlyEvidence,fareValidFrom:'2026-11-03'}]))[0].priceEUR,null,'Fare beginning the next calendar day must be rejected');

assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...dateOnlyEvidence,fareValidUntil:'2026-02-30'}]))[0].priceEUR,null,'Impossible end-of-validity calendar dates must not certify fares');
assert.equal(withVerifiedFares(applyFareEvidence(bus,[{...dateOnlyEvidence,fareValidFrom:'2026-11-31'}]))[0].priceEUR,null,'Impossible start-of-validity calendar dates must not certify fares');

 // Synthetic catalogue fixture: not a certification of the actual A71 fare.
 {
 const journey={id:'catalogue-test',departure,legs:[{provider:'Cars Région Ain',line:'A71',from:'Centre',to:'Mairie',direction:'Pont Guillotière',departure,arrival}]};
 const record={status:'verified',provider:'Cars Région Ain',line:'A71',from:'Centre',to:'Mairie',direction:'Pont Guillotière',amountEUR:2.3,source:'https://example.org/fare.pdf',validFrom:'2026-01-01',validUntil:'2026-12-31',verificationDate:'2026-01-01',conditions:'Correspondance 2 h'};
 const calculate=records=>withVerifiedFares([journey],{catalogue:{records}})[0];
 assert.equal(calculate([record]).priceEUR,2.3);
 assert.equal(calculate([record]).fareBreakdown[0].conditions,'Correspondance 2 h');
 assert.equal(calculate([record]).fareBreakdown[0].retrievedAt,'2026-01-01');
 assert.equal(calculate([{...record,status:'pending_source_validation'}]).priceEUR,null);
 assert.equal(calculate([{...record,direction:'Autre terminus'}]).priceEUR,null);
 assert.equal(calculate([{...record,validUntil:'2026-10-31'}]).priceEUR,null);
 assert.equal(calculate([record,record]).priceEUR,null);
 }
