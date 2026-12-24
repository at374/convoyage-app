/* Convoyage Ultra — inventaire de couverture transports AURA–Suisse et diagnostic sur téléphone.
 * Quatre états, du plus sûr au moins sûr :
 *  - « Validé en réel »                 : le diagnostic du téléphone a obtenu des trajets réels de ce réseau (≤ 30 jours) ;
 *  - « Testé sur données enregistrées » : réponses réelles enregistrées dans le dépôt et testées ;
 *  - « Partiellement raccordé »         : source officielle branchée, jamais vérifiée en réel ;
 *  - « Non raccordé »                   : aucune source propre (la simple présence possible dans TripGo ne compte pas).
 * Lecture seule : aucune écriture de mission, de réglage serveur, d'authentification ou de synchronisation.
 */
(function(root){
'use strict';
const STORE='cp_diag_transports_v1',VALID_DAYS=30;
// match : motif reconnu dans le nom d'opérateur/réseau des étapes renvoyées par les moteurs.
const NETWORKS=[
 {id:'ge_cmonbus',name:'Cmonbus Chaumont',zone:'Grand Est',match:/cmonbus/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/ge-cmonbus.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'135 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'ge_tcat',name:'TCAT Troyes',zone:'Grand Est',match:/\btcat\b/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/ge-tcat.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'576 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'jvmalin-amelys-montargis',name:'Amelys Montargis',zone:'Centre-Val de Loire',match:/am[eé]lys/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/jvmalin-amelys-montargis.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'298 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'jvmalin-remi-45',name:'Rémi Car Loiret (45)',zone:'Centre-Val de Loire',match:/r[eé]mi.*(?:loiret|45)/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/jvmalin-remi-45.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'9 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'jvmalin-remi-18',name:'Rémi Car Cher (18)',zone:'Centre-Val de Loire',match:/r[eé]mi.*(?:cher|18)/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/jvmalin-remi-18.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'9 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'jvmalin-agglobus-bourges',name:'Agglobus Bourges',zone:'Centre-Val de Loire',match:/agglobus.*bourges|bourges.*agglobus/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/jvmalin-agglobus-bourges.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'443 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'mobivie',name:'MobiVie Vichy',zone:'Auvergne-Rhône-Alpes',match:/mobi.?vie/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/mobivie-vichy.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'291 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'aleo',name:'Aléo Moulins',zone:'Auvergne-Rhône-Alpes',match:/al[eé]o/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/aleo-moulins.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'344 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'maelis',name:'Maelis Montluçon',zone:'Auvergne-Rhône-Alpes',match:/ma[eé]lis/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/maelis-montlucon.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'358 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'cars_allier',name:'Cars Région Allier',zone:'Auvergne-Rhône-Alpes',match:/cars.*allier/i,sources:['https://github.com/at374/convoyage-app/blob/main/data/gtfs/cars-region-allier.zip'],fare:'Prix à vérifier',fareOk:false,recorded:[],note:'6 trajets calculés sur les axes testés ; validation téléphone à effectuer'},
 {id:'mobigo_bfc_saone_et_loire',name:'Mobigo Saône-et-Loire (71)',zone:'Bourgogne-Franche-Comté',match:/mobigo.*(?:sa[oô]ne.et.loire|\(71\))/i,sources:['https://exs.mobigo2.cityway.fr/gtfs.aspx?key=OPENDATA&operatorCode=UT71'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'33 trajets trouvés sur trois journées avec le moteur et les horaires officiels ; validation téléphone à effectuer'},
 {id:'mobigo_bfc_jura',name:'Mobigo Jura (39)',zone:'Bourgogne-Franche-Comté',match:/mobigo.*(?:jura|\(39\))/i,sources:['https://exs.mobigo2.cityway.fr/gtfs.aspx?key=OPENDATA&operatorCode=UT39'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'11 trajets trouvés sur trois journées avec le moteur et les horaires officiels ; validation téléphone à effectuer'},
 {id:'mobigo_bfc_doubs',name:'Mobigo Doubs (25)',zone:'Bourgogne-Franche-Comté',match:/mobigo.*(?:doubs|\(25\))/i,sources:['https://www.data.gouv.fr/api/1/datasets/r/a5f952a8-e0d1-439d-9881-b98fb6c202bb'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'31 trajets trouvés sur trois journées avec le moteur et les horaires officiels ; validation téléphone à effectuer'},
 {id:'mobigo_bfc_haute_saone',name:'Mobigo Haute-Saône (70)',zone:'Bourgogne-Franche-Comté',match:/mobigo.*(?:haute.sa[oô]ne|\(70\))/i,sources:['https://www.data.gouv.fr/api/1/datasets/r/27cc46db-561f-42c4-8ab2-8436e64c9921'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'8 trajets trouvés sur trois journées avec le moteur et les horaires officiels ; validation téléphone à effectuer'},
 {id:'mobigo_bfc_cote_d_or',name:'Mobigo Côte-d’Or (21)',zone:'Bourgogne-Franche-Comté',match:/mobigo.*(?:c[oô]te.d.or|\(21\))/i,sources:['https://www.data.gouv.fr/api/1/datasets/r/151b2c7b-e8a9-4873-909e-d376eaeeb1e0'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'85 trajets trouvés sur trois journées avec le moteur et les horaires officiels ; validation téléphone à effectuer'},
 {id:'mobigo_bfc_yonne',name:'Mobigo Yonne (89)',zone:'Bourgogne-Franche-Comté',match:/mobigo.*(?:yonne|\(89\))/i,sources:['https://exs.mobigo2.cityway.fr/gtfs.aspx?key=OPENDATA&operatorCode=UT89'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'4 trajets trouvés sur trois journées avec le moteur et les horaires officiels ; validation téléphone à effectuer'},
 {id:'mobigo_bfc_nievre',name:'Mobigo Nièvre (58)',zone:'Bourgogne-Franche-Comté',match:/mobigo.*(?:ni[eè]vre|\(58\))/i,sources:['https://exs.mobigo2.cityway.fr/gtfs.aspx?key=OPENDATA&operatorCode=UT58'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Six trajets trouvés sur trois journées avec le moteur et les horaires officiels ; validation téléphone à effectuer'},
 {id:'totoom-occitanie',name:'TOTOOM (littoral Montpellier–Sète)',zone:'Occitanie',match:/totoom/i,sources:['https://transport.data.gouv.fr/resources/84275/download','https://www.garesetconnexions.sncf/fr/gares-services/montpellier-sud-france/intermodalites/totoom'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Navettes sur réservation obligatoire au plus tard 2 h avant (07 71 10 02 45) ; horaires jusqu’au 31/12/2026'},
 {id:'transpor-pays-or',name:'Transp’Or (Pays de l’Or)',zone:'Occitanie',match:/transp.?or/i,sources:['https://www.data.gouv.fr/datasets/offre-transport-en-commun-du-reseau-transpor-gtfs'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Lignes 1 à 5 ; transport à la demande non proposé (le flux ne donne pas de vrais horaires)'},
 {id:'capbus-agde',name:'CapBus (Agde)',zone:'Occitanie',match:/capbus|carpostal agde/i,sources:['https://transport.data.gouv.fr/resources/64163/download'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'6 lignes ; horaires jusqu’au 02/07/2027'},
 {id:'ole-lunel',name:'Olé (Lunel Agglo)',zone:'Occitanie',match:/ol[ée] \(lunel|galeo/i,sources:['https://transport.data.gouv.fr/resources/83852/download'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'6 lignes ; horaires jusqu’au 28/08/2027'},
 {id:'tad-haut-languedoc',name:'TAD Monts de Lacaune et Haut-Languedoc',zone:'Occitanie',match:/tad.*(lacaune|haut.languedoc)/i,sources:['https://www.cchautlanguedoc.fr/node?page=3','https://www.lio-occitanie.fr/tad'],fare:'2 € par trajet',fareOk:true,recorded:[],note:'Destinations Lacaune, Viane, Murat-sur-Vèbre, La Salvetat-sur-Agout, Fraisse-sur-Agout ; réservation veille avant 16h au 0 805 608 100 ; prise en charge à domicile ; éligibilité non-résidents à confirmer ; horaires et disponibilité non validés'},
 {id:'tad-monts-alban',name:'TAD Monts d’Alban et Villefranchois',zone:'Occitanie',match:/tad.*monts.*alban/i,sources:['https://tarn-mobilites-solidaires.fr/blog-article.php?p=13'],fare:'Service signalé arrêté',fareOk:false,recorded:[],note:'Arrêt depuis été 2026 signalé le 18/09/2026 ; ne pas activer sans confirmation officielle de reprise'},
 {id:'tad-sidobre',name:'TAD Sidobre Vals et Plateaux',zone:'Occitanie',match:/tad.*sidobre/i,sources:['https://tarn-mobilites-solidaires.fr/blog-article.php?p=13'],fare:'Service signalé arrêté',fareOk:false,recorded:[],note:'Arrêt depuis été 2026 signalé le 18/09/2026 ; ne pas activer sans confirmation officielle de reprise'},
 {id:'tad-val81',name:'TAD Val 81',zone:'Occitanie',match:/tad.*val.?81/i,sources:['https://www.val81.fr/vie-quotidienne/transport-a-la-demande/','https://www.val81.fr/uploads/2024/04/flyer-tad-01-03-2024.pdf'],fare:'2 € aller ; 4 € aller-retour',fareOk:true,recorded:[],note:'18 communes ; habitants du territoire ; réservation veille avant 16h, vendredi pour lundi, au 0 805 608 100 lun-ven 8h30-16h ; correspondances liO 706 et 716 incluses ; non-résidents non confirmés ; horaires et moteur à valider'},
 {id:'tad-cordais-causse',name:'TAD Cordais et Causse',zone:'Occitanie',match:/tad.*cordais|cordais.*causse/i,sources:['https://4c81.fr/transport-a-la-demande-tad/','https://4c81.fr/wp-content/uploads/2026/02/Flyers-4C-2026.pdf'],fare:'2 € aller ; 4 € aller-retour',fareOk:true,recorded:[],note:'Habitants du territoire ; prise en charge à domicile ; réservation veille avant 16h, vendredi pour lundi ; 0 805 608 100 ; correspondance liO incluse ; desserte Causse samedi matin suspendue selon site ; non-résidents non confirmés ; moteur non validé'},
 {id:'tad-carmausin-segala',name:'Trans Ségala — TAD Carmausin-Ségala',zone:'Occitanie',match:/trans.s[ée]gala|tad.*carmausin/i,sources:['https://www.carmausin-segala.fr/transport-la-demande-tad'],fare:'2 € aller ; 4 € aller-retour',fareOk:true,recorded:[],note:'Habitants des 30 communes hors Carmaux ; vendredi matin hors jours fériés ; gare 9h30/12h15 ; Gambetta 9h20/12h05 ; réservation 0 805 608 100 lun-jeu 8h30-16h30 ; correspondance cars liO 2h ; ne pas proposer aux non-résidents ; moteur non validé'},
 {id:'tad-sillonne',name:'TAD Sillonne Gaillac-Graulhet',zone:'Occitanie',match:/tad.*sillonne|sillonne.*tad/i,sources:['https://www.gaillac-graulhet.fr/se-deplacer/transport-en-commun/transport-a-la-demande-tad/'],fare:'2 € aller ; 3 € aller-retour',fareOk:true,recorded:[],note:'Tout public ; réservation veille avant 16h au 0 805 60 81 00 (lun-ven 8h-17h) ; arrêts et jours selon secteur ; correspondance liO incluse ; disponibilité non confirmée'},
 {id:'taxi-libellus',name:'Taxi-Libellus Castres-Mazamet',zone:'Occitanie',match:/taxi.libellus/i,sources:['https://www.castres-mazamet.fr/reseau-libellus/taxi-libellus'],fare:'Trajet gratuit ; carte annuelle 8 €',fareOk:true,recorded:[],note:'Réservé aux résidents adhérents ; lundi-samedi hors jours fériés ; réservation J-3 à la veille au 05 63 71 80 00 ; exclure des propositions tout public'},
 {id:'mobi-libellus',name:'Mobi-Libellus Castres-Mazamet',zone:'Occitanie',match:/mobi.libellus/i,sources:['https://www.castres-mazamet.fr/reseau-libellus/mobi-libellus'],fare:'Gratuit sous conditions',fareOk:true,recorded:[],note:'Service adapté réservé aux résidents éligibles ; ne pas proposer comme transport tout public'},
 {id:'tad-libea-albi',name:'TAD LibéA Grand Albigeois',zone:'Occitanie',match:/tad.*lib[ée]a|lib[ée]a.*tad/i,sources:['https://www.libea-mobilites.fr/se-deplacer/le-transport-a-la-demande-tad/','https://www.libea-mobilites.fr/wp-content/uploads/sites/4/2026/09/Guide_TAD_C2A_A3_2026-27_V2.pdf'],fare:'1,30 € par trajet ; 3 € journée',fareOk:true,recorded:[],note:'Tout public ; lundi-samedi 8h-18h30 ; réservation 14 jours à 15 min avant ; 05 63 76 06 16 ; trajet >2 km, 20 déplacements/mois ; zones autorisées ; disponibilité et réservation obligatoires ; moteur non validé'},
 {id:'tad-tarn-agout',name:'TAD Tarn-Agout',zone:'Occitanie',match:/tad.*tarn.agout/i,sources:['https://cc-tarnagout.fr/transport-a-la-demande-tad/'],fare:'2 € par trajet ; correspondance liO sans supplément',fareOk:true,recorded:[],note:'Mercredi et samedi matin hors jours fériés ; réservation veille avant 16 h au 0 805 608 100 ; horaires confirmés par téléphone ; service annoncé pour les habitants, éligibilité des non-résidents à vérifier ; ne pas proposer comme trajet confirmé'},
 {id:'lisatis-lavaur',name:'LISATIS Lavaur',zone:'Occitanie',match:/lisatis/i,sources:['https://transport.data.gouv.fr/datasets/reseau-de-transport-urbain-lisatis'],fare:'Gratuit (0 €)',fareOk:true,recorded:[],note:'Source recensée au PAN ; archive et trajets à valider avant activation'},
 {id:'lislenbus',name:'Lislenbus Lisle-sur-Tarn',zone:'Occitanie',match:/lislenbus/i,sources:['https://transport.data.gouv.fr/datasets/departement/81?format=GTFS'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Source recensée au PAN ; archive et trajets à valider avant activation'},
 {id:'saint-sulpice-tarn',name:'Saint-Sulpice-la-Pointe',zone:'Occitanie',match:/saint.sulpice.la.pointe/i,sources:['https://transport.data.gouv.fr/datasets/departement/81?format=GTFS'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Source recensée au PAN ; archive et trajets à valider avant activation'},
 {id:'max-mende',name:'MAX Mende Mobilités',zone:'Occitanie',match:/max.*mende|mende.*mobilit/i,sources:['https://transport.data.gouv.fr/resources/8487'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Collecteur et moteur existants ; GTFS valide au 28/08/2027 selon le PAN ; trajets et tarifs à vérifier'},
 {id:'navette-gaillac',name:'La Navette Gaillac',zone:'Occitanie',match:/navette.*Gaillac/i,sources:['https://transport.data.gouv.fr/resources/82583'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'113 erreurs de validation ; archive et horaires à vérifier avant activation'},
 {id:'navette-graulhet',name:'La Navette Graulhet',zone:'Occitanie',match:/navette.*Graulhet/i,sources:['https://transport.data.gouv.fr/resources/82584'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'39 erreurs de validation ; archive et horaires à vérifier avant activation'},
 {id:'bastibus-villefranche',name:'Bastibus Villefranche-de-Rouergue',zone:'Occitanie',match:/bastibus/i,sources:['https://transport.data.gouv.fr/datasets/reseau-urbain-villefranche-de-rouergue'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Version du 09/10/2026 annoncée valide jusque fin 2027 ; téléchargement et trois lignes à contrôler avant activation'},
 {id:'tub-decazeville',name:'TUB Decazeville',zone:'Occitanie',match:/tub.*decazeville|transports urbains du bassin/i,sources:['https://transport.data.gouv.fr/resources/11492'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'2 lignes sur 3 annoncées ; archive, emprise et calendrier à vérifier avant activation'},
 {id:'agglobus-rodez',name:'Agglobus Rodez',zone:'Occitanie',match:/agglobus.*rodez|rodez.*agglobus/i,sources:['https://transport.data.gouv.fr/datasets/transport-du-reseau-urbain-agglobus-et-de-transports-scolaires-gtfs'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Lien officiel identifié ; archive, emprise et restrictions scolaires à vérifier avant activation'},
 {id:'mio-millau',name:'Mio Millau',zone:'Occitanie',match:/mio.*millau|millau/i,sources:['https://transport.data.gouv.fr/resources/83978'],fare:'Gratuit (0 €)',fareOk:true,recorded:[],note:'Gratuité officielle depuis septembre 2025 ; archive et emprise à valider ; horaires 2026 uniquement'},
 {id:'evidence-cahors',name:'Evidence Grand Cahors',zone:'Occitanie',match:/evidence.*cahors|grand.cahors/i,sources:['https://transport.data.gouv.fr/datasets/region/76?format=GTFS'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'GTFS recensé ; archive individuelle et trajets à valider'},
 {id:'lebus-figeac',name:'Figeac Le Bus',zone:'Occitanie',match:/figeac/i,sources:['https://transport.data.gouv.fr/datasets/region/76?format=GTFS'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'GTFS et GTFS-RT recensés ; archive individuelle et trajets à valider'},
 {id:'tm-montauban',name:'Transports Montalbanais',zone:'Occitanie',match:/montalbanais|semtm/i,sources:['https://transport.data.gouv.fr/resources/84120'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'44 lignes ; archive et emprise à vérifier avant activation ; TAD à rechercher séparément'},
 {id:'alliance-auch',name:'Alliance Grand Auch',zone:'Occitanie',match:/alliance.*auch|alliance bus/i,sources:['https://transport.data.gouv.fr/resources/84228'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Collecteur et moteur existants ; équivalence du flux actuel et trajets à vérifier ; TAD hors GTFS statique'},
 {id:'lio-interurbain-occitanie',name:'liO cars interurbains Occitanie',zone:'Occitanie',match:/lio.*(interurbain|occitanie)/i,sources:['https://transport.data.gouv.fr/datasets/departement/65'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Moteur existant ; archive et couverture départementale à vérifier'},
 {id:'navettes-bagneres-mongie',name:'Navettes Bagnères-de-Bigorre La Mongie',zone:'Occitanie',match:/bagneres|mongie/i,sources:['https://transport.data.gouv.fr/datasets/departement/65'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'GTFS recensé ; calendrier saisonnier, URL individuelle et tarifs à vérifier'},
 {id:'tlp-tarbes-lourdes',name:'TLP Mobilités Tarbes Lourdes',zone:'Occitanie',match:/tlp|tarbes|lourdes/i,sources:['https://transport.data.gouv.fr/resources/83134'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Collecteur et moteur existants ; GTFS statique à vérifier en exécution ; GTFS-RT non validé (266 erreurs au 28/11/2026)'},
 {id:'navette-oloron',name:'La Navette Oloron Sainte-Marie',zone:'Nouvelle-Aquitaine',match:/oloron/i,sources:['https://zenbus.net/gtfs/static/download.zip?dataset=oloron'],fare:'Gratuit (0 €)',fareOk:true,recorded:[],note:'Source officielle Zenbus ; archive et emprise à contrôler avant activation moteur'},
 {id:'idelis-pau',name:'Idelis Pau',zone:'Nouvelle-Aquitaine',match:/idelis/i,sources:['Collecteur existant idelis-pau'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Déjà déclaré dans le moteur ; archive et trajets à vérifier'},
 {id:'na-pays-basque',name:'Txik Txak Pays basque',zone:'Nouvelle-Aquitaine',match:/txik.txak|pays.basque/i,sources:['https://transport.data.gouv.fr/resources/80701'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Collecteur existant ; équivalence avec GTFS 80701 à vérifier ; 28 avertissements et TAD à contrôler'},
 {id:'cars-region-pyrenees-atlantiques',name:'Cars Régionaux 64',zone:'Nouvelle-Aquitaine',match:/cars.*(64|pyrenees.atlantiques)/i,sources:['https://transport.data.gouv.fr/resources/82346'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive et emprise à valider ; réservation TAD à contrôler avant activation'},
 {id:'cars-region-landes',name:'Cars Régionaux 40',zone:'Nouvelle-Aquitaine',match:/cars.*(40|landes)/i,sources:['https://transport.data.gouv.fr/resources/82342'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive et emprise à valider ; TAD à rechercher séparément'},
 {id:'biscabus',name:'Biscabus',zone:'Nouvelle-Aquitaine',match:/biscabus/i,sources:['https://transport.data.gouv.fr/datasets/region/75?format=GTFS'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Jeu officiel recensé ; URL individuelle, calendrier et archive à valider avant activation'},
 {id:'digo-landes',name:'DIGO Côte Landes Nature',zone:'Nouvelle-Aquitaine',match:/digo/i,sources:['https://transport.data.gouv.fr/datasets/region/75?format=GTFS'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Jeu officiel recensé ; URL individuelle, calendrier et archive à valider avant activation'},
 {id:'digo-estival',name:'DIGO navettes estivales',zone:'Nouvelle-Aquitaine',match:/digo.*estival/i,sources:['https://transport.data.gouv.fr/datasets/region/75?format=GTFS'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Jeu officiel recensé ; URL individuelle, calendrier et archive à valider avant activation'},
 {id:'yego-macs',name:'Yégo MACS',zone:'Nouvelle-Aquitaine',match:/yego|yégo/i,sources:['https://transport.data.gouv.fr/datasets/reseau-yego-macs'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive à vérifier ; ligne 3 sur réservation en hiver ; activation après validation TAD'},
 {id:'cars-region-lot-et-garonne',name:'Cars Régionaux 47',zone:'Nouvelle-Aquitaine',match:/cars.*(47|lot.et.garonne)/i,sources:['https://transport.data.gouv.fr/resources/82344'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive actuelle et emprise à vérifier ; TAD et anomalies horaires à contrôler avant activation'},
 {id:'elios-villeneuvois',name:'Elios Grand Villeneuvois',zone:'Nouvelle-Aquitaine',match:/elios|villeneuvois/i,sources:['https://transport.data.gouv.fr/resources/82189'],fare:'Gratuit (0 €)',fareOk:true,recorded:[],note:'Gratuité confirmée par la collectivité ; archive, emprise, trajets et tarif moteur à valider'},
 {id:'mbus-montesquieu',name:"M'Bus Montesquieu",zone:'Nouvelle-Aquitaine',match:/montesquieu/i,sources:['https://transport.data.gouv.fr/resources/81555'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive, emprise et trajets à valider ; TAD à rechercher séparément'},
 {id:'proxbus-jalle',name:'Proxbus Jalle Eau Bourde',zone:'Nouvelle-Aquitaine',match:/proxbus|jalle.eau.bourde/i,sources:['https://transport.data.gouv.fr/resources/81557'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'TAD et sept anomalies de durée : ne pas activer le moteur avant validation des réservations et horaires'},
 {id:'alego-coban',name:'Alégo Bassin Nord',zone:'Nouvelle-Aquitaine',match:/alego|coban/i,sources:['https://transport.data.gouv.fr/resources/82155'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive et emprise à valider ; anomalies GTFS à contrôler ; TAD à vérifier'},
 {id:'baia-cobas',name:'Baïa Bassin Sud',zone:'Nouvelle-Aquitaine',match:/baia|cobas/i,sources:['https://transport.data.gouv.fr/resources/82319'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive et emprise à valider ; anomalies GTFS à contrôler ; TAD à vérifier'},
 {id:'cars-region-gironde',name:'Cars Régionaux 33',zone:'Nouvelle-Aquitaine',match:/cars.*(33|gironde)/i,sources:['https://transport.data.gouv.fr/resources/82338'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive et emprise à valider ; conditions TAD à vérifier'},
 {id:'respire-ile-de-re',name:'RespiRé',zone:'Nouvelle-Aquitaine',match:/respiré|respire/i,sources:['https://transport.data.gouv.fr/resources/8597'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Réseau saisonnier ; archive et trajets à valider ; GTFS-RT disponible mais non raccordé'},
 {id:'ariane-aunis',name:'Navette Ariane Aunis Atlantique',zone:'Nouvelle-Aquitaine',match:/ariane.*aunis|keolis_littoral/i,sources:['https://transport.data.gouv.fr/resources/83982'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive et emprise à valider ; TAD non renseigné dans le flux'},
 {id:'cars-region-charente-maritime',name:'Cars Régionaux 17',zone:'Nouvelle-Aquitaine',match:/cars.*(17|charente.maritime)/i,sources:['https://transport.data.gouv.fr/resources/82326'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive et emprise à valider ; exclure ferries ; contrôler durées nulles lignes 150/151/152/155'},
 {id:'trema-bressuire',name:'Tréma Bocage Bressuirais',zone:'Nouvelle-Aquitaine',match:/bressuir|trema.*agglo2b/i,sources:['GTFS officiel PAN 82363'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive, emprise et trajets à valider ; TAD à rechercher séparément'},
 {id:'tbus-thouars',name:"T'Bus Thouars",zone:'Nouvelle-Aquitaine',match:/thouars|t.?bus/i,sources:['GTFS officiel PAN 83533'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive, emprise et trajets à valider ; TAD non documenté dans le flux'},
 {id:'filbus-saint-maixent',name:'Fil Bus Saint-Maixentais',zone:'Nouvelle-Aquitaine',match:/fil\s*bus|saint.maixent/i,sources:['GTFS officiel PAN 84279','https://transport.data.gouv.fr/datasets/fil-bus-saint-maixentais'],fare:'Gratuit (0 €), confirmé par la collectivité',fareOk:true,recorded:[],note:'Archive et trajets à valider ; tarif moteur à intégrer'},
 {id:'pybus-parthenay',name:'Pybus Parthenay',zone:'Nouvelle-Aquitaine',match:/pybus|parthenay/i,sources:['GTFS officiel PAN (ressource 82619)'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive, emprise et trajets à valider'},
 {id:'na-niortais',name:'Tanlib (Niortais)',zone:'Nouvelle-Aquitaine',match:/tanlib|niortais/i,sources:['GTFS officiel CA du Niortais'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Fournisseur existant ; trajets et TAD à valider'},
 {id:'cars-region-deux-sevres',name:'Cars Régionaux 79 - Deux Sèvres',zone:'Nouvelle-Aquitaine',match:/cars r[ée]gionaux 79|cars.*deux.s[èe]vres/i,sources:['GTFS officiel PAN (ressource 82334)'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive, emprise et trajets à valider ; TAD et anomalies horaires à vérifier'},
 {id:'vitalis-poitiers',name:'Vitalis (Grand Poitiers)',zone:'Nouvelle-Aquitaine',match:/vitalis|grand poitiers/i,sources:['GTFS officiel Vitalis','https://www.vitalis-poitiers.fr/services/transport-a-la-demande/'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Flex’e-bus : compte gratuit et réservation en ligne au moins 2 h avant ; avant 9h30 mardi-vendredi réserver la veille avant 17h ; lundi, samedi, dimanche réserver le vendredi avant 17h ; jour férié la veille avant 17h. Information 05 49 44 66 88. TAD non confirmé sans réservation.'},
 {id:'na-chatellerault',name:'Grand Châtellerault (bus)',zone:'Nouvelle-Aquitaine',match:/ch[aâ]tellerault/i,sources:['GTFS officiel Grand Châtellerault'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Fournisseur existant ; trajets à valider'},
 {id:'cars-region-vienne',name:'Cars Régionaux 86 - Vienne',zone:'Nouvelle-Aquitaine',match:/cars r[ée]gionaux 86|cars.*\bvienne\b/i,sources:['GTFS officiel PAN (ressource 82332)'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive, emprise et trajets à valider ; avertissements PAN'},
 {id:'na-grand-angouleme',name:'Möbius (Grand Angoulême)',zone:'Nouvelle-Aquitaine',match:/m[öo]bius|angoul[êe]me/i,sources:['GTFS officiel Möbius'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Fournisseur existant ; TAD et anomalies horaires à vérifier en réel'},
 {id:'na-grand-cognac',name:'Transcom (Grand Cognac)',zone:'Nouvelle-Aquitaine',match:/transcom|grand cognac/i,sources:['GTFS officiel Nouvelle-Aquitaine Mobilités'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Fournisseur existant ; TAD et trajets à vérifier en réel'},
 {id:'cars-region-charente',name:'Cars Régionaux 16 - Charente',zone:'Nouvelle-Aquitaine',match:/cars.*charente(?! maritime)|cars r[ée]gionaux 16/i,sources:['GTFS officiel PAN (ressource 82324)'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive, emprise et trajets à valider'},
 {id:'na-perigueux',name:'Périmouv (Grand Périgueux)',zone:'Nouvelle-Aquitaine',match:/p[ée]rimouv|p[ée]rigueux/i,sources:['GTFS officiel Grand Périgueux'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Fournisseur existant ; validation réelle à vérifier'},
 {id:'na-bergeracoise',name:'TUB (Bergerac)',zone:'Nouvelle-Aquitaine',match:/\btub\b|bergerac/i,sources:['GTFS officiel CA Bergeracoise'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Fournisseur existant ; validation réelle à vérifier'},
 {id:'cars-region-dordogne',name:'Cars Régionaux 24 - Dordogne',zone:'Nouvelle-Aquitaine',match:/cars.*dordogne|cars r[ée]gionaux 24/i,sources:['GTFS officiel PAN (ressource 82336)'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive, emprise et trajets à valider ; TAD à vérifier'},
 {id:'cars-region-haute-vienne',name:'Cars Régionaux 87 - Haute Vienne',zone:'Nouvelle-Aquitaine',match:/cars.*haute.vienne|cars r[ée]gionaux 87/i,sources:['GTFS officiel PAN (ressource 82340)'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive, emprise et trajets à valider ; avertissements horaires PAN'},
 {id:'cars-region-creuse',name:'Cars Régionaux 23 - Creuse',zone:'Nouvelle-Aquitaine',match:/cars.*creuse|cars r[ée]gionaux 23/i,sources:['GTFS officiel PAN (ressource 82330)'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Archive et emprise à valider ; anomalies horaires lignes 252 et 257'},
 {id:'cars-region-correze',name:'Cars Régionaux 19 - Corrèze',zone:'Nouvelle-Aquitaine',match:/cars.*corr[èe]ze|cars r[ée]gionaux 19/i,sources:['GTFS officiel PAN (ressource 82328)'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Source et fournisseur déclarés ; archive, emprise et trajets à valider'},
 {id:'agglobus-gueret',name:'Agglo Bus Grand Guéret',zone:'Nouvelle-Aquitaine',match:/gu[ée]ret/i,sources:['GTFS officiel PAN (ressource 79483)'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Collecteur et fournisseur enregistrés ; archive et trajets à valider'},
 // ---- AURA : réseaux urbains et interurbains
 {id:'sibra',name:'Sibra (Grand Annecy)',zone:'AURA',match:/^sibra\b/i,sources:['GTFS officiel Sibra'],fare:'Grille officielle 2,00 € (CGV 01/07/2026)',fareOk:true,recorded:['GTFS SIBRA du dépôt (data/sibra)']},
 {id:'tac',name:'TAC / Genevois français Mobilités (Annemasse, Saint-Julien, Archamps)',zone:'AURA',match:/^tac\b|genevois fran/i,sources:['GTFS officiel TAC (ajouté 13/11)'],fare:'Grille officielle 1,70 € (guide TAC, tarifs au 14/12/2025)',fareOk:true,recorded:['Flux officiel réel du 13/11/2026 (tâche serveur) : 496 courses lun. 16/11 ; recherche Annemasse → Saint-Julien et → Archamps OK']},
 {id:'synchro',name:'Synchro Bus (Chambéry)',zone:'AURA',match:/synchro/i,sources:['GTFS officiel Synchro (ajouté 13/11)'],fare:'Prix à confirmer (grille 2026 ambiguë) ; GTFS Fares si publiés',fareOk:false,recorded:['Flux officiel réel du 13/11/2026 : 1 146 courses lun. 16/11 ; recherche Chambéry → Le Bourget-du-Lac OK']},
 {id:'ondea',name:'Ondéa Grand Lac (Aix-les-Bains)',zone:'AURA',match:/^ond[ée]a/i,sources:['GTFS officiel Ondéa (ajouté 13/11)'],fare:'Grille officielle 1,70 € (01/07/2026), lignes ≥ 100 exclues',fareOk:true,recorded:['Flux officiel réel du 13/11/2026 : 501 courses lun. 16/11 ; recherche Aix → Le Bourget-du-Lac OK']},
 {id:'start',name:"Star't (Thonon)",zone:'AURA',match:/star.?t/i,sources:["GTFS officiel Star't (ajouté 13/11)"],fare:'Prix à confirmer (tarif par zones A/B) ; GTFS Fares si publiés',fareOk:false,recorded:['Flux officiel réel du 13/11/2026 : 746 courses lun. 16/11 ; recherche Thonon → Douvaine OK']},
 {id:'mreso-metro',name:'M réso — Métropole grenobloise',zone:'AURA',match:/m\s?r[ée]so/i,area:[45.0,5.6,45.26,5.8],sources:['Mobilités M (OTP)','GTFS officiel'],fare:'Grille officielle 2,00 € (01/09/2026)',fareOk:true,recorded:['Réponse Mobilités M 30/10/2026 (Grenoble–Crolles)']},
 {id:'mreso-gresivaudan',name:'M réso — Grésivaudan',zone:'AURA',match:/m\s?r[ée]so/i,area:[45.2,5.8,45.5,6.15],sources:['Mobilités M (OTP)','GTFS officiel'],fare:'Grille officielle 2,00 € (1,00 € intra-Grésivaudan non appliqué)',fareOk:true,recorded:['Réponse Mobilités M 30/10/2026 (ligne 80)']},
 {id:'mreso-voironnais',name:'M réso — Voironnais',zone:'AURA',match:/m\s?r[ée]so|voironnais/i,area:[45.24,5.4,45.5,5.68],sources:['Mobilités M (OTP)'],fare:'Grille officielle 2,00 € (1,30 € intra-Voironnais non appliqué)',fareOk:true,recorded:[]},
 // Confirmé le 14/11/2026 : flux GTFS officiel relayé (zone Part-Dieu/Bellecour/Perrache, scripts/build_regional_gtfs.py
 // filter_by_bounds) publie lui-même fare_attributes.txt/fare_rules.txt (Fares V1 SYTRAL). Testé en réel avec
 // transport-gtfs-fares.js sur les 76 lignes du flux filtré : 73/76 renvoient sans ambiguïté 2,10 € (fare_id
 // 1_1895382540, correspondance 60 min), cohérent avec le guide tarifaire officiel tcl.fr « 1 voyage, zones 1+2 »
 // (mai 2026). Les 3 lignes restantes (F1, F2, 7601) ont chacune deux tarifs officiels distincts dans le flux
 // (ambigu sans information supplémentaire) et renvoient donc intentionnellement « pas de prix » plutôt qu'un prix
 // fabriqué — aucune grille statique ajoutée pour ne pas écraser cette distinction déjà correcte.
 {id:'tcl',name:'TCL (Lyon)',zone:'AURA',match:/^tcl\b|sytral/i,sources:['GTFS officiel TCL filtré (relais serveur, build-regional-gtfs.yml)','Fares V1 embarqués dans ce GTFS (fare_attributes.txt/fare_rules.txt)'],fare:'Grille officielle 2,10 € confirmée (73/76 lignes ; 3 lignes ambiguës — F1/F2/7601 — sans prix par prudence)',fareOk:true,recorded:['build-regional-gtfs.yml du 13/11/2026 : 76 lignes, 475 arrêts, 4,58 Mo ; test direct transport-gtfs-fares.js du 14/11/2026 sur routes 31/125/108 → 2,10 € EUR']},
 {id:'jybus',name:"J'y bus (Rumilly)",zone:'AURA',match:/j.?y\s?bus/i,sources:['Extrait GTFS de l’agrégat Oùra (tâche serveur hebdomadaire)'],fare:'Grille officielle 1,00 € (règlement jybus.fr, ticket unité 1 h)',fareOk:true,recorded:['Extrait officiel Oùra du 13/11/2026 : 5 lignes, 144 courses lun. 16/11 ; recherche intra-Rumilly OK'],note:'Données uniquement dans l’agrégat régional Oùra (trop lourd) ; via TripGo (non vérifié)'},
 {id:'tam',name:'TAM (Ambérieu-en-Bugey)',zone:'AURA',match:/\btam\b|amb[ée]rieu/i,sources:['Extrait GTFS de l’agrégat Oùra (tâche serveur hebdomadaire)'],fare:'Grille officielle 1,10 € (fiche TAM 2026, philibert-transport.fr)',fareOk:true,recorded:['Extrait officiel Oùra du 13/11/2026 : 4 lignes, 91 courses lun. 16/11 ; recherche intra-Ambérieu OK'],note:'Données uniquement dans l’agrégat régional Oùra ; via TripGo (non vérifié)'},
 {id:'cars-74',name:'Cars Région Haute-Savoie (dont Y51)',zone:'AURA',match:/haute-savoie|^[^ ]*\s?y\d{2}\b/i,sources:['GTFS officiel Oùra Haute-Savoie'],fare:'Y51 : grille officielle par zones ; autres lignes à confirmer',fareOk:true,recorded:['Grille Y51 et périmètre du 31/10/2026']},
 {id:'cars-01',name:'Cars Région Ain',zone:'AURA',match:/r[ée]gion ain\b|\bain\b/i,sources:['GTFS officiel Oùra Ain'],fare:'2,30 € (grille officielle du 01/03/2026, sauf parcours dérogatoires)',fareOk:true,recorded:['Grille officielle transportsdelain.fr du 01/03/2026, intégrée dans transport-fare-grids.js']},
 // Confirmé le 13/11/2026 : grille zonale officielle complète sur carsisere.auvergnerhonealpes.fr/en/titres-et-tarifs/75/les-tarifs-/14
 // (Titre 1 trajet, standard : 1 zone 4,10 € … 6 zones 12,10 €). Toujours non appliqué : aucune donnée de zone
 // par arrêt disponible dans le pipeline pour déterminer combien de zones un trajet donné traverse.
 {id:'cars-38',name:'Cars Région Isère',zone:'AURA',match:/is[èe]re/i,sources:['Extrait GTFS de l’agrégat Oùra (tâche serveur hebdomadaire)'],fare:'Zonal confirmé (4,10 € à 12,10 €, zones par arrêt toujours indisponibles)',fareOk:false,recorded:['Extrait officiel Oùra du 13/11/2026 : 502 lignes, 2 163 courses lun. 16/11 ; recherche Grenoble → Voiron OK (17 trajets)'],note:'Couverture partielle via GTFS officiel Oùra ; autres lignes à vérifier'},
 // Confirmé le 13/11/2026 : PAS un tarif réseau unique comme l'Ain. Plusieurs fiches officielles datées
 // (altibus.com / cars-region-savoie.fr) montrent des tarifs différents par ligne touristique/TAD :
 // S80 3,00 € l'aller (+18 ans), S66/S32/S33/S40/S41 12,50 €/8,90 € (+26/-26 ans), S70 8,50 €/6,10 €. Pas de
 // tarif unique applicable à toutes les lignes « Cars Région Savoie » sans savoir laquelle est concernée.
 {id:'cars-73',name:'Cars Région Savoie',zone:'AURA',match:/^(?!.*haute).*savoie/i,sources:['Extrait GTFS de l’agrégat Oùra (tâche serveur hebdomadaire)'],fare:'Par ligne (3 € à 12,50 €), pas de tarif réseau unique',fareOk:false,recorded:['Extrait officiel Oùra du 13/11/2026 : 8 lignes, 63 courses lun. 16/11 ; aucun trajet Chambéry → Albertville (corridor non desservi par ces lignes)'],note:'Via TripGo (non vérifié)'},
 {id:'ter',name:'TER Auvergne-Rhône-Alpes / SNCF',zone:'AURA',match:/^sncf(?!\s+l[1-6]\b)|\bter\b/i,sources:['SNCF GTFS (fichiers quotidiens du dépôt)'],fare:'Prix dynamique : pas de source autorisée gratuite',fareOk:false,recorded:['Annecy–Grenoble 02/11/2026']},
 {id:'longue',name:'FlixBus / BlaBlaCar Bus',zone:'AURA',match:/flixbus|blablacar/i,sources:['TripGo (si clé)','BlaBlaCar temps réel (relais)'],fare:'Prix dynamique : à confirmer (billet TripGo repris s’il est transmis)',fareOk:false,recorded:['TripGo Annecy–Grenoble 31/10/2026']},
 // Ajoutés le 15/11/2026 (soir) : confirmés par le sondage PAN (docs/sources-tarifs/pan-aura-jeux.txt), absents de
 // l'agrégat Oùra, câblés dans transport-mission-hub.js (localNetworks) et scripts/build_regional_gtfs.py
 // (FILTERED_MIRROR). Citéa testé réellement contre le flux officiel avant d'être câblé ; STAS et T2C non
 // joignables depuis ce poste de développement, bbox provisoire (cœur urbain estimé) câblée à l'aveugle.
 // Confirmé le 15/11/2026 (21 h 20) par le premier passage réel de build-regional-gtfs.yml (run 43757097623,
 // commit eb23735) : les trois archives se téléchargent, se valident et couvrent bien des courses réelles
 // (scripts/verifier-moteurs-regionaux.cjs : 30 trajets chacun) — les bbox provisoires STAS/T2C n'ont pas eu
 // besoin d'être resserrées.
 {id:'citea',name:'Citéa (Valence Romans Mobilités)',zone:'AURA',match:/cit[ée]a|valence romans/i,sources:['GTFS officiel Citéa, bbox filtrée (build-regional-gtfs.yml)'],fare:'Prix à confirmer (fare_attributes absent du flux)',fareOk:false,recorded:['build-regional-gtfs.yml du 15/11/2026 (run 43757097623) : 286 lignes, 17 672 courses, 2 208 arrêts, 4,58 Mo ; vérifié réel (scripts/verifier-moteurs-regionaux.cjs) : 30 trajets']},
 {id:'stas',name:'STAS (Saint-Étienne Métropole)',zone:'AURA',match:/\bstas\b|saint-[ée]tienne m[ée]tropole/i,sources:['GTFS officiel STAS (build-regional-gtfs.yml)'],fare:'Prix à confirmer',fareOk:false,recorded:['build-regional-gtfs.yml du 15/11/2026 (run 43757097623) : 53 lignes, 23 461 courses, 1 067 arrêts, 2,98 Mo ; bbox provisoire confirmée correcte ; vérifié réel : 30 trajets']},
 {id:'t2c',name:'T2C (Clermont Auvergne Métropole)',zone:'AURA',match:/\bt2c\b|clermont auvergne m[ée]tropole/i,sources:['GTFS officiel T2C/SMTC (build-regional-gtfs.yml)'],fare:'Prix à confirmer',fareOk:false,recorded:['build-regional-gtfs.yml du 15/11/2026 (run 43757097623) : 46 lignes, 5 589 courses, 1 694 arrêts, 1,40 Mo ; bbox provisoire confirmée correcte ; vérifié réel : 30 trajets']},
 // ---- Suisse
 {id:'cff',name:'CFF / trains suisses',zone:'Suisse',match:/sbb|cff|^ir\b|^re\b|^s\d/i,sources:['transport.opendata.ch'],fare:'Prix à confirmer (pas de prix dans l’API)',fareOk:false,recorded:[],note:'Format vérifié sur la documentation officielle uniquement'},
 // Confirmé le 13/11/2026 : page officielle en vigueur tpg.ch/en/ticket-fares, grille datée unireso (dès le
 // 15/12/2024) et document officiel ge.ch concordent toutes sur Billet Zone 10, 60 min, plein tarif 2e classe :
 // 3.00 CHF. Toujours NON intégré à fareFor() : transport.opendata.ch ne transmet aucune zone tarifaire par
 // arrêt, donc impossible de distinguer un trajet intra-zone 10 (3.00 CHF) d'un trajet transfrontalier vers la
 // zone 210/230 (tarif Léman Pass, plus élevé, actuellement désactivé — cf. LEMAN_PASS_ACTIVE dans
 // transport-fare-grids.js) sans risquer d'afficher un prix trop bas sur ces derniers.
 {id:'tpg',name:'TPG (Genève, zone 10)',zone:'Suisse',match:/tpg|transports publics genevois/i,sources:['transport.opendata.ch'],fare:'3,00 CHF zone 10, appliqué uniquement aux couples d’arrêts reconnus',fareOk:true,recorded:[]},
 // ---- Transfrontalier
 {id:'lex',name:'Léman Express',zone:'Transfrontalier',match:/^sl\s?\d|l[ée]man express|^sncf\s+l[1-6]\b/i,sources:['transport.opendata.ch','SNCF GTFS'],fare:'4,90 € Léman Pass 10+210 sur trains Annemasse ↔ gares genevoises reconnues ; autres parcours à confirmer',fareOk:true,recorded:[]},
 {id:'tpg-fr',name:'TPG lignes transfrontalières',zone:'Transfrontalier',match:/tpg/i,sources:['transport.opendata.ch'],fare:'Léman Pass : prix à confirmer',fareOk:false,recorded:[]},
 {id:'lemanpass',name:'Léman Pass (tarif)',zone:'Transfrontalier',match:/$^/,sources:[],fare:'Grilles partielles intégrées : 10+210 à 4,90 € et ligne 272 par arrêts reconnus ; autres zones à confirmer',fareOk:true,recorded:[],tariffOnly:true},
 // ---- Transports à la demande (réservation)
 {id:'flexi',name:'Flexi (Synchro, Chambéry)',zone:'TAD',match:/flexi/i,sources:[],fare:'Même tarif que le bus Synchro',fareOk:false,recorded:[],reservation:'Réservation obligatoire (téléphone, appli, site)'},
 {id:'mobea',name:'Mobéa (Ondéa, Grand Lac)',zone:'TAD',match:/mob[ée]a/i,sources:[],fare:'Tarif Ondéa',fareOk:false,recorded:[],reservation:'Réservation obligatoire'},
 {id:'tpgflex',name:'TPG Flex',zone:'TAD',match:/tpg flex/i,sources:[],fare:'Prix à confirmer',fareOk:false,recorded:[],reservation:'Réservation obligatoire'},
 // 24/12/2026 : audit PAN AURA (petits réseaux + TAD), suite demande « trouver tous les transports de AURA ».
 {id:'corus',name:'CORUS (Ouest Rhodanien, Tarare)',zone:'TAD',match:/corus/i,sources:['https://www.ouestrhodanien.fr/transport-a-la-demande/'],fare:'Prix à confirmer',fareOk:false,recorded:[],reservation:'Réservation obligatoire (inscription préalable), 04 74 05 06 60'},
 {id:'resalib',name:'RésaLib (Villefranche Beaujolais Saône)',zone:'TAD',match:/r[ée]salib/i,sources:['https://www.buslibellule.com/resalib/'],fare:'Prix à confirmer',fareOk:false,recorded:[],reservation:'Réservation obligatoire, 0 800 350 380'},
 // Repérés sur transport.data.gouv.fr mais NON câblés : source actuellement invalide (0 % disponibilité /
 // aucune ressource GTFS en cours de validité) à la date de vérification ci-dessous — à ressurveiller.
 {id:'aravis-bus',name:'Aravis Bus (Ain/Haute-Savoie, saisonnier)',zone:'AURA',match:/aravis/i,sources:['https://transport.data.gouv.fr/datasets/reseau-urbain-aravis-bus'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Réseau hivernal CC Vallées de Thônes ; aucune ressource GTFS valide au 24/12/2026 (été 2026 et hiver 2025/26 tous deux périmés, hiver 2026/27 non publié) ; ne pas activer sans flux valide'},
 {id:'libellule-urbain',name:'Libellule (CA Villefranche Beaujolais Saône, lignes régulières)',zone:'AURA',match:/libellule(?!.*r[ée]salib)/i,sources:['https://transport.data.gouv.fr/resources/80650'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Ressource GTFS à 0 % de disponibilité au 24/12/2026 ; source cassée côté producteur, ne pas activer sans confirmation de reprise'},
 {id:'tad-velay',name:'TAD réseau Mobilité en Velay (CA du Puy-en-Velay)',zone:'AURA',match:/tad.*velay/i,sources:['https://transport.data.gouv.fr/datasets/commune/43187'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Jeu GTFS distinct du réseau urbain Velay (créé 13/03/2026) ; disponibilité non confirmée (miroir externe mobilitydatabase.org signale un échec de téléchargement) ; à vérifier directement sur le flux avant câblage'},
 // 24/12/2026 : escargot élargi au-delà d'AURA/BFC (confirmés complets via recoupement avec le catalogue
 // Mobility Database, github.com/MobilityData/mobility-database-catalogs) — sondage Nouvelle-Aquitaine/PACA.
 {id:'carabus-royan',name:"Cara'bus (Royan Atlantique)",zone:'Nouvelle-Aquitaine',match:/cara.?bus/i,sources:['https://transport.data.gouv.fr/resources/82361'],fare:'Prix à confirmer',fareOk:false,recorded:['Ressource PAN 82361 : valide 24/08/2026→06/07/2027, 100 % de disponibilité constatée le 24/12/2026'],note:'Réseau urbain CA Royan Atlantique'},
 {id:'amp-referentiel',name:'Métropole Aix-Marseille-Provence (référentiel complet)',zone:'PACA',match:/\bamp\b|aix.?marseille.?provence/i,sources:['https://transport.data.gouv.fr/datasets/reseaux-de-transports-en-commun-de-la-metropole-daix-marseille-provence-et-des-bouches-du-rhone'],fare:'Prix à confirmer',fareOk:false,recorded:['Ressource PAN 81969 : valide 19/12/2026→08/07/2027, 100 % de disponibilité constatée le 24/12/2026'],note:'Flux fédéré choisi (plutôt que réseau par réseau) : ajoute Ciotabus, Marcoulines, lebateau (Frioul), Bus des Cigales, Côte Bleue, Cassis-Carnoux-Roquefort, Bus des Collines, CPA… RTM Marseille et Aix en Bus restent câblés séparément (déjà en place), recouvrement partiel sans impact fonctionnel'},
 {id:'rbus-rochefort',name:"R'bus (CA Rochefort Océan)",zone:'Nouvelle-Aquitaine',match:/\br.?bus\b/i,sources:['https://transport.data.gouv.fr/resources/82367'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Repéré, NON câblé : ressource PAN 82367 valide seulement jusqu\'au 31/12/2026 (reconduction non confirmée) ; à revérifier avant activation'},
 // Centre-Val de Loire vérifié complet (réseau par réseau sur transport.data.gouv.fr/datasets/region/24) :
 // TAO, Filibus, Azalys, Horizon, Move, Amelys, Bus Amboise, Issoudun Gratuit, Nosbus, Le Vib', CVL Mobilité,
 // Rémi interurbain, TIG déjà tous câblés. Seul trou repéré :
 {id:'tad-tao-orleans',name:'TAD zonal réseau TAO Orléans',zone:'Centre-Val de Loire',match:/tad.*tao|tao.*tad/i,sources:['https://transport.data.gouv.fr/datasets/description-de-loffre-tad-tao-gtfs-flex-orleans-metropole'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Repéré, NON câblé : dernière ressource GTFS-Flex périmée depuis le 30/06/2026, aucune reconduction visible au 24/12/2026 ; ne pas activer sans flux valide'},
 // Grand Est vérifié complet (CTS, Fluo, REZO, Neobus, T'MM, Transavold, TCAT Troyes, Stan Nancy, Metz déjà câblés).
 // Normandie vérifiée complète (Bmob = ancien nom, déjà câblé sous I'Bus Bernay ; Hobus, Néva, Cap Cotentin, SEMO OK).
 // Pays de la Loire quasi complet (Aléop, Irigo, Naolib, Impulsyon, LILA, Choletbus, May'bus déjà câblés). Seul trou :
 {id:'yeu-continent',name:'Réseau maritime Yeu-Continent (bac Île d’Yeu / Fromentine)',zone:'Pays de la Loire',match:/yeu.?continent|[iî]le.?d.?yeu/i,sources:['https://transport.data.gouv.fr/datasets/arrets-horaires-et-circuit-de-la-lignes-yeu-continent-gtfs'],fare:'Prix à confirmer',fareOk:false,recorded:[],note:'Liaison maritime 1 ligne/2 arrêts, pertinence convoyage limitée ; ressource autonome valide seulement jusqu’au 31/12/2026 (le flux Aléop régional combiné la couvre jusqu’en 12/2027) ; non câblé'},
 // 24/12/2026 : réconciliation des annotations « NON branché » de carte-transports.html (data/gtfs/manifest.json
 // vs transport-mission-hub.js). Sur 118 fichiers GTFS présents mais absents du hub, 117 se sont révélés être des
 // doublons déjà câblés sous un autre identifiant/nom de fichier (republications PAN sous un titre générique :
 // ex. reseau-urbain-du-grand-albigeois.zip = LibéA Albi déjà câblé, reseau-urbain-sarlat-bus.zip = sarlat-bus.zip
 // déjà câblé, masque.zip = TCAT Troyes déjà câblé sous un nom d'agence interne "MASQUE", etc. — vérifié par
 // recoupement nom de marque + recouvrement d'emprise géographique). Seul ajout réel : TAD réseau Tiva (voir
 // transport-mission-hub.js, complément zonal du réseau TIVA déjà câblé, données valides jusqu'au 31/08/2029).
 // Ces doublons restent dans data/gtfs/ (fichiers inutilisés) et continueront d'apparaître comme « NON branché »
 // sur la carte tant qu'ils n'auront pas été nettoyés ou reliés aux entrées existantes — ce n'est pas un trou de
 // couverture réel. Laurent a demandé leur suppression (24/12/2026) ; la suppression en masse a été bloquée par
 // un contrôle de sécurité automatique côté outils, à relancer manuellement si besoin.
 // Bretagne vérifiée complète (Bibus, BreizhGo, SURF déjà câblés). Hauts-de-France vérifiée complète (Amiens,
 // Saint-Omer, DK'Bus Dunkerque, ilévia Lille, Marinéo, PASTEL, Région HdF déjà câblés). Île-de-France déjà
 // couverte en profondeur (centaines d'entrées idfm-* ligne par ligne + SNCF Transilien/RER distinct). Seul trou
 // mineur repéré : réseau urbain Titus (Rosny-sous-Bois), 2 lignes/41 arrêts.
 {id:'titus-rosny',name:'Réseau urbain Titus (Rosny-sous-Bois)',zone:'Île-de-France',match:/\btitus\b/i,sources:['https://transport.data.gouv.fr/datasets/region/6?q=GTFS'],fare:'Tarification IDFM standard',fareOk:false,recorded:[],note:'Petit réseau communal (2 lignes, 41 arrêts) ; dernier instantané GTFS statique catalogué daté (2024), GTFS-RT toujours suivi en 2026 ; validité exacte à reconfirmer sur PAN avant câblage'},
 {id:'tad-reseau-tiva',name:'TAD réseau Tiva (zone élargie, Intercom de la Vire au Noireau)',zone:'Normandie',match:/tad.*tiva|tiva.*tad/i,sources:['https://www.data.gouv.fr/api/1/datasets/r/f3b71a3c-85fd-48c3-a3f0-30b988a4e64b'],fare:'Prix à confirmer',fareOk:false,recorded:['Données réelles jusqu’au 31/08/2029'],note:'Complément TAD zonal du réseau urbain TIVA déjà câblé (normandie-tiva) ; câblé séparément'},
 // 24/12/2026 : vérification nationale de bout en bout (docs/VERIFICATION-RESEAUX.md, scripts/verifier-reseaux.cjs)
 // demandée par Laurent — 1743/1776 contrôles OK, 19 calendriers expirés, 14 échecs. Décâblé ci-dessous :
 {id:'u-vagabondu',name:'U Vagabondu (Communauté de communes Spelunca-Liamone, Corse)',zone:'Corse',match:/vagabondu/i,sources:['https://transport.data.gouv.fr/datasets/u-vagabondu'],fare:'Prix à confirmer',fareOk:false,recorded:['Échec confirmé côté producteur (Transitland) : "required file \'trips.txt\' not present or could not be read" ; validité déclarée expirée depuis le 30/09/2026'],note:'Retiré de transport-mission-hub.js le 24/12/2026 (pointait vers un fichier jamais produit) ; à rebrancher si le producteur republie un flux valide'},
 {id:'proximiti-bonneville',name:'Proxim iTi Bonneville – La Roche',zone:'Haute-Savoie',match:/proxim.?iti/i,sources:['https://transport.data.gouv.fr/datasets/offre-de-transport-du-reseau-proxim-iti-gtfs'],fare:'Prix à confirmer',fareOk:false,recorded:['0/317 courses actives sur 21 jours (calendar_dates.txt du mirroir : seulement 2 dates, placeholders en 2027) ; transport.data.gouv.fr affiche "Availability 0%" pour ce jeu de données au 24/12/2026'],note:'Retiré de transport-mission-hub.js le 24/12/2026 (flux producteur cassé, confirmé par deux sources indépendantes) ; à rebrancher si le producteur republie un flux valide'},
 // 24/12/2026 : relance manuelle de pan-static-reimport.yml (vérification nationale demandée par Laurent) — 5 nouveaux
 // flux PAN importés. Vérification bbox/stops.txt : 4 doublons confirmés d'un réseau déjà câblé (republication PAN sous
 // intitulé générique « Réseau urbain … ») ; 1 réseau réellement nouveau câblé (navettes-pornic).
 {id:'reseau-urbain-tcvo',name:'« Réseau urbain TCVO » (import PAN générique)',zone:'PACA',match:/reseau-urbain-tcvo/i,sources:['https://www.data.gouv.fr/api/1/datasets/r/d6c75600-f730-421e-93df-74a143d3e723'],fare:'n/a',fareOk:false,recorded:[],note:'Doublon confirmé (bbox identique) du réseau déjà câblé tcvo_orange ; fichier non supprimé (suppression des doublons bloquée par le contrôle de sécurité le 24/12/2026, cf. suivi plus haut)'},
 {id:'telepherique-du-mont-faron',name:'« Téléphérique du Mont Faron » (import PAN générique)',zone:'PACA',match:/mont-faron/i,sources:['https://www.data.gouv.fr/api/1/datasets/r/9bba0b17-2863-4ee1-a38a-c7a445f820d1'],fare:'n/a',fareOk:false,recorded:[],note:'Doublon confirmé (bbox identique au mètre près) du réseau déjà câblé mistral-telepherique-faron ; fichier non supprimé (même blocage)'},
 {id:'reseau-urbain-pastel',name:'« Réseau urbain Pastel » (import PAN générique)',zone:'Hauts-de-France',match:/reseau-urbain-pastel/i,sources:['https://www.data.gouv.fr/api/1/datasets/r/42e3ea9d-251e-47c1-988d-f7227f0e2d0f'],fare:'n/a',fareOk:false,recorded:[],note:'Doublon confirmé (bbox contenu) du réseau déjà câblé pastel_saint_quentin ; fichier non supprimé (même blocage)'},
 {id:'reseau-urbain-fil-bus',name:'« Réseau urbain Fil Bus » (import PAN générique)',zone:'Nouvelle-Aquitaine',match:/reseau-urbain-fil-bus/i,sources:['https://transport.data.gouv.fr/resources/84279/download'],fare:'n/a',fareOk:false,recorded:[],note:'Doublon confirmé (bbox contenu) du réseau déjà câblé filbus_saint_maixent ; fichier non supprimé (même blocage)'},
 {id:'navettes-pornic',name:'Navettes Pornic (Pornic Agglo Pays de Retz)',zone:'Pays de la Loire',match:/navettes?-pornic/i,sources:['https://transport.data.gouv.fr/resources/84353/download'],fare:'Prix à confirmer',fareOk:false,recorded:['Calendrier validé jusqu\'au 02/07/2027'],note:'Navette saisonnière littorale (2 lignes, 37 arrêts, Sainte-Marie-sur-Mer ↔ Le Clion-sur-Mer) ; réseau réellement nouveau, câblé dans transport-mission-hub.js'}
];
// Axes de test (points de gare ou de centre-ville, pas des adresses de mission).
const AXES=[
 {id:'annecy-geneve',name:'Annecy → Genève',from:{lat:45.9017,lon:6.1219,name:'Annecy gare'},to:{lat:46.2102,lon:6.1424,name:'Genève Cornavin'},expect:['ter','lex','cff','longue']},
 {id:'annemasse-stjulien',name:'Annemasse → Saint-Julien-en-Genevois',from:{lat:46.1993,lon:6.2366,name:'Annemasse gare'},to:{lat:46.1446,lon:6.0812,name:'Saint-Julien gare'},expect:['tac','lex','tpg-fr']},
 // Vérifié le 13/11/2026 (horaires officiels « ligne 103 », fichiers OùRA/Transports de l'Ain, et page
 // intermodalité SNCF de la gare d'Ambérieu) : la seule desserte directe Ambérieu → Lyon est le TER
 // (Lyon–Genève). La « ligne 103 » affichée en gare comme « Cars interurbains » n'est PAS un car direct
 // jusqu'à Lyon : c'est la navette OùRA Lagnieu ↔ Ambérieu-en-Bugey, combinée commercialement avec le TER
 // pour le trajet restant (« Lagnieu → Ambérieu → Lyon : car + train ») — les lignes Cars Région Ain (A0x)
 // desservent toutes le seul département de l'Ain et s'arrêtent à Ambérieu/Lagnieu/Bourg-en-Bresse, sans
 // continuer jusqu'à Lyon. TCL (réseau urbain lyonnais) ne dessert pas non plus Ambérieu : sa propre ligne
 // 103 est une ligne de banlieue ouest de Lyon (Gorge de Loup ↔ Dardilly ↔ Limonest), sans lien avec l'Ain.
 // Confirmé par le diagnostic réel serveur (appGtfsChoice « Cars Région Ain » mais 0 course réelle trouvée).
 {id:'amberieu-lyon',name:'Ambérieu-en-Bugey → Lyon Part-Dieu',from:{lat:45.9583,lon:5.3577,name:'Ambérieu gare'},to:{lat:45.7606,lon:4.8593,name:'Lyon Part-Dieu'},expect:['ter']},
 {id:'chambery-aix',name:'Chambéry → Aix-les-Bains',from:{lat:45.5711,lon:5.9196,name:'Chambéry gare'},to:{lat:45.6880,lon:5.9093,name:'Aix-les-Bains gare'},expect:['ter','synchro','ondea']},
 {id:'grenoble-crolles',name:'Grenoble → Crolles',from:{lat:45.1914,lon:5.7143,name:'Grenoble gare'},to:{lat:45.28364,lon:5.88224,name:'Crolles'},expect:['mreso-metro','mreso-gresivaudan']},
 // Vérifié sur le GTFS réel (data/gtfs/jybus-rumilly.zip) le 13/11/2026 : les deux lignes interurbaines J'y bus
 // (J4 Gare Rumilly ↔ Chavanod Stade, J5 Gare Rumilly ↔ Lycée de Poisy) s'arrêtent à 6,095° de longitude au
 // plus loin, avant Annecy (6,122°) — J'y bus n'exploite pas cette liaison. Cars Région Haute-Savoie est bien
 // interrogé (appGtfsChoice réel) mais n'y a aucune course réelle ; Sibra dessert déjà cet axe en direct
 // (ligne 42, tarif officiel 2,00 €) et apparaît dans les résultats réels.
 {id:'rumilly-annecy',name:'Rumilly → Annecy',from:{lat:45.8650,lon:5.9437,name:'Rumilly gare'},to:{lat:45.9017,lon:6.1219,name:'Annecy gare'},expect:['ter','sibra']},
 {id:'thonon-geneve',name:'Thonon-les-Bains → Genève',from:{lat:46.3704,lon:6.4818,name:'Thonon gare'},to:{lat:46.2102,lon:6.1424,name:'Genève Cornavin'},expect:['lex','tpg-fr']},
 // Vérifié en réel le 13/11/2026 (trace des legs bruts) : les trajets trouvés sur ce corridor utilisent les
 // lignes T40/T41/T50/T51/T55 (Cars Région Isère) avec correspondance à St-Laurent-du-Pont ou Moirans — ce
 // sont des lignes « Cars Région », confirmées par les avis de perturbation officiels itinisere.fr (« Coach
 // T41 VOIRON-CHAMBERY Cars Région », « Coach T40 ST PIERRE DE CHARTREUSE-GRENOBLE Cars Région »), pas le
 // réseau urbain M réso Voironnais. Ce dernier dessert réellement le Voironnais local (cf. l'axe
 // voiron-voreppe, où il est bien détecté) mais n'exploite pas de ligne directe Voiron → Grenoble.
 {id:'voiron-grenoble',name:'Voiron → Grenoble',from:{lat:45.3643,lon:5.5916,name:'Voiron gare'},to:{lat:45.1914,lon:5.7143,name:'Grenoble gare'},expect:['cars-38','ter']}
];
// Indicateurs par réseau (livraison 9) : horaires, niveau de tarif, dernier contrôle documentaire, blocage et prochaine action.
// horaires : 'enregistrés' (réponse réelle testée) | 'source branchée' | 'indisponibles' ; tarif : 'vérifiés' | 'partiels' | 'manquants'.
const DETAILS={
 'ge_cmonbus':{horaires:'Moteur testé sur archive GTFS : 91 trajets le 03/12, 44 trajets le 05/12, aucune paire sélectionnée le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'ge_tcat':{horaires:'Moteur testé sur archive GTFS : 69 trajets le 03/12, 364 trajets le 05/12, 143 trajets le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'jvmalin-amelys-montargis':{horaires:'Moteur testé sur archive GTFS : 171 trajets le 03/12, 127 trajets le 05/12, aucune paire sélectionnée le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'jvmalin-remi-45':{horaires:'Moteur testé sur archive GTFS : 3 trajets le 03/12, 3 trajets le 05/12, 3 trajets le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'jvmalin-remi-18':{horaires:'Moteur testé sur archive GTFS : 6 trajets le 03/12, 3 trajets le 05/12, aucune paire sélectionnée le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'jvmalin-agglobus-bourges':{horaires:'Moteur testé sur archive GTFS : 3 trajets le 03/12, 393 trajets le 05/12, 47 trajets le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'mobivie':{horaires:'Moteur testé sur archive GTFS : 167 trajets le 03/12, 104 trajets le 05/12, 20 trajets le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'aleo':{horaires:'Moteur testé sur archive GTFS : 246 trajets le 03/12, 98 trajets le 05/12, aucune paire sélectionnée le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'maelis':{horaires:'Moteur testé sur archive GTFS : 266 trajets le 03/12, 81 trajets le 05/12, 11 trajets le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'cars_allier':{horaires:'Moteur testé sur archive GTFS : 4 trajets le 03/12, 1 trajets le 05/12, 1 trajets le 06/12/2026 (CI 46900168044)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone les axes utiles, les tarifs et les conditions de réservation'},
 'mobigo_bfc_jura':{horaires:'Moteur testé sur archive officielle : 5 trajets le 03/12, 3 le 05/12, 3 le 06/12/2026 (CI 46899556323)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone, puis les tarifs et conditions de réservation'},
 'mobigo_bfc_doubs':{horaires:'Moteur testé sur archive officielle : 17 trajets le 03/12, 8 le 05/12, 6 le 06/12/2026 (CI 46899556323)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone, puis les tarifs et conditions de réservation'},
 'mobigo_bfc_haute_saone':{horaires:'Moteur testé sur archive officielle : 2 trajets le 03/12, 4 le 05/12, 2 le 06/12/2026 (CI 46899556323)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone, puis les tarifs et conditions de réservation'},
 'mobigo_bfc_cote_d_or':{horaires:'Moteur testé sur archive officielle : 56 trajets le 03/12, 28 le 05/12, 1 le 06/12/2026 (CI 46899556323)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone, puis les tarifs et conditions de réservation'},
 'mobigo_bfc_yonne':{horaires:'Moteur testé sur archive officielle : 1 trajets le 03/12, 2 le 05/12, 1 le 06/12/2026 (CI 46899556323)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone, puis les tarifs et conditions de réservation'},
 'mobigo_bfc_nievre':{horaires:'Moteur testé sur archive officielle : 2 trajets le 03/12, 2 le 05/12, 2 le 06/12/2026 (CI 46899185426)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires',action:'Vérifier sur téléphone, puis les tarifs et conditions de réservation'},
 'sibra':{horaires:'enregistrés',tarif:'vérifiés',checked:'2026-11-13 · CGV Sibra 01/07/2026',blocage:'Aucun bloquant connu',action:'Lancer le diagnostic téléphone (axe Rumilly → Annecy)'},
 'tac':{horaires:'enregistrés',tarif:'vérifiés',checked:'2026-11-13 · guide des tarifs TAC (tarifs au 14/12/2025)',blocage:'Tram 17 (exploité par tpg, données suisses) non chiffré par cette grille ; 2,00 € à bord de la T1',action:'Diagnostic téléphone (Annemasse → Saint-Julien)'},
 'synchro':{horaires:'enregistrés',tarif:'vérifiés',checked:'2026-11-13 · délibération Grand Chambéry n° 080-25 C (10/04/2025, en vigueur depuis le 7/07/2025) ; aucune révision 2026 trouvée',blocage:'Montagne/combinés ski non chiffrés ; à revérifier si une grille « juillet 2026 » est publiée',action:'Surveiller une nouvelle délibération tarifaire 2026'},
 'ondea':{horaires:'enregistrés',tarif:'vérifiés',checked:'2026-11-13 · ondeagrandlac.fr (01/07/2026)',blocage:'Était évincé par Cars Région Savoie sur Chambéry → Aix (un seul partenaire retenu) ; corrigé le 13/11/2026 (Synchro + Ondéa, convention d’extension de la ligne A du 7/07/2025)',action:'Diagnostic téléphone (Chambéry → Aix) pour confirmer en réel'},
 'start':{horaires:'enregistrés',tarif:'manquants',checked:'2026-11-13 · star-t.fr (2025)',blocage:'Zones connues (liste officielle des communes A/B, star-t.fr) mais prix 2026 non confirmé (1,20 € / 2,20 € sur des pages de 2022–2025) ; arrêts GTFS sans commune ; était évincé sur Thonon → Genève par Cars Région Ain puis par TAC Annemasse (enveloppes larges) — corrigé le 13/11/2026 (le moteur préfère désormais le réseau qui couvre le départ)',action:'Confirmer la grille 2026 ; associer chaque arrêt à sa commune ; diagnostic Thonon → Genève'},
 'mreso-metro':{horaires:'enregistrés',tarif:'vérifiés',checked:'2026-11-13 · reso-m.fr (01/09/2026)',blocage:'Aucun bloquant connu',action:'Diagnostic téléphone (Grenoble → Crolles)'},
 'mreso-gresivaudan':{horaires:'enregistrés',tarif:'partiels',checked:'2026-11-13 · reso-m.fr (01/09/2026)',blocage:'Tarif intra-Grésivaudan 1,00 € non appliqué (périmètre des arrêts inconnu) : 2,00 € affiché',action:'Ajouter la liste des communes du Grésivaudan'},
 'mreso-voironnais':{horaires:'source branchée',tarif:'partiels',checked:'2026-11-13 · reso-m.fr (01/10/2026)',blocage:'Tarif intra-Voironnais 1,30 € non appliqué : 2,00 € affiché ; attente Voiron → Grenoble retirée le 13/11/2026 (ligne réellement exploitée par Cars Région Isère T40/T41, pas le réseau urbain Voironnais)',action:'Liste des communes du Voironnais pour le tarif intra'},
 // Relais serveur ajouté et confirmé en réel le 13/11/2026 (soir) : scripts/build_regional_gtfs.py
 // réduit le flux officiel (~654 lignes, ~14 Mo brut) via un filtre géographique (filter_by_bounds).
 // Premier essai (bbox large) : ÉCHEC, 19,96 Mo (> 12 Mo). Bbox resserrée au triangle Part-Dieu/
 // Bellecour/Perrache : second essai réussi, data/gtfs/tcl-lyon.zip publié (4,58 Mo, 76 lignes,
 // 475 arrêts, tarifs fare_attributes/fare_rules inclus). Flux chargeable par l'application (même
 // origine, pas de blocage CORS). Horaires maintenant disponibles.
 // 14/11/2026 (11 h) : le tarif GTFS n'atteignait PAS les fiches mission (axe lyon-intra : 70 trajets, 0 tarifé) ;
 // corrigé par attachGTFSFares dans transport-mission-hub.js → 65/70 tarifés 2,10 € au diagnostic réel suivant.
 // 14/11/2026 : tarifs confirmés au niveau du module — transport-gtfs-fares.js (mécanisme
 // GTFS Fares V1 déjà existant pour tout réseau publiant fare_attributes.txt/fare_rules.txt) lit déjà
 // ce flux. Test direct (extractGTFS + buildIndex + CPGTFSFares.legFare sur data/gtfs/tcl-lyon.zip) :
 // routes 31/125/108 → 2,10 € EUR, correspondance 60 min (fare_id 1_1895382540), conforme au guide
 // tarifaire officiel tcl.fr « 1 voyage, zones 1+2 » (TCL_Campagne_Unification_Guide_Tarifaire_Mai2026).
 // 73/76 lignes du flux filtré renvoient ce prix sans ambiguïté. Les 3 restantes (F1, F2, 7601) ont
 // chacune 2 fare_id officiels différents dans le flux → pas de prix renvoyé, par prudence (comportement
 // correct, pas un bug). Aucune entrée statique ajoutée à transport-fare-grids.js : le ferait serait soit
 // redondant (le tarif GTFS gagne déjà, cf. l.317-319 transport-mission-hub.js) soit faux pour F1/F2/7601.
 // Reste à vérifier : qu'une mission réelle (ex. Ambérieu → Lyon Part-Dieu) exerce effectivement la bbox.
 'tcl':{horaires:'enregistrés (confirmé en réel, relais serveur)',tarif:'partiels',checked:'2026-11-14 · test direct transport-gtfs-fares.js sur data/gtfs/tcl-lyon.zip (routes 31/125/108)',blocage:'Zone couverte volontairement réduite (Part-Dieu/Bellecour/Perrache) ; F1/F2/7601 ambigus sans prix (comportement voulu)',action:'Diagnostic téléphone (Ambérieu → Lyon Part-Dieu) pour confirmer que la bbox est exercée par une mission réelle'},
 'jybus':{horaires:'enregistrés',tarif:'vérifiés',checked:'2026-11-13 · transport-fare-grids.js + test CI',blocage:'Aucun pour le ticket unité',action:'Lancer la tâche « Build regional GTFS », puis diagnostic Rumilly'},
 'tam':{horaires:'enregistrés',tarif:'vérifiés',checked:'2026-11-13 · transport-fare-grids.js + test CI',blocage:'Aucun pour le titre 1 voyage',action:'Lancer la tâche « Build regional GTFS », puis diagnostic Ambérieu → Lyon'},
 'cars-74':{horaires:'enregistrés',tarif:'partiels',checked:'2026-10-31 · fiche tarifaire Y51 AURA 2026',blocage:'Seule la Y51 a une grille par zones ; autres lignes sans prix',action:'Grilles zonales des autres lignes Cars Région 74'},
 'cars-01':{horaires:'source branchée',tarif:'vérifiés',checked:'2026-11-16 · grille officielle Cars Région Ain 01/03/2026',blocage:'Exceptions locales non tarifées automatiquement ; contrôle de couverture GPS et horaires requis',action:'Tester les trajets Ain hors exceptions et vérifier les dérogations locales'},
 'cars-38':{horaires:'enregistrés',tarif:'manquants',checked:'2026-11-13 · extraction agrégat Oùra (script testé hors ligne)',blocage:'Aucun tarif publié dans l’agrégat ; tarif par zones (4,10 € à 12,10 €) sans zones des arrêts',action:'Lancer la tâche serveur ; zones par arrêt si fare_rules absent'},
 'cars-73':{horaires:'enregistrés',tarif:'manquants',checked:'2026-11-13 · extraction agrégat Oùra (script testé hors ligne)',blocage:'Seulement 8 lignes dans l’agrégat ; aucun tarif publié',action:'Vérifier si d’autres lignes Savoie sont publiées sous un autre nom d’agence (oura-agencies.json)'},
 'ter':{horaires:'enregistrés',tarif:'manquants',checked:'2026-11-13 · catalogue ressources.data.sncf.com (serveur)',blocage:'SNCF ne publie plus de grille TER en open data : jeu « Tarifs TER AURA » archivé (prix au 01/03/2025), absent du catalogue actuel (seuls Intercités 2026 et TGV/OUIGO en fourchettes)',action:'Décision : afficher le prix 2025 comme simple indication, ou clé TripGo, ou garder « Prix à confirmer »'},
 'longue':{horaires:'enregistrés',tarif:'manquants',checked:'2026-10-31 · réponse TripGo enregistrée',blocage:'Prix dynamiques ; TripGo n’a transmis aucun billet dans les réponses enregistrées',action:'Clé TripGo puis diagnostic (Annecy → Genève)'},
 // Ajoutés le 15/11/2026 (soir) : voir le commentaire dans NETWORKS ci-dessus pour le contexte.
 // Archives réelles confirmées le 15/11/2026 (21 h 20) par build-regional-gtfs.yml (run 43757097623, commit eb23735) :
 // les trois bbox (dont les deux provisoires STAS/T2C, non mesurées depuis ce poste) couvraient bien le réseau réel.
 // node scripts/verifier-moteurs-regionaux.cjs sur les archives commitées : 30 trajets réels chacun, 0 en défaut.
 'citea':{horaires:'enregistrés (confirmé en réel)',tarif:'manquants',checked:'2026-11-15 · archive officielle réelle (build-regional-gtfs.yml, 286 lignes, 17 672 courses, 2 208 arrêts)',blocage:'fare_attributes absent du flux',action:'Diagnostic téléphone (Valence ↔ Romans-sur-Isère) pour confirmer en réel'},
 'stas':{horaires:'enregistrés (confirmé en réel)',tarif:'manquants',checked:'2026-11-15 · archive officielle réelle (build-regional-gtfs.yml, 53 lignes, 23 461 courses, 1 067 arrêts) ; bbox provisoire confirmée bonne',blocage:'fare_attributes absent du flux',action:'Diagnostic téléphone (intra-Saint-Étienne) pour confirmer en réel'},
 't2c':{horaires:'enregistrés (confirmé en réel)',tarif:'manquants',checked:'2026-11-15 · archive officielle réelle (build-regional-gtfs.yml, 46 lignes, 5 589 courses, 1 694 arrêts) ; bbox provisoire confirmée bonne',blocage:'fare_attributes absent du flux',action:'Diagnostic téléphone (intra-Clermont-Ferrand) pour confirmer en réel'},
 // Note du 13/11/2026 (soir) : la mention « jamais appelée en réel » était obsolète — le diagnostic serveur
 // (GitHub Actions, docs/diagnostic-serveur.json du 13/11 17:19 UTC) confirme des trajets SBB réels sur
 // Annecy → Genève (2), Annemasse → Saint-Julien (6) et Thonon → Genève (3) : le moteur fonctionne en
 // conditions réelles. Seul point confirmé non résolu : l'API transport.opendata.ch ne transmet aucun prix.
 'cff':{horaires:'enregistrés (confirmé en réel)',tarif:'manquants',checked:'2026-11-13 · diagnostic serveur réel (3 axes transfrontaliers)',blocage:'API sans prix (transport.opendata.ch ne publie aucun tarif) ; aucun autre blocage identifié',action:'Aucune action moteur : chercher si une grille tarifaire SBB/CFF officielle existe ailleurs (hors API)'},
 'tpg':{horaires:'enregistrés (confirmé en réel)',tarif:'partiels',checked:'2026-11-14 · unireso.com/titres-de-transport + dépliant unireso du 14/12/2025',blocage:'Billet Tout Genève zone 10 (3,00 CHF, 60 min) appliqué quand les deux arrêts sont dans le canton ; trajets transfrontaliers (Léman Pass) toujours sans prix',action:'Grille Léman Pass par zones pour les arrêts français'},
 'lex':{horaires:'source branchée',tarif:'partiels',checked:'2026-11-16 · transport-fare-grids.js (TAC/Léman Pass)',blocage:'4,90 € 10+210 appliqué uniquement aux trains Annemasse ↔ gares genevoises reconnues ; autres parcours sans grille par gare',action:'Compléter les autres zones Léman Pass par gare'},
 'tpg-fr':{horaires:'source branchée',tarif:'manquants',checked:'2026-11-16 · vérification du moteur tarifaire',blocage:'Le billet 10+210 à 4,90 € est intégré pour certains trains Annemasse–Genève, mais pas pour les bus TPG transfrontaliers : aucun prix fiable sans zones des arrêts',action:'Associer les arrêts TPG transfrontaliers aux zones Léman Pass officielles'},
 'lemanpass':{horaires:'indisponibles',tarif:'partiels',checked:'2026-11-16 · grille TAC 10+210 et matrice officielle ligne 272 intégrées au moteur',blocage:'10+210 à 4,90 € uniquement pour les gares prouvées ; ligne 272 tarifée par identifiants GTFS recoupés ; autres zones et arrêts sans prix certain',action:'Compléter les autres zones et arrêts Léman Pass avec sources officielles'},
 'flexi':{horaires:'indisponibles',tarif:'partiels',checked:'2026-11-13 · communiqué Grand Chambéry 15/05/2025',blocage:'Transport à la demande : réservation obligatoire, pas d’horaires publiés',action:'Information + lien de réservation affichés dans la fiche (13/11) ; rien d’autre possible sans réservation'},
 'mobea':{horaires:'indisponibles',tarif:'partiels',checked:'2026-11-13',blocage:'Transport à la demande : réservation obligatoire',action:'Information + lien affichés dans la fiche (13/11)'},
 'tpgflex':{horaires:'indisponibles',tarif:'manquants',checked:'2026-11-13',blocage:'Transport à la demande : réservation obligatoire',action:'Afficher le lien de réservation'},
 // 20/11/2026 : 5 grandes métropoles prévues dans scripts/build_regional_gtfs.py, câblées dans
 // transport-mission-hub.js. Diagnostic réel via scripts/verifier-moteurs-regionaux.cjs sur les archives
 // téléchargées : 3 réseaux dépassaient maxFileBytes (64 Mo) une fois décompressés par le moteur
 // (« Expanded GTFS exceeds size limit »), horizon_days réduit en conséquence (voir build_regional_gtfs.py) ;
 // nouvelle archive + nouvelle vérification en attente du prochain passage de build-regional-gtfs.yml.
 'cts_strasbourg':{horaires:'câblé le 20/11, vérifié en réel : OK (300 trajets/jour, plafonné par le moteur)',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (1,90 €, correspondances 60 min ; https://www.cts-strasbourg.eu/fr/acheter/nos-titres/titres-occasionnels/aller-simple/) — cette fiche était restée au statut manquants par oubli de mise à jour, corrigé le 24/12.'},
 'ilevia_lille':{horaires:'câblé le 20/11, vérifié en réel : OK (154/73/167 trajets sur 3 jours testés)',tarif:'vérifiés',checked:'2026-12-24',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js (ticket unitaire 1,90 € depuis le 01/08/2026, SMS 2,10 € ; lebonbon.fr 04/08/2026 + ilevia.fr).'},
 // star_rennes et tbm_bordeaux : réseaux denses, plusieurs réductions d'horizon nécessaires avant de passer sous
 // maxFileBytes (64 Mo) — le ratio Mo/jour n'est pas linéaire avec l'horizon (dépend des jours de semaine vs
 // week-end inclus dans la fenêtre), d'où l'écart avec les estimations successives (45j puis 16j puis 7j).
 'star_rennes':{horaires:'câblé le 20/11 ; horizon réduit 45->16->7->5j le 20/11, vérifié en réel après rebuild à 5j : OK (300/300/300 trajets sur 3 jours testés, plafonné par le moteur ; 40,9 Mo sur 64 Mo autorisés)',tarif:'vérifiés',checked:'2026-12-24',blocage:'horizon court (5j) à surveiller si le cron hebdomadaire prend du retard',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js (ticket 1 heure 1,70 €, star.fr, corroboré par mapa-metro.com et une offre star.fr 2026).'},
 'naolib_nantes':{horaires:'câblé le 27/11 : identifiants de courses courts, stop_times.txt à 58 Mo (limite 64 Mo), horizon 7 jours ; pas encore vérifié sur téléphone',tarif:'vérifiés',checked:'2026-12-24',blocage:'marge de 6 Mo sous la limite à surveiller',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js (ticket 1 heure 1,80 €, GRATUIT le week-end samedi 00h00→dimanche 23h59 — règle dédiée dans fareFor ; metropole.nantes.fr).'},
  'tbm_bordeaux':{horaires:'câblé le 20/11 ; horizon réduit 45->15->6j le 20/11, vérifié en réel : OK (155/103/180 trajets sur 3 jours testés ; 51,5 Mo sur 64 Mo autorisés)',tarif:'vérifiés',checked:'2026-12-24',blocage:'horizon court (6j) à surveiller si le cron hebdomadaire prend du retard',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js (1 Voyage 1,90 € support/appli, 2,10 € à bord du bus ; infotbm.com, corroboré par lebonbon.fr 29/09/2026).'},
 'tao_orleans':{horaires:'câblé le 20/11 ; horizon réduit 45->15j d\'emblée (prudence après Rennes), vérifié en réel : OK (85/39/108 trajets sur 3 jours testés ; 37,35 Mo sur 64 Mo autorisés)',tarif:'vérifiés',checked:'2026-12-24',blocage:'horizon court (15j) à surveiller si le cron hebdomadaire prend du retard',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js (ticket 1 voyage 1,80 €, correspondances 1 h ; sncf-connect.com, vente officielle réseau TAO).'},
 'idfm_paris':{horaires:'câblé le 21/11 ; emprise limitée à Paris intra-muros UNIQUEMENT (pas Roissy/Orly/La Défense/banlieue) ; horizon réduit 5->2->1j (réseau métro+bus+RER extrêmement dense), vérifié en réel : OK (226/156/300 trajets sur 3 jours testés ; 61,72 Mo sur 64 Mo autorisés — marge serrée de 2,3 Mo)',tarif:'manquants',checked:'2026-11-21',blocage:'fare_attributes non vérifié ; horizon très court (1j) à surveiller de près — si le flux grossit légèrement au prochain cron hebdomadaire, stop_times.txt pourrait repasser au-dessus de maxFileBytes et faire échouer le chargement ; marge quasi nulle pour absorber une croissance du réseau',action:'Surveiller la taille réelle à chaque rebuild hebdomadaire ; si ça dépasse à nouveau, resserrer la bbox (ex. rive droite/rive gauche séparément) plutôt que de réduire encore l\'horizon'},
 'transilien_idf':{horaires:'câblé le 21/11 ; dataset SNCF distinct d\'IDFM (RER/Transilien/TER), bbox large région (pas seulement Paris) ; horizon réduit (aucun->21j, le flux complet dépassait 64 Mo), vérifié en réel : OK (102/73/59 trajets sur 3 jours testés ; 30,01 Mo sur 64 Mo autorisés)',tarif:'manquants',checked:'2026-11-21',blocage:'fare_attributes non vérifié dans ce flux ; horizon (21j) à surveiller si le cron hebdomadaire prend du retard',action:'Diagnostic tarifaire à lancer'},
 // 21/11/2026 : 10 réseaux Bourgogne-Franche-Comté / Cherpa câblés dans transport-mission-hub.js
 // (localNetworks), méthode escargot AURA → BFC. Bbox calculées depuis l'extension réelle de stops.txt de
 // chaque archive (min/max lat/lon), pas estimées. Pas encore vérifiés en conditions réelles (prochain
 // diagnostic téléphone/serveur à lancer sur chacun).
 // 24/12 : réconciliation — 8 des 10 réseaux BFC ci-dessous ont reçu une grille officielle dans
 // transport-fare-grids.js le 02/12 (postérieure à cette fiche datée du 21/11), restée non reportée ici jusqu'à
 // aujourd'hui. Seul cherpa_issoire reste un véritable manque (aucune grille trouvée, aucune source de prix
 // identifiée pour ce réseau à ce jour).
 'cherpa_issoire':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 47 arrêts) ; pas encore vérifié en réel',tarif:'manquants',checked:'2026-11-21',blocage:'fare_attributes non vérifié dans ce flux ; aucun diagnostic réel encore lancé ; aucune grille tarifaire officielle trouvée au 24/12',action:'Diagnostic téléphone/serveur à lancer ; rechercher une source tarifaire officielle Cherpa Issoire'},
 'cotebus_beaune':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 258 arrêts) ; pas encore vérifié en réel',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (Côte&Bus Beaune, 1,00 €, sncf-connect.com).'},
 'intercom_sens':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 466 arrêts) ; pas encore vérifié en réel',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (Intercom Sens, 1,40 €, correspondances 1 h, viamobigo.fr).'},
 'leo_auxerre':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 626 arrêts) ; pas encore vérifié en réel',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (AuxR_M le bus / Léo Auxerre, 1,50 €, auxrmlebus.com).'},
 'monrezo_creusot':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 311 arrêts) ; pas encore vérifié en réel',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (monRéZO Creusot Montceau, 1,20 €, monrezo.org).'},
 'moova_vesoul':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 326 arrêts) ; pas encore vérifié en réel',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (Moova Vesoul, 1,00 €, viamobigo.fr).'},
 'optymo_belfort':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 1 583 arrêts) ; pas encore vérifié en réel',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (Optymo Belfort, 1,20 €, e-ticket SNCF Connect).'},
 'tallis_lons':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 232 arrêts) ; pas encore vérifié en réel',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (ECLA Mobilités / Tallis Lons, 1,50 € urbain lignes 1-4, 3,00 € TAD périurbain ; ecla-mobilites.fr).'},
 'taneo_nevers':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 544 arrêts) ; pas encore vérifié en réel',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (Tanéo Nevers, 1,40 €, taneo-bus.fr).'},
 'tea_autun':{horaires:'câblé le 21/11 (bbox issue de stops.txt, 16 arrêts) ; pas encore vérifié en réel',tarif:'vérifiés',checked:'2026-12-02',blocage:'',action:'',recordedNote:'24/12 : grille officielle ajoutée dans transport-fare-grids.js le 02/12 (Ça roule / TEA Autun, 1,00 €, caroule-mobilites.fr).'},
 // 21/11/2026 : transport à la demande régional Bourgogne-Franche-Comté (pas de GTFS individuel par service —
 // système de réservation centralisé Mobigo, même logique que flexi/mobéa/tpgflex pour AURA/Suisse).
 'mobigo_bfc_saone_et_loire':{horaires:'Moteur testé sur archive officielle : 21 trajets le 03/12, 8 le 05/12, 4 le 06/12/2026 (CI 46899774530)',tarif:'manquants',checked:'2026-12-02',blocage:'Validation téléphone et tarifs encore nécessaires ; calendrier précédemment relevé jusqu’au 31/12/2026',action:'Vérifier sur téléphone, les tarifs et les conditions de réservation ; surveiller le renouvellement du calendrier'},
 'mobigo_tad_bfc':{horaires:'indisponibles : 49 transports à la demande (TAD) régionaux Bourgogne-Franche-Comté, chacun sur une zone locale différente (gares Mobigo, zones peu denses), réservation obligatoire la veille au plus tard',tarif:'partiels',checked:'2026-11-21 · guide Mobigo (ter.sncf.com/bourgogne-franche-comte, édition 2024-2026)',blocage:'Aucun flux GTFS/GTFS-flex publié par service ; réservation centralisée uniquement (Centre de Relations Clients Mobigo, 03.80.11.29.29, touche 3, lun-ven 7h-18h)',action:'Afficher le numéro de réservation dans la fiche quand une mission touche une zone rurale BFC sans ligne régulière ; pas de câblage GTFS possible sans source officielle par TAD'}
};
// Axes de couverture (diagnostic serveur) : tracés sur de vraies lignes des réseaux non vus par les 8 axes principaux.
const AXES_COUVERTURE=[
 {id:'aix-technolac',name:'Aix-les-Bains gare → Technolac (Ondéa 01)',from:{lat:45.6884,lon:5.9094,name:'Aix-les-Bains gare'},to:{lat:45.6437,lon:5.8700,name:'Technolac'},expect:['ondea']},
 {id:'thonon-bons',name:'Thonon → Bons-en-Chablais (Star’t 142)',from:{lat:46.3696,lon:6.4804,name:'Thonon Les Arts'},to:{lat:46.2651,lon:6.3713,name:'Bons-en-Chablais'},expect:['start','ter']},
 {id:'rumilly-intra',name:'Rumilly Hôpital → Base de loisirs (J’y bus 1)',from:{lat:45.8652,lon:5.9361,name:'Rumilly Hôpital'},to:{lat:45.8472,lon:5.9665,name:'Rumilly Base de loisirs'},expect:['jybus']},
 {id:'amberieu-intra',name:'Ambérieu gare → Cabrol (TAM 2)',from:{lat:45.9542,lon:5.3419,name:'Ambérieu gare'},to:{lat:45.9813,lon:5.3527,name:'Ambérieu Cabrol'},expect:['tam']},
 {id:'chambery-chamoux',name:'Chambéry → Chamoux-sur-Gelon (Cars Savoie S05)',from:{lat:45.5699,lon:5.9169,name:'Chambéry gare routière'},to:{lat:45.5362,lon:6.2153,name:'Chamoux-sur-Gelon'},expect:['cars-73']},
 {id:'bourg-amberieu',name:'Bourg-en-Bresse → Ambérieu (Cars Ain / TER)',from:{lat:46.199498,lon:5.215381,name:'Bourg-en-Bresse gare routière'},to:{lat:45.9542,lon:5.3419,name:'Ambérieu gare'},expect:['cars-01','ter']},
 // 15/11/2026 : réseaux ajoutés depuis l'agrégat Oùra (horaires seulement ; tarifs non intégrés).
 {id:'bourg-intra',name:'Bourg-en-Bresse gare routière → centre (Rubis)',from:{lat:46.199498,lon:5.215381,name:'Bourg-en-Bresse gare routière'},to:{lat:46.2052,lon:5.2255,name:'Bourg-en-Bresse centre'},expect:[]},
 {id:'bonneville-laroche',name:'Bonneville → La Roche-sur-Foron (Proxim iTi / TER)',from:{lat:46.0795,lon:6.4086,name:'Bonneville gare'},to:{lat:46.0669,lon:6.3103,name:'La Roche-sur-Foron gare'},expect:['ter']},
 {id:'evian-thonon',name:'Évian → Thonon (ÉVA’D / TER)',from:{lat:46.3990,lon:6.5830,name:'Évian-les-Bains gare'},to:{lat:46.3696,lon:6.4804,name:'Thonon Les Arts'},expect:['ter']},
 // 14/11/2026 : parcours prioritaires de la mission « finalisation des moteurs » absents des 8 axes principaux.
 {id:'geneve-lausanne',name:'Genève → Lausanne',from:{lat:46.2102,lon:6.1424,name:'Genève Cornavin'},to:{lat:46.5167,lon:6.6291,name:'Lausanne gare'},expect:['cff']},
 {id:'annemasse-geneve',name:'Annemasse → Genève',from:{lat:46.1993,lon:6.2366,name:'Annemasse gare'},to:{lat:46.2102,lon:6.1424,name:'Genève Cornavin'},expect:['lex']},
 {id:'stjulien-geneve',name:'Saint-Julien-en-Genevois → Genève',from:{lat:46.1446,lon:6.0812,name:'Saint-Julien gare'},to:{lat:46.2102,lon:6.1424,name:'Genève Cornavin'},expect:['tpg-fr']},
 {id:'archamps-geneve',name:'Archamps → Genève',from:{lat:46.1362,lon:6.1328,name:'Archamps Technopole'},to:{lat:46.2102,lon:6.1424,name:'Genève Cornavin'},expect:[]},
 {id:'chambery-stjulien',name:'Chambéry → Saint-Julien-en-Genevois',from:{lat:45.5711,lon:5.9196,name:'Chambéry gare'},to:{lat:46.1446,lon:6.0812,name:'Saint-Julien gare'},expect:['ter']},
 {id:'annecy-chambery',name:'Annecy → Chambéry',from:{lat:45.9017,lon:6.1219,name:'Annecy gare'},to:{lat:45.5711,lon:5.9196,name:'Chambéry gare'},expect:['ter','longue']},
 {id:'lyon-grenoble',name:'Lyon → Grenoble',from:{lat:45.7606,lon:4.8593,name:'Lyon Part-Dieu'},to:{lat:45.1914,lon:5.7143,name:'Grenoble gare'},expect:['ter','longue']},
 // Ajouté le 15/11/2026 (mission « terminer Transports ») : un des 8 axes de validation demandés par Laurent,
 // absent des axes existants (Chambéry n'était testé que vers Aix, Chamoux et Saint-Julien).
 {id:'chambery-grenoble',name:'Chambéry → Grenoble',from:{lat:45.5711,lon:5.9196,name:'Chambéry gare'},to:{lat:45.1914,lon:5.7143,name:'Grenoble gare'},expect:['ter','longue']},
 // 14/11/2026 : axe intra-Lyon, car TCL est non fédéré (usage local uniquement) : aucun autre axe n'a ses deux
 // extrémités dans la zone couverte (Part-Dieu/Bellecour/Perrache), donc TCL n'était jamais exercé en réel.
 {id:'lyon-intra',name:'Lyon Part-Dieu → Bellecour (TCL)',from:{lat:45.7606,lon:4.8594,name:'Lyon Part-Dieu'},to:{lat:45.7578,lon:4.8322,name:'Lyon Bellecour'},expect:['tcl']},
 {id:'voiron-voreppe',name:'Voiron → Voreppe (M réso Voironnais)',from:{lat:45.3643,lon:5.5916,name:'Voiron gare'},to:{lat:45.2950,lon:5.6380,name:'Voreppe'},expect:['mreso-voironnais']}
];
function load(storage){try{return JSON.parse(storage?.getItem(STORE)||'{}')||{};}catch(_){return {};}}
function save(storage,data){try{storage?.setItem(STORE,JSON.stringify(data));}catch(_){}}
function stateOf(n,diag,now=Date.now()){
 const seen=diag?.networks?.[n.id];
 if(seen&&seen.trips>0&&now-Date.parse(seen.at)<=VALID_DAYS*86400000)return 'Validé en réel';
 if(n.recorded.length)return 'Testé sur données enregistrées';
 if(n.sources.length)return 'Partiellement raccordé';
 return 'Non raccordé';
}
function inventory(storage,now=Date.now()){
 const diag=load(storage);
 const rows=NETWORKS.map(n=>{const d=DETAILS[n.id]||{};const real=diag?.networks?.[n.id]||null;const state=stateOf(n,diag,now);
  // Réseau ajouté sans fiche détaillée : blocage, action et niveau de tarif prudents par défaut (jamais « vérifiés »).
  return {...n,match:undefined,...d,state,real,
   tarif:d.tarif||(n.fareOk?'partiels':'manquants'),
   blocage:d.blocage||'Pas encore vérifié en réel (voir la note du réseau)',
   action:d.action||'Contrôler la source officielle, puis lancer le diagnostic téléphone',
   horaires:state==='Validé en réel'?'réels':d.horaires||'indisponibles',
   marche:real?(real.walked>0?'calculée (réel)':'non calculée (réel)'):(n.recorded.length?'calculée (données enregistrées)':'non vérifiée'),
   couverture:state==='Validé en réel'?'validée':state==='Non raccordé'?'absente':'partielle',
   dernierControle:real?real.at+' · diagnostic téléphone':(d.checked||'—')};});
 const zones={};
 for(const r of rows){
  const z=zones[r.zone]||(zones[r.zone]={zone:r.zone,total:0,connected:0,real:0,priced:0,remaining:0});
  z.total++;if(r.state!=='Non raccordé')z.connected++;if(r.state==='Validé en réel')z.real++;if(r.tarif==='vérifiés')z.priced++;
  if(r.tarif==='partiels')z.partialFare=(z.partialFare||0)+1;
  if(r.state!=='Validé en réel'||r.tarif!=='vérifiés')z.remaining++;
 }
 // Inventaire volontairement limité : la Suisse n'est recensée qu'autour de Genève et de la frontière.
 const SCOPE={Suisse:'Genève et frontière seulement',AURA:'réseaux des zones de mission (Savoies, Isère, Ain, Lyon)',Transfrontalier:'Grand Genève',TAD:'services repérés seulement'};
 for(const z of Object.values(zones)){z.connectedPct=Math.round(z.connected/z.total*100);z.realPct=Math.round(z.real/z.total*100);z.scope=SCOPE[z.zone]||'';}
 return {rows,zones:Object.values(zones),lastRun:diag.at||null};
}
// Attribue les trajets trouvés aux réseaux (par le nom d'opérateur/ligne réellement renvoyé par le moteur).
function attribute(journeys){
 const out={};
 for(const j of journeys){
  const seen=new Set();
  for(const l of j.legs||[]){
   if(l.kind==='walk')continue;
   const label=[l.provider,l.line].filter(Boolean).join(' ');
   // Un secteur géographique (ex. M réso Grésivaudan) n'est compté que si l'étape dessert réellement sa zone.
   const inArea=n=>!n.area||[l.fromPoint,l.toPoint].some(p=>p&&p.lat>=n.area[0]&&p.lat<=n.area[2]&&p.lon>=n.area[1]&&p.lon<=n.area[3]);
   for(const n of NETWORKS)if(!n.tariffOnly&&n.match.test(label)&&inArea(n)&&!seen.has(n.id)){
    seen.add(n.id);const o=out[n.id]||(out[n.id]={trips:0,priced:0,walked:0});
    o.trips++;if(j.price?.status==='verified')o.priced++;
    if(!(j.reasons||[]).some(r=>/marche|non calculée|quota|en cours/.test(r)))o.walked++;
   }
  }
 }
 return out;
}
function nextMonday8(now=new Date()){
 const d=new Date(now);d.setDate(d.getDate()+((8-d.getDay())%7||7));
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d).map(x=>[x.type,x.value]));
 const day=p.year+'-'+p.month+'-'+p.day;
 const off=new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Paris',timeZoneName:'shortOffset'}).formatToParts(new Date(day+'T12:00:00Z')).find(x=>x.type==='timeZoneName').value.match(/([+-]\d+)/);
 const h=off?Number(off[1]):1;return day+'T08:00:00'+(h>=0?'+':'-')+String(Math.abs(h)).padStart(2,'0')+':00';
}
// Diagnostic réel : un axe = une session du hub avec les VRAIS moteurs (+ GTFS locaux via le worker existant).
async function runDiagnostic({hub,providers,router,fareFor,gtfsAgenda=null,host=null,storage=null,axes=AXES,when=nextMonday8(),onProgress=()=>{},timeoutMs=60000}={}){
 const report={at:new Date().toISOString(),when,axes:[],networks:{}};
 for(const axis of axes){
  const task={label:'Diag',from:axis.from,to:axis.to,fromName:axis.from.name,toName:axis.to.name,fromCity:axis.from.name.split(' ')[0],toCity:axis.to.name.split(' ')[0],earliestDeparture:when};
  const started=Date.now();let firstAt=null,gtfsSession=null;
  const done=new Promise(resolve=>{
   const session=hub.createSession({tasks:[task],providers,router,fareFor,onUpdate:(label,v)=>{
    if(v.total&&firstAt===null)firstAt=Date.now()-started;
    onProgress(axis,v);if(v.done)resolve({session,v});
   }});
   if(gtfsAgenda&&host){
    try{const box=host.ownerDocument.createElement('div');box.hidden=true;host.appendChild(box);
     gtfsSession=gtfsAgenda.mount(box,{tasks:[{label:'Diag',from:axis.from,to:axis.to,earliestDeparture:when}],
      onResults:({itineraries})=>session.ingest('Diag','GTFS local',hub.fromGTFS(itineraries))});}catch(_){}
   }
   setTimeout(()=>resolve({session,v:session.view('Diag'),timedOut:true}),timeoutMs);
  });
  const {session,v,timedOut}=await done;
  // laisser le GTFS local finir (il n'entre pas dans « done » du hub)
  if(gtfsSession)await new Promise(r=>setTimeout(r,Math.min(20000,timeoutMs/3)));
  const view=session.view('Diag');session.dispose();try{gtfsSession?.dispose?.();}catch(_){}
  const all=[...view.picks.map(p=>p.journey),...view.others];
  const nets=attribute(all);
  for(const [id,o] of Object.entries(nets)){const r=report.networks[id]||(report.networks[id]={trips:0,priced:0,walked:0,at:report.at,axes:[]});
   r.trips+=o.trips;r.priced+=o.priced;r.walked+=o.walked;r.axes.push(axis.id);}
  report.axes.push({id:axis.id,name:axis.name,trips:all.length,priced:all.filter(j=>j.price?.status==='verified').length,
   walked:all.filter(j=>!(j.reasons||[]).some(r=>/marche|non calculée|quota|en cours/.test(r))).length,
   feasible:all.filter(j=>j.feasible).length,firstResultMs:firstAt,totalMs:Date.now()-started,timedOut:!!timedOut,
   engines:{errors:view.errors,skipped:view.skipped},networksSeen:Object.keys(nets),expected:axis.expect,
   missingExpected:axis.expect.filter(id=>!nets[id])});
 }
 // fusion avec l'historique : un réseau reste « validé » 30 jours
 const prev=load(storage);const merged={...(prev.networks||{})};
 for(const [id,r] of Object.entries(report.networks))merged[id]=r;
 save(storage,{at:report.at,networks:merged,lastReport:report});
 return report;
}
function reportText(report,inv){
 const L=['Diagnostic transports Convoyage Ultra — '+report.at+' (départs à partir de '+report.when+')',''];
 for(const a of report.axes){
  L.push('• '+a.name+' : '+a.trips+' trajet(s), '+a.priced+' avec prix vérifié, '+a.walked+' avec marches calculées, '+a.feasible+' réalisable(s) ; 1er résultat '+(a.firstResultMs==null?'—':Math.round(a.firstResultMs/100)/10+' s')+', total '+Math.round(a.totalMs/100)/10+' s'+(a.timedOut?' (délai dépassé)':''));
  const errs=Object.entries(a.engines.errors||{}).map(([n,e])=>n+' : '+e);if(errs.length)L.push('   erreurs : '+errs.join(' ; '));
  if(a.networksSeen.length)L.push('   réseaux vus : '+a.networksSeen.join(', '));
  if(a.missingExpected.length)L.push('   attendus non vus : '+a.missingExpected.join(', '));
 }
 if(inv){L.push('','Couverture (dénominateur = réseaux identifiés par zone) :');
  for(const z of inv.zones)L.push('• '+z.zone+(z.scope?' ['+z.scope+']':'')+' : '+z.connected+'/'+z.total+' raccordés ('+z.connectedPct+' %), '+z.real+'/'+z.total+' validés en réel ('+z.realPct+' %), '+z.priced+'/'+z.total+' avec prix vérifié, '+z.remaining+' à terminer');}
 return L.join('\n');
}
function renderInventory(host,inv){
 const doc=host.ownerDocument;host.textContent='';
 const t=doc.createElement('table');t.className='cp-cov';
 t.innerHTML='<thead><tr><th>Zone</th><th>Identifiés</th><th>Raccordés</th><th>Validés réel</th><th>Prix vérifiés</th><th>À finir</th></tr></thead>';
 const b=doc.createElement('tbody');
 for(const z of inv.zones){const tr=doc.createElement('tr');for(const v of [z.zone+(z.scope?' ('+z.scope+')':''),z.total,z.connected+' ('+z.connectedPct+' %)',z.real+' ('+z.realPct+' %)',z.priced,z.remaining]){const td=doc.createElement('td');td.textContent=String(v);tr.appendChild(td);}b.appendChild(tr);}
 t.appendChild(b);host.appendChild(t);
 const ul=doc.createElement('ul');ul.className='cp-cov-list';
 for(const r of inv.rows){const li=doc.createElement('li');
  li.textContent=r.name+' — '+r.state+' · horaires '+r.horaires+' · tarifs '+r.tarif+' · marche '+r.marche+' · contrôle '+r.dernierControle+
   (r.real?' ('+r.real.trips+' trajets réels, '+r.real.priced+' avec prix)':'')+(r.reservation?' · '+r.reservation:'')+
   (r.state!=='Validé en réel'||r.tarif!=='vérifiés'?' · Blocage : '+r.blocage+' → '+r.action:'');
  ul.appendChild(li);}
 host.appendChild(ul);
}
const api={NETWORKS,DETAILS,AXES,AXES_COUVERTURE,STORE,stateOf,inventory,attribute,runDiagnostic,reportText,renderInventory,nextMonday8};
if(typeof module==='object'&&module.exports)module.exports=api;
root.CPTransportCoverage=api;
})(typeof window!=='undefined'?window:globalThis);
