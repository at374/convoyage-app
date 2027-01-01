'use strict';
function parseFare(href){
 try{
 const u=new URL(href);
 if(u.hostname!=='clk.tradedoubler.com'&&u.hostname!=='www.sncf-connect.com')return null;
 const raw=u.hostname==='www.sncf-connect.com'?href:href.slice(href.indexOf('&url=')+5);
 const t=new URL(raw.startsWith('https%3A')?decodeURIComponent(raw):raw);
 if(t.protocol!=='https:'||t.hostname!=='www.sncf-connect.com'||t.pathname!=='/redirect')return null;
 const p=t.searchParams,origin=p.get('origin_transporter_code'),destination=p.get('destination_transporter_code'),departure=p.get('outward_date'),price=p.get('price');
 if(!origin||!destination||!/^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}$/.test(departure||'')||!/^\d+$/.test(price||'')||!Number.isSafeInteger(Number(price))||p.get('nb_pax')!=='1')return null;
 return {origin,destination,departure,cents:Number(price),source:'mappy',cardCode:null};
 }catch{return null;}
}
module.exports={parseFare};
if(require.main===module){
 const a=require('node:assert/strict');
 const link="https://clk.tradedoubler.com/click?a=2942000&url=https://www.sncf-connect.com/redirect?redirection_type=SEARCH&origin_transporter_code=FRNCY&destination_transporter_code=FRLPD&nb_pax=1&outward_date=2027-01-01-12-43&price=3390";
 a.equal(parseFare(link).cents,3390);
 a.equal(parseFare(link.replace('&price=3390','')),null);
 a.equal(parseFare(link.replace('nb_pax=1','nb_pax=2')),null);
 console.log('Mappy link regression tests passed');
}
