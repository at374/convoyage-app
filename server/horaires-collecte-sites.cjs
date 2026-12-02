'use strict';
const https=require('node:https');
const dns=require('node:dns').promises;
const net=require('node:net');
const {extractEvidence}=require('./horaires-sites-officiels.cjs');
// IPv4 only, with DNS pinning. Reject internal and special-use ranges.
function publicIPv4(ip){
  if(net.isIP(ip)!==4)return false;
  const [a,b,c]=ip.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||
    a===100&&b>=64&&b<=127||a===169&&b===254||
    a===172&&b>=16&&b<=31||a===192&&(b===168||b===0||b===88)||
    a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
function download(u,ip){
  return new Promise((resolve,reject)=>{
    const req=https.get(u,{family:4,lookup:(_host,opts,cb)=>opts?.all?cb(null,[{address:ip,family:4}]):cb(null,ip,4),headers:{'User-Agent':'ConvoyageUltra-Horaires/1.0','Accept':'text/html','Accept-Encoding':'identity'}},res=>{
      if(res.statusCode!==200||!/^text\/html\b/i.test(String(res.headers['content-type']||''))){res.destroy();reject(new Error('Page HTML non disponible'));return;}
      if(Number(res.headers['content-length'])>2000000){res.destroy();reject(new Error('Page trop volumineuse'));return;}
      let bytes=0;const chunks=[];
      res.on('data',c=>{bytes+=c.length;if(bytes>2000000){req.destroy(new Error('Page trop volumineuse'));res.destroy();reject(new Error('Page trop volumineuse'));}else chunks.push(c);});
      res.on('end',()=>resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error',reject);res.on('aborted',()=>reject(new Error('Réponse interrompue')));
    });
    const timer=setTimeout(()=>req.destroy(new Error('Délai dépassé')),15000);
    req.on('error',reject);req.on('close',()=>clearTimeout(timer));
  });
}
function createCollector({approvedPages=[],lookup=dns.lookup,fetchPage=download}={}){
  const approved=new Set(approvedPages.map(x=>new URL(x).href));
  return async function collect(url){
    const u=new URL(url);
    if(u.protocol!=='https:'||u.port&&u.port!=='443'||u.username||u.password||!approved.has(u.href)||net.isIP(u.hostname))throw new Error('Page non autorisée');
    const records=await lookup(u.hostname,{family:4,all:true});
    if(!records.length||records.some(r=>!publicIPv4(r.address)))throw new Error('Adresse réseau non publique');
    // No automatic redirects. Site URLs must be approved independently of OSM.
    const html=await fetchPage(u,records[0].address);
    return extractEvidence(html,u.href);
  };
}
module.exports={createCollector,publicIPv4};
