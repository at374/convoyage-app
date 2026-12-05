const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');

// 05/12/2026 (Laurent, mission réelle Ferney-Voltaire secteur France → Epagny Metz-Tessy) : « C'est interdit de
// sortir à pied du parking P21 pour aller vers la route douanière et le fret. Comme c'est indiqué il faut
// repasser par l'intérieur de l'aéroport en passant par la douane pour ressortir devant l'aéroport terminal.
// Donc le bus pris au fret est interdit ». L'itinéraire affiché faisait marcher 84 m de P21 (secteur France)
// jusqu'à l'arrêt « Grand-Saconnex, Fret » pour y prendre le bus 28 (qui continue ensuite jusqu'à « Genève-
// Aéroport, Terminal ») — un chemin piéton qui n'existe pas (zone douanière), alors que retaillerP21() ne
// coupait un itinéraire que si une ligne partait/arrivait littéralement d'un arrêt nommé « Genève-Aéroport… » :
// ici aucune ligne ne PART du terminal (il y arrive seulement), donc rien n'était coupé.
const P21={lat:46.237722,lon:6.117667};
const bus=(from,to,fromPoint,toPoint)=>({kind:'transit',mode:'Bus',line:'28',provider:'TPG',from,to,fromPoint,toPoint,departure:'2026-12-05T08:42:00Z',arrival:'2026-12-05T08:45:00Z',fare:null});

test('depuisP21 : un segment qui ARRIVE au terminal depuis un arrêt inaccessible (Fret) est retiré, pas gardé tel quel',()=>{
 const task={from:P21,to:{lat:45.93,lon:6.08}};
 const fret={lat:46.238,lon:6.118},terminal=H.GENEVE_AEROPORT_TERMINAL,suite={lat:46.21,lon:6.12};
 const j={source:'Suisse',sources:['Suisse'],legs:[
  bus('Grand-Saconnex, Fret','Genève-Aéroport, Terminal',fret,terminal),
  bus('Geneva - Airport Bus Station','Annecy',terminal,suite),
 ]};
 const r=H.retaillerP21(j,task);
 assert.equal(r.legs.length,1,'le segment Fret -> Terminal doit être retiré, pas seulement signalé');
 assert.equal(r.legs[0].from,'Geneva - Airport Bus Station');
});

test('versP21 (symétrique) : un segment qui REPART du terminal vers un arrêt inaccessible (Fret) est retiré',()=>{
 const task={from:{lat:45.93,lon:6.08},to:P21};
 const terminal=H.GENEVE_AEROPORT_TERMINAL,fret={lat:46.238,lon:6.118},avant={lat:46.21,lon:6.12};
 const j={source:'Suisse',sources:['Suisse'],legs:[
  bus('Annecy','Geneva - Airport Bus Station',avant,terminal),
  bus('Genève-Aéroport, Terminal','Grand-Saconnex, Fret',terminal,fret),
 ]};
 const r=H.retaillerP21(j,task);
 assert.equal(r.legs.length,1,'le segment Terminal -> Fret doit être retiré, pas seulement signalé');
 assert.equal(r.legs[0].to,'Geneva - Airport Bus Station');
});

test('non-régression : un itinéraire qui part déjà du terminal (cas déjà couvert) reste coupé comme avant',()=>{
 const task={from:P21,to:{lat:45.93,lon:6.08}};
 const terminal=H.GENEVE_AEROPORT_TERMINAL,fret={lat:46.238,lon:6.118},suite={lat:46.21,lon:6.12};
 const j={source:'Suisse',sources:['Suisse'],legs:[
  bus('Grand-Saconnex, Fret','Genève-Aéroport, Terminal',fret,terminal), // avant le terminal : doit déjà être filtré en amont, mais si présent...
  bus('Genève-Aéroport, Terminal','Annecy',terminal,suite),
 ]};
 const r=H.retaillerP21(j,task);
 // Le segment qui PART du terminal est trouvé en premier (comportement déjà existant, prioritaire) : coupe à cet endroit.
 assert.equal(r.legs.length,1);
 assert.equal(r.legs[0].from,'Genève-Aéroport, Terminal');
});

test('aucun arrêt « Genève-Aéroport » nulle part : itinéraire gardé tel quel (rien à couper sans risquer de tout retirer)',()=>{
 const task={from:P21,to:{lat:45.93,lon:6.08}};
 const a={lat:46.21,lon:6.12},b={lat:46.0,lon:6.0};
 const j={source:'Suisse',sources:['Suisse'],legs:[bus('Ailleurs','Autre part',a,b)]};
 const r=H.retaillerP21(j,task);
 assert.equal(r,j,'rien à couper : l’original est renvoyé inchangé');
});

test('estArretAeroportGeneve ne reconnaît pas « Grand-Saconnex, Fret » comme un arrêt du terminal',()=>{
 assert.equal(H.estArretAeroportGeneve('Grand-Saconnex, Fret'),false);
 assert.equal(H.estArretAeroportGeneve('Genève-Aéroport, Terminal'),true);
});
