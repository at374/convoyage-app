const test=require('node:test'),assert=require('node:assert/strict');
const hub=require('../transport-mission-hub.js');
test('BlaBlaCar Bus n’est plus recherché après le 6 janvier 2027',()=>{
 const journeys={loadAndSearch:async()=>({journeys:[]})};
 const nationalGTFSResources={blablacarBus:{url:'https://example.org/b.zip',bounds:[44,3.6,46.7,7.4]},flixbus:{url:'https://example.org/f.zip',bounds:[44,3.6,46.7,7.4]}};
 const P=hub.makeProviders({CPNationalGTFSJourneys:journeys},{nationalGTFSResources,fetcher:async()=>new Response('')});
 const task=day=>({from:{lat:45.75,lon:4.83},to:{lat:45.19,lon:5.71},earliestDeparture:day+'T08:00:00+01:00'});
 assert.equal(P.national_blablacarBus.enabled(task('2027-01-06')),true);
 assert.equal(P.national_blablacarBus.enabled(task('2027-01-07')),false);
 assert.equal(P.national_flixbus.enabled(task('2027-01-07')),true);
});
