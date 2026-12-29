const {test}=require('node:test');
const assert=require('node:assert/strict');
const S=require('../sncf-fallback.js');
const options={from:{name:'Annecy'},to:{name:'Annemasse'},when:'2027-01-06T10:00:00Z'};
test('une coupure réseau est retentée trois fois puis expliquée en français',async()=>{
  let appels=0;
  await assert.rejects(S.plan({...options,fetcher:async()=>{appels++;throw new TypeError('Failed to fetch');}}),/Connexion coupée/);
  assert.equal(appels,3);
});
