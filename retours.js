// Convoyage Ultra V78 — moteur de retours (fonctions pures). Pour une mission (acceptée ou envisagée),
// cherche parmi les missions disponibles de TOUTES les plateformes celles qui partent près du lieu de
// livraison, assez tard pour y arriver (liaison + marge de sécurité), sans chevaucher l'agenda.
// Tout est estimé (distances, durées, coûts) et présenté comme tel. Aucune mission n'est acceptée.
(function (root) {
  'use strict';
  const G = root.CPGeo || (typeof require === 'function' ? require('./geo.js') : null);
  const C = root.CPCalc || (typeof require === 'function' ? require('./calc.js') : null);
  const n = v => (v == null || v === '' || !Number.isFinite(Number(v))) ? null : Number(v);
  const H = 3600000;
  const DEFAUTS = { marge_minutes: 60, rayon_retour_km: 60, attente_max_h: 24 };
  const cle = m => m.platform + '|' + m.external_id;
  // Un seul format de date et des résultats gardés : appelé des milliers de fois à l'affichage de la liste.
  const FORMAT_JOUR = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }), joursCalcules = new Map();
  const jourParis = t => { const cle = typeof t === 'number' ? t : String(t); let v = joursCalcules.get(cle); if (v !== undefined) return v; try { v = FORMAT_JOUR.format(new Date(t)); } catch (_) { v = new Date(t).toISOString().slice(0, 10); } if (joursCalcules.size > 5000) joursCalcules.clear(); joursCalcules.set(cle, v); return v; };

  // 26/12/2026 (Laurent : « on ne travaille pas un jour férié en France ») : les 11 jours fériés nationaux (Pâques calculé).
  const FIXES = { '01-01': 'Jour de l’an', '05-01': 'Fête du Travail', '05-08': 'Victoire 1945', '07-14': 'Fête nationale', '08-15': 'Assomption', '11-01': 'Toussaint', '11-11': 'Armistice', '12-25': 'Noël' };
  function paques(an) {
    const a = an % 19, b = Math.floor(an / 100), c = an % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    return Date.UTC(an, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
  }
  function jourFerie(date) {   // 'AAAA-MM-JJ' → nom du jour férié, sinon null
    const fixe = FIXES[String(date).slice(5, 10)]; if (fixe) return fixe;
    const ecart = Math.round((Date.parse(date + 'T00:00:00Z') - paques(Number(String(date).slice(0, 4)))) / 86400000);
    return ecart === 1 ? 'Lundi de Pâques' : ecart === 39 ? 'Ascension' : ecart === 50 ? 'Lundi de Pentecôte' : null;
  }

  function debut(m) { const t = Date.parse(m.pickup_start || ''); return Number.isFinite(t) ? t : null; }
  // Fin de mission : heure de livraison fournie, sinon prise en charge + durée estimée (signalée).
  function fin(m) {
    const t = Date.parse(m.delivery_end || ''); if (Number.isFinite(t)) return { t, estimee: false };
    if (Number.isFinite(Date.parse(m.delivery_start || ''))) return finCreneau(m);
    const dureeMission = n(m.duree_h);
    const d = debut(m), h = dureeMission > 0 ? dureeMission : C.dureeEstimee(m).heures; if (d != null && h) return { t: d + h * H, estimee: true };
    return null;
  }
  // 31/12/2026 (contrôle demandé par Laurent) : « delivery_start » est l'ouverture du créneau de livraison, souvent
  // égale à l'heure de prise en charge (Otoqi). La mission ne peut pas finir avant d'avoir roulé.
  function finCreneau(m) {
    const ouverture = Date.parse(m.delivery_start || ''), echeance = Date.parse(m.delivery_end || ''), d = Date.parse(m.pickup_start || '');
    const km = n(m.distance_km), h = n(m.duree_h) || (km > 0 ? km / C.VITESSE_CONDUITE + 0.5 : null);
    // Une prise en charge à minuit est une date de disponibilité, pas un départ à minuit.
    const roule = Number.isFinite(d) && h > 0 && heureMinute(d) !== '00:00' ? d + h * H : null;
    if (roule == null || roule <= ouverture) return { t: ouverture, estimee: false };
    return { t: Number.isFinite(echeance) && echeance >= ouverture ? Math.min(roule, echeance) : roule, estimee: true };
  }
  function domicile(reglages) {
    const r = reglages || {}; const lat = n(r.domicile_lat), lng = n(r.domicile_lng);
    return lat != null && lng != null ? { lat, lng, precision: 'ville' } : null;
  }
  const PRECISIONS = ['gps', 'ville', 'departement'];
  const pire = (...p) => p.reduce((a, b) => PRECISIONS.indexOf(b) > PRECISIONS.indexOf(a) ? b : a, 'gps');

  // Intervalles occupés par l'agenda (missions acceptées), pour éviter les chevauchements.
  function occupe(acceptees, sauf) {
    return (acceptees || []).filter(m => (!sauf || cle(m) !== cle(sauf)) && m.status !== 'annulee' && m.status !== 'terminee').map(m => ({ m, a: debut(m), f: fin(m) })).filter(x => x.a != null && x.f).map(x => ({ m: x.m, a: x.a, b: x.f.t }));
  }

  function retours(source, disponibles, reglages, options = {}) {
    const r = { ...DEFAUTS, ...(reglages || {}) };
    const rayon = n(r.rayon_retour_km) ?? DEFAUTS.rayon_retour_km, attenteMax = (n(r.attente_max_h) ?? DEFAUTS.attente_max_h) * H;
    const res = { source, compatibles: [], dateInconnue: [], autreJour: 0, conflits: 0, horsZone: 0, tropTot: 0, tropTard: 0, passees: 0, nonLocalisees: 0, finSource: finPourChaine(source, options), arriveeSource: G.coordonnees(source, 'destination') };
    const dest = res.arriveeSource, finS = res.finSource, dom = domicile(r);
    if (!dest) { res.raison = 'lieu_arrivee_inconnu'; return res; }
    const agenda = occupe(options.acceptees, source);
    const retourDirectKm = dom ? G.routeKm(dest, dom) : null;
    const maintenant = options.maintenant ?? Date.now();   // V90 : missions dont la prise en charge est dépassée jamais proposées
    for (const c of disponibles || []) {
      if (cle(c) === cle(source) || c.kind === 'acceptee' || (c.status && c.status !== 'disponible')) continue;
      { const lim = Date.parse(c.pickup_end || c.pickup_start || ''), lf = Date.parse(c.delivery_end || ''); if ((Number.isFinite(lim) && lim < maintenant) || (Number.isFinite(lf) && lf < maintenant)) { res.passees++; continue; } }   // V95 : livraison dépassée aussi
      const o = G.coordonnees(c, 'origin'); if (!o) { res.nonLocalisees++; continue; }
      const km = G.routeKm(dest, o); if (km > rayon) { res.horsZone++; continue; }
      const margeMinutes=margeJonction(dest,o,r), marge=margeMinutes*60000;
      const cDest = G.coordonnees(c, 'destination');
      const retourKm = dom && cDest ? G.routeKm(cDest, dom) : null;
      let lien = C.liaisonMoinsChere(km, r);
      const item = { mission: c, liaison: lien, rentabilite: null, precision: pire(dest.precision, o.precision), 
        rapprocheKm: retourDirectKm != null && retourKm != null ? retourDirectKm - retourKm : null, retourDomicileKm: retourKm, estimations: [] };
      if (dest.precision !== 'gps' || o.precision !== 'gps') item.estimations.push('lieux localisés à la ' + (item.precision === 'departement' ? 'préfecture du département' : 'ville'));
      if (finS && finS.estimee) item.estimations.push('heure de livraison estimée');
      const limite = Date.parse(c.pickup_end || c.pickup_start || ''), dc = debutPriseEnCharge(c);
      if (!finS || !Number.isFinite(limite)) { lien = C.liaisonMoinsChere(km, r); item.liaison = lien; item.rentabilite = C.rentabiliteComplete(c, r, { approcheKm: km, retourKm, approcheLiaison: lien }); res.dateInconnue.push(item); continue; }
      // V115 : même jour que l'arrivée de la mission de départ (créneaux de plusieurs jours : le jour d'arrivée doit en faire partie)
      { const j0 = jourParis(finS.t), d0 = Date.parse(c.pickup_start || c.pickup_end || ''), jd = jourParis(Number.isFinite(d0) ? d0 : limite), jf = jourParis(limite); if (j0 < jd || j0 > jf) { res.autreJour++; continue; } if (jourFerie(j0)) { res.ferie = (res.ferie || 0) + 1; continue; } }
      // le moyen de transport le MOINS CHER qui arrive avant la fin du créneau de prise en charge (marge comprise)
      lien = C.liaisonMoinsChere(km, r, (limite - finS.t - marge) / H);
      if (!lien) { res.tropTot++; continue; }
      item.liaison = lien; item.rentabilite = C.rentabiliteComplete(c, r, { approcheKm: km, retourKm, approcheLiaison: lien });
      const arrivee = finS.t + lien.heures * H + marge;
      const op=ouverture(c,'origin',Math.max(dc??arrivee,arrivee),limite);
      if(op.t==null){res.tropTard++;continue;}
      const a=op.t, attente=Math.max(0,a-arrivee);
      if (attente > attenteMax) { res.tropTard++; continue; }
      const distance=n(c.distance_km)??(cDest?G.routeKm(o,cDest):null);
      const duree=n(options.dureesSansPeage?.[cle(c)])??(distance>0?distance/C.VITESSE_CONDUITE+0.5:null);
      const minimum=Date.parse(c.delivery_start||''),maximum=Date.parse(c.delivery_end||c.delivery_start||'');
      const fc=fin(c);
      const od=ouverture(c,'destination',duree>0?Math.max(a+duree*H,Number.isFinite(minimum)?minimum:0):Math.max(fc?.t??a,a),Number.isFinite(maximum)?maximum:Infinity);
      const b=od.t;if(b==null){res.tropTard++;continue;}
      if(!op.confirme||!od.confirme)item.estimations.push('Horaires d’ouverture à vérifier');
      if(n(options.dureesSansPeage?.[cle(c)])==null)item.estimations.push('Durée sans péage à vérifier');
      if (agenda.some(x => a < x.b && b > x.a)) { res.conflits++; continue; }
      Object.assign(item, { arrivee, pickupPropose:a, finPrevue:b, margeMinutes, horairesConfirmes:op.confirme&&od.confirme, attenteH: Math.round(attente / H * 10) / 10, statut: 'compatible' });
      res.compatibles.push(item);
    }
    const tri = (x, y) => (y.rentabilite.parHeure ?? -1e9) - (x.rentabilite.parHeure ?? -1e9) || (y.rentabilite.net ?? -1e9) - (x.rentabilite.net ?? -1e9);
    res.compatibles.sort(tri); res.dateInconnue.sort(tri);
    return res;
  }
  // Recherche inverse : mission livrée le même jour à moins de 50 km du départ cible.
  // Limite de prise en charge : le créneau explicite et la livraison sans péage
  // restent contraignants. Une durée estimée ne vaut jamais confirmation.
  // Créneaux datés et vérifiés à l'adresse exacte. [] = fermé, absence = inconnu.
  // Les heures locales sont converties en timestamps par la source, pas ici.
  // Formats créés une seule fois et résultats gardés : ces fonctions sont appelées des
  // milliers de fois par affichage, et créer un format Intl est très coûteux sur téléphone.
  let fmtParties=null,fmtHeure=null,fmtJourNom=null;
  const memoHeure=new Map(),memoParis=new Map(),memoJourNom=new Map();
  function garde(memo,cle,calcul){let v=memo.get(cle);if(v===undefined){v=calcul();if(memo.size>20000)memo.clear();memo.set(cle,v);}return v;}
  const heureMinute=t=>garde(memoHeure,t,()=>(fmtHeure||=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})).format(new Date(t)));
  const jourSemaine=t=>garde(memoJourNom,t,()=>(fmtJourNom||=new Intl.DateTimeFormat('fr-FR',{weekday:'long',timeZone:'Europe/Paris'})).format(new Date(t)).toLowerCase());
  function parisHeure(day,hhmm) {
    return garde(memoParis,day+' '+hhmm,()=>{
      const [y,mo,d]=day.split('-').map(Number),[h,mi]=hhmm.split(':').map(Number);
      const cible=Date.UTC(y,mo-1,d,h,mi),fmt=(fmtParties||=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));
      let t=cible;
      for(let i=0;i<3;i++){const p=Object.fromEntries(fmt.formatToParts(new Date(t)).map(x=>[x.type,x.value]));const local=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute));t=cible-(local-t);}
      return t;
    });
  }
  function ouverture(m,side,at,limit=Infinity) {
    if(!Number.isFinite(at)||at>limit)return {t:null,confirme:false};
    const day=jourParis(at), record=m.horaires_ouverture?.[side]?.[day];
    if(record&&(record.verifie===true||record.indicatif===true)&&Array.isArray(record.creneaux)){
      let t=Infinity;
      for(const slot of record.creneaux){
        const a=Date.parse(slot.debut),b=Date.parse(slot.fin);
        if(!Number.isFinite(a)||!Number.isFinite(b)||a>=b||jourParis(a)!==day)continue;
        const ready=Math.max(at,a);
        if(ready<b&&ready<=limit&&jourParis(ready)===day)t=Math.min(t,ready);
      }
      return {t:Number.isFinite(t)?t:null,confirme:record.verifie===true&&Number.isFinite(t)};
    }
    const nom=jourSemaine(at);
    const sens=side==='origin'?'depart':'arrivee', jours=m.horaires?.[sens]?.jours;
    if(jours&&Object.prototype.hasOwnProperty.call(jours,nom)){
      const plages=jours[nom];
      if(plages===null)return {t:null,confirme:true};
      if(Array.isArray(plages)){
        let t=Infinity;
        for(const plage of plages){
          const q=String(plage).match(/^(\d{2}:\d{2})-(\d{2}:\d{2})$/);if(!q)continue;
          const a=parisHeure(day,q[1]),b=parisHeure(day,q[2]),ready=Math.max(at,a);
          if(a<b&&ready<b&&ready<=limit)t=Math.min(t,ready);
        }
        return {t:Number.isFinite(t)?t:null,confirme:true};
      }
    }
    return {t:at,confirme:false};
  }
  function finPourChaine(m,options={}) {
    if(Number.isFinite(Date.parse(m.delivery_start||'')))return finCreneau(m);
    const debutMs=Date.parse(m.pickup_start||''),finRetrait=Date.parse(m.pickup_end||m.pickup_start||''),echeance=Date.parse(m.delivery_end||'');
    if(!Number.isFinite(debutMs)||!Number.isFinite(echeance))return fin(m);
    const heure=heureMinute;
    if(heure(debutMs)!=='00:00'||heure(echeance)!=='23:59')return fin(m);
    const km=n(m.distance_km),h=n(m.duree_h)??(km>0?km/C.VITESSE_CONDUITE+0.5:null);
    if(!(h>0))return null;
    const maintenant=options.maintenant??Date.now();
    let jour=jourParis(Math.max(debutMs,maintenant));
    const dernier=jourParis(Math.min(finRetrait,echeance));
    for(let i=0;i<8&&jour<=dernier;i++){
      const debutJour=parisHeure(jour,'00:00'),prise=ouverture(m,'origin',Math.max(debutJour,maintenant),finRetrait);
      if(prise.t!=null){
        const livraison=ouverture(m,'destination',prise.t+h*H,echeance);
        if(livraison.t!=null&&jourParis(livraison.t)===jour)return {t:livraison.t,estimee:true};
      }
      const [y,mo,d]=jour.split('-').map(Number);jour=new Date(Date.UTC(y,mo-1,d+1)).toISOString().slice(0,10);
    }
    return null;
  }
  // Une fenêtre à minuit est une date de disponibilité, pas une ouverture à minuit.
  // Une heure explicite de la plateforme reste la borne minimale.
  function debutPriseEnCharge(m) {
    const t=debut(m);if(t==null)return null;
    if(heureMinute(t)!=='00:00')return t;
    const record=m.horaires_ouverture?.origin?.[jourParis(t)];
    if(record&&(record.verifie===true||record.indicatif===true)&&Array.isArray(record.creneaux))return t;
    // 09h00 par défaut seulement si aucun horaire réel n'est connu ; reste non confirmé.
    for(let i=1;i<=12;i++){const candidate=t+i*H;if(heureMinute(candidate)==='09:00')return candidate;}
    return t+9*H;
  }
  function limiteAvant(source, dureeSansPeageH) {
    const debutMs=debutPriseEnCharge(source), finMs=Date.parse(source.delivery_end||source.delivery_start||'');
    const pickupEnd=Date.parse(source.pickup_end||'');
    if(debutMs==null)return null;
    if(source.kind==='acceptee'&&!Number.isFinite(pickupEnd))return debutMs;
    const h=n(dureeSansPeageH);
    if(!Number.isFinite(finMs)||h==null||h<=0)return Number.isFinite(pickupEnd)?pickupEnd:debutMs;
    return Math.min(Number.isFinite(pickupEnd)?pickupEnd:Infinity,finMs-h*H);
  }
  // Réduction réservée aux deux points GPS exacts, jamais aux centres de communes.
  function margeJonction(a,b,reglages) {
    const normale=Math.max(5,n(reglages?.marge_minutes)??60);
    if(!a||!b||a.precision!=='gps'||b.precision!=='gps')return normale;
    const km=G.volOiseauKm(a,b);
    if(!Number.isFinite(km))return normale;
    return km<=0.05?5:km<=0.5?Math.min(normale,10):normale;
  }
  // Revalider après réception d'un véritable horaire de jonction, avec l'Agenda courant.
  // Vérifier l'occupation depuis le départ du domicile jusqu'au retour.
  function verifierJourneeAvant(source,item,check,aller,retour,acceptees,marginMinutes=5) {
    if(!check||!aller||!retour)return false;
    const start=item.pickupAvant??debut(item.mission),a=Date.parse(aller.departure),b=Date.parse(aller.arrival),c=Date.parse(retour.departure),d=Date.parse(retour.arrival);
    if(start==null||![a,b,c,d,check.pickup,check.delivery].every(Number.isFinite))return false;
    if(a>b||b+marginMinutes*60000>start||start>item.finMission||item.finMission>check.pickup||check.pickup>check.delivery||c<check.delivery||c>d)return false;
    if([a,b,c,d].some(t=>jourParis(t)!==jourParis(start)))return false;
    return !occupe(acceptees,source).some(x=>a<x.b&&d>x.a);
  }
  function verifierJonctionAvant(source,item,arrival,acceptees) {
    if(!Number.isFinite(arrival)||arrival<item.finMission)return null;
    const op=ouverture(source,'origin',Math.max(debutPriseEnCharge(source)??arrival,arrival+item.margeMinutes*60000),item.pickupLimite);
    const pickup=op.t;if(pickup==null)return null;
    if(pickup>item.pickupLimite||jourParis(pickup)!==jourParis(item.finMission))return null;
    const h=item.dureeCibleH,minimum=Date.parse(source.delivery_start||''),maximum=Date.parse(source.delivery_end||source.delivery_start||'');
    const od=ouverture(source,'destination',h>0?Math.max(pickup+h*H,Number.isFinite(minimum)?minimum:0):maximum,Number.isFinite(maximum)?maximum:Infinity);
    const delivery=od.t;
    const a=item.pickupAvant??debut(item.mission);
    if(a==null||!Number.isFinite(delivery)||delivery<pickup||(Number.isFinite(maximum)&&delivery>maximum))return null;
    if(occupe(acceptees,source).some(x=>a<x.b&&delivery>x.a))return null;
    return {pickup,delivery,horairesConfirmes:item.horairesAvantConfirmes===true&&op.confirme&&od.confirme};
  }
  function avants(source, disponibles, reglages, options = {}) {
    const r={...DEFAUTS,...(reglages||{})};
    const cible=G.coordonnees(source,'origin'), destination=G.coordonnees(source,'destination');
    const kmCible=n(source.distance_km)??(cible&&destination?G.routeKm(cible,destination):null);
    const dureeVerifiee=n(options.dureeSansPeageH);
    const dureeCible=dureeVerifiee??(kmCible>0?kmCible/C.VITESSE_CONDUITE+0.5:null);
    const limite=limiteAvant(source,dureeCible);
    const debutCible=debutPriseEnCharge(source), maintenant=options.maintenant??Date.now();
    const res=[];
    // Pourquoi des missions sont écartées : affiché sous la liste, comme pour « mission après ».
    const ecartes=res.ecartes={autreJour:0,horsZone:0,tropTard:0,conflits:0,nonLocalisees:0};
    const rayon=n(r.rayon_retour_km)??DEFAUTS.rayon_retour_km;
    if(!cible||cible.precision==='departement'||!Number.isFinite(limite)||limite<maintenant||(debutCible!=null&&limite<debutCible))return res;
    const agenda=occupe(options.acceptees,source);
    for(const c of disponibles||[]){
      if(cle(c)===cle(source)||c.kind==='acceptee'||(c.status&&c.status!=='disponible'))continue;
      const o=G.coordonnees(c,'origin'), d=G.coordonnees(c,'destination');
      if(!o||!d||o.precision==='departement'||d.precision==='departement'){ecartes.nonLocalisees++;continue;}
      const km=G.routeKm(d,cible);if(!Number.isFinite(km)||km>rayon){ecartes.horsZone++;continue;}
      const margeMinutes=margeJonction(d,cible,r),marge=margeMinutes*60000;
      const raw=debutPriseEnCharge(c), livraisonMin=Date.parse(c.delivery_start||''), livraisonMax=Date.parse(c.delivery_end||c.delivery_start||'');
      const debutFenetre=Date.parse(source.pickup_start||'')||debutCible,finFenetre=Date.parse(source.pickup_end||source.delivery_end||'')||limite; if(raw==null||jourParis(raw)<jourParis(debutFenetre)||jourParis(raw)>jourParis(finFenetre)){ecartes.autreJour++;continue;}
      const endFirst=Date.parse(c.pickup_end||c.pickup_start||'');
      const op1=ouverture(c,'origin',Math.max(raw,maintenant),endFirst);
      const a=op1.t;if(a==null){ecartes.tropTard++;continue;}
      if(jourFerie(jourParis(a))){ecartes.ferie=(ecartes.ferie||0)+1;continue;}
      // Une fenêtre de livraison ne mesure pas la durée de conduite.
      // Présélection seulement : distance / vitesse + remise, avant routage sans péage.
      const distance=n(c.distance_km)??G.routeKm(o,d);
      const conduiteVerifiee=n(options.dureesAvant?.[cle(c)]);
      const conduite=conduiteVerifiee??(Number.isFinite(distance)&&distance>0?distance/C.VITESSE_CONDUITE+0.5:null);
      if(conduite==null)continue;
      const od1=ouverture(c,'destination',Math.max(a+conduite*H,Number.isFinite(livraisonMin)?livraisonMin:0),Number.isFinite(livraisonMax)?livraisonMax:Infinity);
      const finReelle=od1.t;if(finReelle==null||(Number.isFinite(livraisonMax)&&finReelle>livraisonMax)){ecartes.tropTard++;continue;}
      if(jourParis(finReelle)<jourParis(debutFenetre)||jourParis(finReelle)>jourParis(finFenetre)){ecartes.autreJour++;continue;}
      let liaison=C.liaisonMoinsChere(km,r,(limite-finReelle-marge)/H);
      const distanceJonction=G.volOiseauKm(d,cible);
      if(liaison&&km<2&&Number.isFinite(distanceJonction)&&distanceJonction>0){
        const heures=distanceJonction*1.25/4;
        liaison=finReelle+heures*H+marge<=limite?{km:Math.round(distanceJonction*1250)/1000,heures,cout:0,mode:'marche estimée'}:null;
      }
      if(!liaison){ecartes.tropTard++;continue;}
      const arrivee=finReelle+liaison.heures*H+marge;
      const jourArrivee=jourParis(arrivee),jourDebutFenetre=jourParis(debutFenetre),jourFinFenetre=jourParis(finFenetre); if(arrivee>limite||jourArrivee<jourDebutFenetre||jourArrivee>jourFinFenetre){ecartes.tropTard++;continue;}
      const op2=ouverture(source,'origin',Math.max(arrivee,debutCible??arrivee),limite);
      const pickupPropose=op2.t;if(pickupPropose==null){ecartes.tropTard++;continue;}
      // Vérifier également l'occupation pendant le second convoyage.
      const finCibleMin=Date.parse(source.delivery_start||'');
      const finCibleMax=Date.parse(source.delivery_end||source.delivery_start||'');
      const od2=ouverture(source,'destination',dureeCible>0?Math.max(pickupPropose+dureeCible*H,Number.isFinite(finCibleMin)?finCibleMin:0):finCibleMax,Number.isFinite(finCibleMax)?finCibleMax:Infinity);
      const finCible=od2.t;
      if(!Number.isFinite(finCible)||finCible<pickupPropose||(Number.isFinite(finCibleMax)&&finCible>finCibleMax)){ecartes.tropTard++;continue;}
      if(agenda.some(x=>a<x.b&&finCible>x.a)){ecartes.conflits++;continue;}
      // Net de la mission précédente, transport de jonction déduit (trajet depuis le domicile non compris).
      const rentabilite=C.rentabiliteComplete(c,r,{approcheKm:km,approcheLiaison:liaison});
      res.push({mission:c,rentabilite,liaison,arrivee,finMission:finReelle,pickupAvant:a,horairesAvantConfirmes:op1.confirme&&od1.confirme,horairesConfirmes:op1.confirme&&od1.confirme&&op2.confirme&&od2.confirme,pickupPropose,pickupLimite:limite,finCible,dureeCibleH:dureeCible,margeMinutes,dureeCibleConfirmee:dureeVerifiee!=null,dureeAvantConfirmee:conduiteVerifiee!=null,estimations:['transport de jonction non confirmé','durée de convoyage à vérifier'],statut:'estime'});
    }
    const v=(x,k)=>x.rentabilite?.[k]??-1e9;
    return res.sort((a,b)=>v(b,'parHeure')-v(a,'parHeure')||v(b,'net')-v(a,'net')||a.liaison.cout-b.liaison.cout||b.arrivee-a.arrivee);
  }
  // Total d'une chaîne de missions : chaque liaison comptée une fois, le retour au domicile seulement après la dernière.
  // Bandeau des étiquettes (Laurent, 27/12/2026) : nombre de missions possibles avant, après, et de retours
  // (missions « après » qui arrivent à 50 km ou moins du domicile). Mêmes règles « même jour » que la fiche.
  // Retours domicile d'une mission : missions faisables ensuite, le même jour, arrivant à 50 km au plus du domicile.
  const RETOUR_KM = 50;
  const procheDomicile = x => x.retourDomicileKm != null && x.retourDomicileKm <= RETOUR_KM;
  function suitesDuJour(source, disponibles, reglages, acceptees, options) {
    const res = retours(source, disponibles, reglages, { ...options, acceptees: source.kind === 'acceptee' ? acceptees : acceptees.concat([source]) });
    const fin = res.finSource && res.finSource.t ? res.finSource.t : Date.parse(source.delivery_end || source.delivery_start || '');
    const jour = Number.isFinite(fin) ? jourParis(fin) : '';
    return res.compatibles.filter(x => {
      if (!jour || (x.arrivee != null && jourParis(x.arrivee) !== jour)) return false;
      const z = x.mission, a = Date.parse(z.pickup_start || z.pickup_end || z.delivery_start || ''), b = Date.parse(z.pickup_end || z.pickup_start || z.delivery_start || '');
      return Number.isFinite(a) && Number.isFinite(b) && jour >= jourParis(a) && jour <= jourParis(b);
    });
  }
  // Seules ces missions peuvent être un retour : tri rapide avant de calculer toute la liste.
  function candidatsRetour(disponibles, reglages) {
    const dom = domicile(reglages); if (!dom) return [];
    return (disponibles || []).filter(m => { const d = G.coordonnees(m, 'destination'); return !!d && G.routeKm(d, dom) <= RETOUR_KM; });
  }
  function nbRetours(source, candidats, reglages, acceptees = [], options = {}) {
    return suitesDuJour(source, candidats, reglages, acceptees, options).filter(procheDomicile).length;
  }
  function compterLiaisons(source, disponibles, reglages, acceptees = [], options = {}) {
    const suites = suitesDuJour(source, disponibles, reglages, acceptees, options);
    const retour = suites.filter(procheDomicile).length;
    const avant = avants(source, disponibles, reglages, { ...options, acceptees: acceptees.filter(x => cle(x) !== cle(source)) }).length;
    return { avant, apres: suites.length - retour, retour };
  }
  function totalChaine(etapes, reglages) {
    let net = 0;
    for (let i = 0; i < etapes.length; i++) {
      const x = etapes[i];
      const rr = C.rentabiliteComplete(x.mission, reglages, { approcheKm: x.liaison.km, approcheLiaison: x.liaison, retourKm: i === etapes.length - 1 ? x.retourDomicileKm : null });
      if (!rr || !rr.connu || !Number.isFinite(rr.net)) return null;
      net += rr.net;
    }
    return { net: Math.round(net * 100) / 100, nombre: etapes.length, retourCompris: etapes.length > 0 && etapes[etapes.length - 1].retourDomicileKm != null };
  }
  // Nombre de retours compatibles pour chaque mission acceptée (affichage Agenda).
  function resumeAgenda(missions, reglages) {
    const acceptees = (missions || []).filter(m => m.kind === 'acceptee' && m.status !== 'annulee' && m.status !== 'terminee'), dispo = (missions || []).filter(m => m.kind === 'disponible');
    const out = {}; for (const m of acceptees) out[cle(m)] = retours(m, dispo, reglages, { acceptees }).compatibles.length;
    return out;
  }
  const api = { debutPriseEnCharge, ouverture, verifierJourneeAvant, verifierJonctionAvant, margeJonction, limiteAvant, avants, retours, compterLiaisons, nbRetours, candidatsRetour, totalChaine, resumeAgenda, jourFerie, fin, debut, domicile, DEFAUTS, cle };
  root.CPRetours = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
