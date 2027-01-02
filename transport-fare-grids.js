/* Convoyage Ultra — registre des tarifs officiels prouvés (EUR / CHF).
 * Un tarif n'est appliqué que si : réseau identifié EXPLICITEMENT par le fournisseur (nom d'opérateur),
 * mode compatible, période de validité couvrant la date du trajet, source officielle datée.
 * Aucun tarif zonal n'est appliqué sans preuve de zone. Registre vide = « Prix à confirmer ».
 * Pour ajouter une grille : une entrée par titre « 1 voyage » plein tarif, vérifiée sur le site officiel.
 */
(function(root){
'use strict';
// Entrées vérifiées uniquement. Laisser vide plutôt qu'approximatif.
const GRIDS=[
 {"network":"Cars Région (départements AURA)","operatorPattern":"^Cars\\s+R[ée]gion\\s+(?:Ain|Allier|Ard[èe]che|Cantal|Dr[ôo]me|Is[èe]re|Haute[- ]Loire|Puy[- ]de[- ]D[ôo]me|Haute[- ]Savoie|Savoie)$","modes":["Bus","Car"],"amount":4,"currency":"EUR","product":"1 voyage plein tarif Proximité, 3 h; hors Express, saisonnières, transfrontalières et lignes à tarif particulier","validityMinutes":180,"validFrom":"2027-01-01","validUntil":"2027-12-31","checkedAt":"2026-12-30","source":"https://www.laregionvoustransporte.fr/cars-region/titres-et-tarifs-cars-region/","flat":true,"excludeLines":"(?:^X\\d|express|scolaire|transaltitude|transfront|balad|brev|giffre|praz|sommand|^27[24]$|^Y(?:0[234]|8[1-6]|9[1-4])$|^L(?:17|20|40)$|^S(?:10|3[0-5]|4[0-2]|5[0-3]|6[1-6]|7[0-2]|8[0-3])$|^T5[18]$)"},
{"network":"Cars Région Isère (ex-Express X05-X07)","operatorPattern":"^Cars\\s+R[ée]gion\\s+Is[èe]re$","modes":["Bus","Car"],"includeLines":"^X0[5-7]$","amount":4,"currency":"EUR","product":"1 voyage plein tarif Proximité, 3 h; X05, X06, X07 deviennent T25, T26, T27 au 01/01/2027","validityMinutes":180,"validFrom":"2027-01-01","validUntil":"2027-12-31","checkedAt":"2027-01-01","source":"https://www.laregionvoustransporte.fr/actualites/du-nouveau-sur-votre-reseau-en-isere-au-1er-janvier-2027/","flat":true},
 {"network":"Cars Région Proximité","operatorPattern":"^Cars\\s+R[ée]gion\\s+Proximit[ée]$","modes":["Bus","Car"],"amount":4,"currency":"EUR","product":"1 voyage plein tarif Proximité, 3 h; hors lignes saisonnières et transfrontalières","validityMinutes":180,"validFrom":"2027-01-01","validUntil":"2027-12-31","checkedAt":"2026-12-15","source":"https://www.laregionvoustransporte.fr/cars-region/titres-et-tarifs-cars-region/","flat":true,"excludeLines":"(?:^X\\d|express|scolaire|transaltitude|transfront|^Y(?:0[234]|8[1-6]|9[1-4])$|^L(?:17|20|40)$)"},
 {"amount":2.3,"validityMinutes":90,"validFrom":"2026-12-15","validUntil":"2026-12-31","source":"https://www.laregionvoustransporte.fr/cars-region/cars-region-de-la-loire/infos-et-services-cars-region-de-la-loire/titres-et-tarifs-loire/","network":"Cars Région Loire","operatorPattern":"^Cars\\s+R[ée]gion\\s+Loire$","modes":["Bus","Car"],"includeLines":"^L\\s*\\d+$","excludeLines":"^L\\s*(?:17|20|40)$","currency":"EUR","product":"1 voyage plein tarif Proximité; hors exceptions locales et Express","checkedAt":"2026-12-15","flat":true},
 {"amount":4,"validityMinutes":180,"validFrom":"2027-01-01","validUntil":"2027-12-31","source":"https://www.laregionvoustransporte.fr/cars-region/titres-et-tarifs-cars-region/","network":"Cars Région Loire","operatorPattern":"^Cars\\s+R[ée]gion\\s+Loire$","modes":["Bus","Car"],"includeLines":"^L\\s*\\d+$","excludeLines":"^L\\s*(?:17|20|40)$","currency":"EUR","product":"1 voyage plein tarif Proximité; hors exceptions locales et Express","checkedAt":"2026-12-15","flat":true},
 {"network":"L’va Vienne Condrieu","operatorPattern":"^(?:Réseau urbain )?L[’']va$","modes":["Bus"],"amount":1.2,"product":"Ticket unitaire Mobi, 1 h · tarif relu le 31/12/2026","validityMinutes":60,"source":"https://www.lva-mobilite.fr/titres-pour-tous","currency":"EUR","validFrom":"2026-12-15","validUntil":"2027-07-31","checkedAt":"2026-12-31","flat":true,"excludeLines":"(?:TAD|TPMR|scolaire|navette|Tempo|Campus)"},
 {"network":"Montélibus Montélimar","operatorPattern":"^mont[ée]libus(?: réseau urbain| Montélimar)?$","modes":["Bus"],"amount":1.0,"product":"Ticket unité, 1 h · tarif relu le 31/12/2026","validityMinutes":60,"source":"https://www.montelibus.fr/titres-et-tarifs","currency":"EUR","validFrom":"2026-12-15","validUntil":"2027-01-31","checkedAt":"2026-12-31","flat":true,"excludeLines":"(?:TAD|TPMR|scolaire|navette|Tempo|Campus)"},
 {"network":"Aléo Moulins","operatorPattern":"^(?:Réseau urbain )?Al[ée]o(?: Moulins| — Moulins Communauté \\(source directe\\))?$","modes":["Bus"],"amount":1.3,"product":"Ticket unitaire par carte bancaire (2,00 € en espèces), 1 h · tarif relu le 31/12/2026","validityMinutes":60,"source":"https://www.moulins-bus.com/tarification-generale","currency":"EUR","validFrom":"2026-12-15","validUntil":"2027-01-31","checkedAt":"2026-12-31","flat":true,"excludeLines":"(?:TAD|TPMR|scolaire|navette|Tempo|Campus)"},
 {"network":"Maelis Montluçon","operatorPattern":"^(?:Réseau urbain )?Maelis(?: Montluçon| — Montluçon Communauté \\(source directe\\))?$","modes":["Bus"],"amount":1.2,"product":"Ticket unité, 1 h · tarif relu le 31/12/2026","validityMinutes":60,"source":"https://www.maelis.eu/contact/faq/","currency":"EUR","validFrom":"2026-12-15","validUntil":"2027-01-31","checkedAt":"2026-12-31","flat":true,"excludeLines":"(?:TAD|TPMR|scolaire|navette|Tempo|Campus)"},
 {"network":"Mobivie Vichy","operatorPattern":"^Mobivie(?: \\(Vichy\\)| Vichy)?$","modes":["Bus"],"amount":1.3,"product":"Ticket unitaire, voyages illimités 60 min · tarif relu le 28/12/2026","validityMinutes":60,"source":"https://www.mobivie.fr/trouver-mon-titre/","currency":"EUR","validFrom":"2026-12-15","validUntil":"2027-01-31","checkedAt":"2026-12-28","flat":true,"excludeLines":"(?:TAD|TPMR|scolaire|navette)"},
 {"network":"Rubis Bourg-en-Bresse","operatorPattern":"^Rubis(?: \\(Bourg-en-Bresse\\)| Grand Bourg Mobilit[ée]s)?$","modes":["Bus"],"amount":1.4,"product":"Forfait 1H, achat anticipé ou CB; secours conducteur 1,60 EUR · tarif relu le 28/12/2026","validityMinutes":60,"source":"https://www.rubis.grandbourg.fr/titres-abonnements/","currency":"EUR","validFrom":"2026-12-15","validUntil":"2027-01-31","checkedAt":"2026-12-28","flat":true,"excludeLines":"(?:TAD|TPMR|scolaire|navette)"},
 {"network":"T2C Clermont-Ferrand","operatorPattern":"^T2C(?: \\(Clermont-Ferrand\\)| Clermont-Ferrand)?$","modes":["Bus","Tram"],"amount":1.6,"product":"1 voyage CB ou SMS, 70 min; conducteur bus 2 EUR; support physique initial +0,20 EUR · tarif relu le 28/12/2026","validityMinutes":70,"source":"https://www.t2c.fr/page/voyageur-occasionnel","currency":"EUR","validFrom":"2026-12-15","validUntil":"2027-01-31","checkedAt":"2026-12-28","flat":true,"excludeLines":"(?:TAD|TPMR|scolaire|navette)"},
 {"network":"Sillonne Rabastens–Couffouleux","operatorPattern":"^Le Passe Pont Rabastens Couffouleux$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navette régulière gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.gaillac-graulhet.fr/actualites/lettre-ouverte-fierte-communautaire/","checkedAt":"2026-12-28","flat":true},
 {"network":"Sillonne Gaillac","operatorPattern":"^La Navette Gaillac$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navette régulière gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.gaillac-graulhet.fr/actualites/lettre-ouverte-fierte-communautaire/","checkedAt":"2026-12-28","flat":true},
 {"network":"Sillonne Graulhet","operatorPattern":"^La Navette Graulhet$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navette régulière gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.gaillac-graulhet.fr/actualites/lettre-ouverte-fierte-communautaire/","checkedAt":"2026-12-28","flat":true},
 {"network":"Sillonne Lisle-sur-Tarn","operatorPattern":"^Lislenbus \\(Lisle-sur-Tarn\\)$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navette régulière gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.gaillac-graulhet.fr/actualites/lettre-ouverte-fierte-communautaire/","checkedAt":"2026-12-28","flat":true},
 {"network":"Distribus Saint-Louis","operatorPattern":"^Distribus \\(CA Saint-Louis Agglomération\\)$","modes":["Bus"],"includeLines":"^(?:1|2|5|6|9|10|12|13|14|15)$","amount":1.7,"currency":"EUR","product":"Ticket unité France, trajet dans un seul sens, correspondances 60 min; navette aéroport et lignes internationales exclues · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.distribus.com/titres-de-transport/ticket-unite-1-voyage","checkedAt":"2026-12-28","flat":true},
 {"network":"Soléa Mulhouse","operatorPattern":"^Sol[ée]a \\(CA Mulhouse Alsace Agglomération\\)$","modes":["Bus","Tram"],"excludeLines":"(?:tram.train|^TT\\b|M[üu]llheim|transfront|TAD|TPMR|scolaire|fil[ée]a)","amount":1.6,"currency":"EUR","product":"Ticket unitaire ou SMS, correspondances et retour 60 min; tram-train exclu faute de contrôle de périmètre · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.solea.info/1-voyage-1-heure-solea","checkedAt":"2026-12-28","flat":true},
 {"network":"TRACE Colmar","operatorPattern":"^TRACE \\(Colmar Agglomération\\)$","modes":["Bus"],"includeLines":"^[A-GN]$","amount":1.5,"currency":"EUR","product":"Billet unité par carte bancaire ou e-billet, correspondances 60 min · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-07-01","validUntil":"2027-01-31","source":"https://www.trace-colmar.fr/acheter/titres-de-transport/billets-et-abonnements/","checkedAt":"2026-12-28","flat":true},
 {"network":"Ritmo Haguenau","operatorPattern":"^Ritmo \\(CA de Haguenau\\)$","modes":["Bus"],"excludeLines":"(?:flexi|soir|TAD|TPMR|scolaire|RPI)","amount":1.3,"currency":"EUR","product":"Ticket unitaire, carte bancaire ou espèces à bord, correspondances et aller-retour 60 min · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.ritmo.fr/choisir-mon-titre","checkedAt":"2026-12-28","flat":true},
 {"network":"CTS Strasbourg","operatorPattern":"^CTS \\(Strasbourg Eurométropole\\)$","modes":["Bus","Tram"],"excludeLines":"(?:TAD|TPMR|scolaire|mobistras|fluo|TER)","amount":1.9,"currency":"EUR","product":"Aller simple appli CTS, correspondances 60 min, tram D jusqu’à Kehl inclus; premier support physique 2,10 EUR · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.cts-strasbourg.eu/fr/acheter/nos-titres/titres-occasionnels/aller-simple/","checkedAt":"2026-12-28","flat":true},
 {"network":"iSimouv Sarrebourg","operatorPattern":"^Isibus \\(CC Sarrebourg Moselle Sud\\)$","modes":["Bus"],"includeLines":"^[12]$","amount":1,"currency":"EUR","product":"iSi Solo plein tarif, lignes régulières","validFrom":"2025-09-01","validUntil":"2026-12-31","source":"https://www.isibus.fr/news/isimouv-votre-nouveau-reseau-de-mobilites-des-le-1er-septembre-2025","checkedAt":"2026-12-02","flat":true},
 {"network":"CABUS Sarreguemines","operatorPattern":"^CABUS \\(CA Sarreguemines Confluences\\)$","modes":["Bus"],"includeLines":"^[1-4]$","amount":0.9,"currency":"EUR","product":"Ticket unitaire conducteur, trajet simple dans agglomération; correspondance incluse, durée non confirmée · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.agglo-sarreguemines.fr/transports-urbains-et-suburbains/","checkedAt":"2026-12-28","flat":true},
 {"network":"Forbus Forbach","operatorPattern":"^Forbus(?: \\(Agglomération de Forbach\\)| Forbach)$","modes":["Bus"],"excludeLines":"(?:^\\s*(?:L(?:igne)?\\s*)?30\\b|sarrebruck|saarbr|TAD|TPMR|scolaire|transfront)","amount":1.2,"currency":"EUR","product":"Ticket papier à bord, espèces, correspondances 45 min; aller-retour interdit; hors ligne 30 · tarif relu le 28/12/2026","validityMinutes":45,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.forbus.fr/titres-tarifs/tarifs/","checkedAt":"2026-12-28","flat":true},
 {"network":"TeMo'b Thionville","operatorPattern":"^TeMo['’]b(?: \\(SMT Urbains Thionville-Fensch\\)| Thionville-Fensch)$","modes":["Bus"],"excludeLines":"(?:flex|TPMR|PMR|TAD|scolaire|^SA|regiozone|transfront)","amount":2.2,"currency":"EUR","product":"Ticket 1 voyage avec support BSC; rechargement 2 EUR · tarif relu le 28/12/2026","validFrom":"2026-09-01","validUntil":"2027-01-31","source":"https://ccphva.com/temo","checkedAt":"2026-12-28","flat":true},
 {"network":"LE MET Metz","operatorPattern":"^Le MET \\(CA Metz Métropole\\)$","modes":["Bus"],"excludeLines":"(?:accelis|flexo|navette|metz.o|TAD|TPMR|scolaire)","amount":1.9,"currency":"EUR","product":"Ticket unitaire préacheté, correspondances 60 min","validityMinutes":60,"validFrom":"2025-07-01","validUntil":"2026-12-31","source":"https://www.lemet.fr/titres-occasionnels/","checkedAt":"2026-12-02","flat":true},
 {"network":"Mouvéo Épernay","operatorPattern":"^Mouv[ée]o \\(CA Epernay Coteaux et Plaine de Champagne\\)$","modes":["Bus"],"includeLines":"^(?:L\\s*)?(?:[1-9]|10|11)$","amount":1.2,"currency":"EUR","product":"Ticket unitaire lignes régulières · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://ccgvm.com/transports-urbains/","checkedAt":"2026-12-28","flat":true},
 {"network":"SITAC Châlons","operatorPattern":"^SITAC \\(CA de Ch[âa]lons-en-Champagne\\)$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR|TAD|scolaire|proximité)","amount":1.2,"currency":"EUR","product":"Billet 1 voyage, carte bancaire ou e-ticket, correspondances interlignes 45 min","validityMinutes":45,"validFrom":"2026-12-02","validUntil":"2026-12-31","source":"https://www.sitac.net/billet-1-voyage","checkedAt":"2026-12-02","flat":true},
 {"network":"Grand Reims Mobilités","operatorPattern":"^Grand Reims Mobilités \\(CU du Grand Reims\\)$","modes":["Bus","Tram"],"excludeLines":"(?:no[eë]l|citybus|navette|TAD|TPMR|scolaire|Grand.R)","amount":1.8,"currency":"EUR","product":"Ticket SMS 1H15, correspondances comprises; achat avant montée · tarif relu le 28/12/2026","validityMinutes":75,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.grandreims-mobilites.fr/fr/znm-Lignes-1-et-2.html","checkedAt":"2026-12-28","flat":true},
 {"network":"TUB Bar-le-Duc","operatorPattern":"^TUB \\(CA Bar-le-Duc Sud Meuse\\)$","modes":["Bus"],"includeLines":"^(?:L\\s*)?[1-6]$","amount":1.5,"currency":"EUR","product":"Ticket unitaire conducteur, correspondances 60 min, aller-retour interdit · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.bus-tub.com/titres-tarifs/","checkedAt":"2026-12-28","flat":true},
 {"network":"REZO Grand Verdun","operatorPattern":"^REZO \\(CA du Grand Verdun\\)$","modes":["Bus"],"includeLines":"^(?:L\\s*)?[1235]$","amount":1,"currency":"EUR","product":"Ticket unitaire 45 min, conducteur ou numérique · tarif relu le 28/12/2026","validityMinutes":45,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.rezo-grandverdun.fr/titres-de-transport/","checkedAt":"2026-12-28","flat":true},
 {"network":"SUB Nancy","operatorPattern":"^SUB \\(SMT Suburbains de Nancy\\)$","modes":["Bus"],"includeLines":"^(?:10|18|23|24)$","amount":1.9,"currency":"EUR","product":"MixCités 1 voyage; gratuité métropolitaine les week-ends et jours fériés à vérifier · tarif relu le 28/12/2026","validityMinutes":90,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://lesit.bassinpompey.fr/tarifs/la-gamme-mixcites","checkedAt":"2026-12-28","flat":true},
 {"network":"STAN Nancy","operatorPattern":"^STAN \\(Métropole du Grand Nancy\\)$","modes":["Bus","Tram","Trolleybus"],"excludeLines":"(?:citadine|r[ée]sago|handistan|TAD|TPMR|scolaire)","amount":1.8,"currency":"EUR","product":"Pass 1 préacheté, 60 min; gratuit week-end et jours fériés · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-08-01","validUntil":"2027-01-31","source":"https://www.reseau-stan.com/titres-tarifs/tous-les-titres","checkedAt":"2026-12-28","flat":true},
 {"network":"STAN Nancy","operatorPattern":"^STAN \\(Métropole du Grand Nancy\\)$","modes":["Bus","Tram","Trolleybus"],"amount":0,"currency":"EUR","product":"Citadine 1 gratuite · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-08-01","validUntil":"2027-01-31","source":"https://www.reseau-stan.com/loffre-de-transport/gratuite","checkedAt":"2026-12-28","flat":true,"includeLines":"^Citadine\\s*1$"},
 {"network":"Colibri Toul","operatorPattern":"^Colibri \\(CC Terres Touloises\\)$","modes":["Bus"],"excludeLines":"(?:TIM|navette|TSR|TAD|scolaire|TPMR)","amount":1.1,"currency":"EUR","product":"Pass 1 trajet acheté auprès du conducteur · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.reseau-colibri.fr/tarifs.jsp","checkedAt":"2026-12-28","flat":true},
 {"network":"Colibri Toul","operatorPattern":"^Colibri \\(CC Terres Touloises\\)$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navette centre-ville TIM gratuite","validFrom":"2026-04-01","validUntil":"2026-12-31","source":"https://www.intramuros.org/publication/actualite/826411","checkedAt":"2026-12-02","flat":true,"includeLines":"^TIM$"},
 {"network":"Sylvia Saint-Dié urbain","operatorPattern":"^SYLVIA \\(CA Saint Di[ée] des Vosges\\)$","modes":["Bus"],"includeLines":"^(?:L\\s*)?[1-5]$","amount":1,"currency":"EUR","product":"Ticket unitaire urbain; correspondances 60 min; aller-retour interdit · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://sylvia.saint-die-des-vosges.fr/mon-voyage/nos-tarifs/","checkedAt":"2026-12-28","flat":true},
 {"network":"Sylvia Saint-Dié interurbain","operatorPattern":"^SYLVIA \\(CA Saint Di[ée] des Vosges\\)$","modes":["Bus"],"includeLines":"^(?:L\\s*)?1[12]$","amount":2,"currency":"EUR","product":"Ticket interurbain; correspondances 90 min; aller-retour interdit · tarif relu le 28/12/2026","validityMinutes":90,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://sylvia.saint-die-des-vosges.fr/mon-voyage/nos-tarifs/?ligne=interurbain","checkedAt":"2026-12-28","flat":true},
 {"network":"Imagine Épinal","operatorPattern":"^Imagine \\(CA d['’][ÉE]pinal\\)$","modes":["Bus"],"includeLines":"^(?:[1-8]|11|12)$","amount":1,"currency":"EUR","product":"Ticket unitaire bus et car, correspondances 1 h · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://booje.fr/tarifs-2/tarifs-par-service/tarifs-imagine/","checkedAt":"2026-12-28","flat":true},
 {"network":"TCAT Troyes","operatorPattern":"^TCAT(?: \\(CA Troyes Champagne Métropole\\))?$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR|TAD|scolaire)","amount":1.50,"currency":"EUR","product":"Ticket unitaire numérique ou préacheté, correspondances 1 h; dépannage à bord 2 EUR · tarif 2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-06-30","source":"https://tcat.fr/titres-et-tarifs/la-gamme-tarifaire/","checkedAt":"2027-01-01","flat":true},
 {"network":"Linggo Langres","operatorPattern":"^Linggo En Ville(?: \\(PETR du pays de Langres\\))?$","modes":["Bus"],"includeLines":"^[ABC]$","amount":1.2,"currency":"EUR","product":"Ticket unitaire lignes régulières, vendu à bord · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://linggo.fr/nos-services/en-ville/","checkedAt":"2026-12-28","flat":true},
 {"network":"Intercom Sens","operatorPattern":"^Intercom(?:['’]Sens)? \\(Sens\\)$","modes":["Bus"],"excludeLines":"(?:cartobus|tad|scolaire|TPMR)","amount":1.4,"currency":"EUR","product":"Ticket unitaire, correspondances et aller-retour 1 h · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-02-27","validUntil":"2027-01-31","source":"https://www.viamobigo.fr/fr/titres-et-tarifs/7/Fare/intercom-ticket-a-lunite/18?PartnerId=0&Profile=All","checkedAt":"2026-12-28","flat":true},
 {"network":"Ça roule Autun","operatorPattern":"^(?:TEA|[ÇC]a roule(?: / TEA)?) \\(Autun\\)$","modes":["Bus"],"includeLines":"^A[123]?$","amount":1,"currency":"EUR","product":"Ticket unitaire lignes A, A1, A2, A3; réservation selon ligne · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-03","source":"https://www.caroule-mobilites.fr/se-deplacer/voyager-en-regle/","checkedAt":"2026-12-28","flat":true},
 {"network":"monRéZO Creusot Montceau","operatorPattern":"^monr[ée]zo(?: \\((?:Le )?Creusot(?:[ –-]+Montceau(?:-les-Mines)?)?\\))?$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR|TAD|scolaire|TGV)","amount":1.2,"currency":"EUR","product":"Ticket unitaire, espèces ou application Némo, correspondances 1 h · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.monrezo.org/tarifs-et-titres/","checkedAt":"2026-12-28","flat":true},
 {"network":"évolitY Montbéliard","operatorPattern":"^[ée]volity(?: \\(Montb[ée]liard\\))?$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR|TAD|scolaire|access)","amount":1,"currency":"EUR","product":"Pass 1 voyage numérique, correspondances 1 h","validityMinutes":60,"validFrom":"2026-01-01","validUntil":"2026-12-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-evolity","checkedAt":"2026-12-02","flat":true},
 {"network":"Optymo Belfort","operatorPattern":"^Optymo(?: \\(Belfort\\))?$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR|TAD|scolaire)","amount":1.2,"currency":"EUR","product":"Ticket numérique 1 trajet via SNCF Connect, valable 1 h","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2026-12-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-optymo","checkedAt":"2026-12-02","flat":true},
{"network":"Twisto Caen","operatorPattern":"^Twisto(?: Caen| \\(Caen la mer\\))?$","modes":["Bus","Tram"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.6,"currency":"EUR","product":"Ticket 1 heure, correspondances illimitées pendant l’heure (Twisto et Nomad dans Caen la mer) · tarif relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-twisto","checkedAt":"2027-01-02","flat":true},
{"network":"Fil Bleu Tours","operatorPattern":"^Fil Bleu(?: \\(Tours(?: Métropole)?\\)| Tours)?$","modes":["Bus","Tram"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.6,"currency":"EUR","product":"Ticket 1 voyage, 1 h correspondances incluses · tarif relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-filbleu","checkedAt":"2027-01-02","flat":true},
{"network":"Agglobus Bourges","operatorPattern":"^Agglobus(?: \\(Bourges\\)| Bourges)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre · tarif relu le 02/01/2027","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-agglobus","checkedAt":"2027-01-02","flat":true},
{"network":"Setram Le Mans","operatorPattern":"^SETRAM(?: \\(Le Mans Métropole\\)| Le Mans)?$|^Setram(?: Le Mans)?$","modes":["Bus","Tram"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.5,"currency":"EUR","product":"Ticket 1 voyage, valable 1 h après la 1re validation · tarif relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-setram","checkedAt":"2027-01-02","flat":true},
{"network":"Tanlib Niort","operatorPattern":"^(?:CA du Niortais \\(bus\\)|Tanlib(?: \\(Niort\\)| Niort)?)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre · tarif relu le 02/01/2027","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-tanlib","checkedAt":"2027-01-02","flat":true},
{"network":"DK'Bus Dunkerque","operatorPattern":"^DK[’']?Bus(?: \\(Dunkerque\\)| Dunkerque)?$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre · tarif relu le 02/01/2027","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-dkbus","checkedAt":"2027-01-02","flat":true},
{"network":"STAS Saint-Étienne","operatorPattern":"^(?:STAS \\(Saint-[ÉE]tienne Métropole\\)|Réseau urbain STAS|SAINT-ETIENNE – STAS)$","modes":["Bus","Tram"],"excludeLines":"(?:TAD|TPMR|PMR|Handi|scolaire)","amount":1.6,"currency":"EUR","product":"1 voyage 1h30 (carte OùRA ou m-ticket Moovizy), correspondances comprises ; samedi gratuit (4 h – 1 h) jusqu’au 31/12/2027 · tarif relu le 02/01/2027","validityMinutes":90,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://boutique.reseau-stas.fr/titres-occasionnels.html","checkedAt":"2027-01-02","flat":true},
{"currency":"EUR","validFrom":"2027-01-01","validUntil":"2027-01-31","checkedAt":"2027-01-02","flat":true,"network":"liO car (Gard, Haute-Garonne, Lozère)","operatorPattern":"^(?:liO Occitanie \\(Gard, Lozère — limite Ardèche\\)|\\.liO 30|\\.liO 31|\\.liO 48)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire|SCO)","amount":2,"validityMinutes":120,"product":"Billet 1 voyage car liO, correspondances 2 h · relu le 02/01/2027","source":"https://www.lio-occitanie.fr/titres-et-tarifs/titres-et-tarifs-lio-car/"},
{"currency":"EUR","validFrom":"2027-01-01","validUntil":"2027-01-31","checkedAt":"2027-01-02","flat":true,"network":"ZOU ! Proximité","operatorPattern":"^(?:ZOU ! Proximité(?: \\(.*\\))?|ZOU Proximité \\(cars régionaux PACA\\))$","modes":["Bus"],"includeLines":"^[1-9][0-9]{2,3}$","amount":2.2,"validityMinutes":90,"product":"Billet 1 Voyage lignes Proximité (bus 100 à 9999), acheté avant de monter ; 2,60 € à bord · relu le 02/01/2027","source":"https://zou.maregionsud.fr/app/catalogue/description/2afee2dd-aa5d-43b8-af27-3183a3267943"},
{"network":"TréMA Mâcon","operatorPattern":"^(?:TréMA \\(Mâcon\\)|TréMA|TREMA|Réseau urbain TréMA)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire|Fil)","amount":1.3,"currency":"EUR","validityMinutes":60,"product":"Ticket TRéMA'1heure (aussi par carte bancaire à bord) · relu le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.transbus.org/actualite/actu-2026-05-macon-trema-open-payment-matawan.html","checkedAt":"2027-01-02","flat":true},
{"network":"Navettes Bourg-Saint-Maurice – Les Arcs","operatorPattern":"^Navettes Bourg-Saint-Maurice – Les Arcs$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navettes gratuites Bourg-Saint-Maurice et inter-stations des Arcs, hiver 2026-2027 · relu le 02/01/2027","validFrom":"2026-12-12","validUntil":"2027-04-24","source":"https://www.hautetarentaise.fr/cms_viewFile.php?idtf=254034&path=Guide-Mobilite-Hiver-2026-2027-interactif.pdf#page=13","checkedAt":"2027-01-02","flat":true},
{"network":"Skibus Vallée des Belleville","operatorPattern":"^Skibus Vallée des Belleville$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navettes gratuites Val Thorens – Les Menuires – Saint-Martin-de-Belleville, hiver 2026-2027 · relu le 02/01/2027","validFrom":"2026-12-05","validUntil":"2027-04-18","source":"https://www.valthorens.com/brochure/navette-gratuite-vallee/","checkedAt":"2027-01-02","flat":true},
{"network":"Valmobus","operatorPattern":"^Valmobus Valmorel$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navettes gratuites Valmobus (villages – station), hiver 2026-2027 · relu le 02/01/2027","validFrom":"2026-12-19","validUntil":"2027-04-10","source":"https://www.valmorel.com/guide-et-infos-pratiques/navettes/","checkedAt":"2027-01-02","flat":true},
{"network":"Navettes du Giffre","operatorPattern":"^(?:Navettes du Giffre|LES NAVETTES DU GIFFRE)$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navettes hivernales gratuites des Montagnes du Giffre · relu le 02/01/2027","validFrom":"2026-12-19","validUntil":"2027-04-18","source":"https://www.samoens.com/telechargements/horaires-de-bus-et-navettes/","checkedAt":"2027-01-02","flat":true},
{"network":"Méribus","operatorPattern":"^(?:Méribus|MERIBUS|Navette saisonnière Méribus)$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navettes gratuites de Méribel, saison d’hiver 2026-2027 · relu le 02/01/2027","validFrom":"2026-12-05","validUntil":"2027-04-18","source":"https://www.meribel.net/en/practical-information/navette-meribus/","checkedAt":"2027-01-02","flat":true},
{"network":"Skibus Courchevel","operatorPattern":"^(?:Skibus Courchevel|Navettes hivernales Skibus Courchevel|Transdev_savoie_courchevel)$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navettes gratuites reliant les villages de Courchevel · relu le 02/01/2027","validFrom":"2026-12-04","validUntil":"2027-04-18","source":"https://courchevel.com/fr/venir-et-se-deplacer-a-courchevel/","checkedAt":"2027-01-02","flat":true},
{"network":"Navettes Alpe d’Huez","operatorPattern":"^(?:Navettes Alpe d[’']Huez|Navettes hivernales de l'Alpe d'Huez|Autocars RESALP)$","modes":["Bus"],"amount":0,"currency":"EUR","product":"Navettes gratuites Resalp (Huez, Altiport, nocturne), hiver 2026-2027 · relu le 02/01/2027","validFrom":"2026-12-05","validUntil":"2027-04-25","source":"https://www.alpedhuez-resalp.com/","checkedAt":"2027-01-02","flat":true},
{"network":"TICO Montluel","operatorPattern":"^(?:TICO Montluel|MONTLUEL - TICO Bus)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.0,"currency":"EUR","product":"Trajet unitaire TICO bus (à bord ou oura.com) · relu le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.3cm.fr/18900-l-offre-de-transport.htm","checkedAt":"2027-01-02","flat":true},
{"network":"Colibri Miribel","operatorPattern":"^(?:Colibri Miribel|MIRIBEL - Colibri)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.0,"currency":"EUR","product":"Ticket 1 h avec correspondances, vendu à bord · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.cotiere-mobilite.com/decouvrir-co/colibri/","checkedAt":"2027-01-02","flat":true},
{"network":"Mont'bus Montmélian","operatorPattern":"^(?:Réseau urbain Mont'bus|cc-coeurdesavoie)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0.5,"currency":"EUR","product":"Ticket 1 jour vendu à bord de la navette Mont’bus · relu le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.coeurdesavoie.fr/4053-se-deplacer-en-transport-en-commun.htm","checkedAt":"2027-01-02","flat":true},
{"network":"ARV'i Cluses","operatorPattern":"^(?:Réseau urbain ARVI|Transdev Mont Blanc Bus)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire|LCFE)","amount":1.2,"currency":"EUR","product":"Ticket à l’unité (le passage), lignes urbaines hors Cluses – Carroz – Flaine · guide horaire 2026-2027, relu le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.arvi-mobilite.fr/content/uploads/2026/08/Guide-Horaire-ARVI-2026-2027.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"Saônibus Trévoux","operatorPattern":"^(?:Saônibus Trévoux|TREVOUX - Saônibus)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.0,"currency":"EUR","product":"Ticket unité (Communauté de communes Dombes Saône Vallée) · relu le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://ccdsv.fr/services-aux-habitants/mobilites/transports-en-commun-2/","checkedAt":"2027-01-02","flat":true},
{"network":"Le 37 Entre Bièvre et Rhône","operatorPattern":"^(?:Le 37 Péage-de-Roussillon|LE-PEAGE-DE-ROUSSILLON - Le 37)$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR|scolaire)","amount":1.0,"currency":"EUR","product":"Ticket unitaire vendu à bord, valable 90 minutes, correspondance autorisée, aller-retour interdit · relu le 02/01/2027","validityMinutes":90,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.st-clair-du-rhone.fr/wp-content/uploads/2025/12/fiche-pratique-TAD1-reseau-le37.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"ARCHE Agglo Le Bus","operatorPattern":"^(?:Le Bus Tain-Tournon|Réseau urbain Arche Agglo|TAIN-TOURNON - ARCHE AGGLO LE BUS)$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR|scolaire)","amount":1.0,"currency":"EUR","product":"Ticket unitaire, tarif unique pour les trajets à l’intérieur d’ARCHE Agglo · guide du 1er septembre 2026 au 31 août 2027, relu le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://media.archeagglo.fr/filer_public/cb/23/cb23c7d6-9dec-4a81-98bd-c1be95b25693/guide_transports_2026_2027_web_new.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"T'CAP Privas","operatorPattern":"^(?:T'CAP Privas|PRIVAS - T'CAP|Réseau urbain et scolaire T'CAP|T-CAP)$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR)","amount":1.0,"currency":"EUR","product":"Ticket unité (tarif unique sur les 42 communes) · fiche horaire à partir du 1er septembre 2026, relue le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.t-cap.mobi/assets/uploads/filemanager/M-GUIDETCAPHORAIRE-MAJ2026-2027_1.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"SMTUT Thiers","operatorPattern":"^(?:SMTUT Thiers|THIERS - SMTUT)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.0,"currency":"EUR","product":"Ticket à l’unité vendu à bord, valable la journée · relu le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.bus-smtut.com/tous-les-titres-de-transport","checkedAt":"2027-01-02","flat":true},
{"network":"Tout'enbus Aubenas","operatorPattern":"^(?:Tout'enbus Aubenas|AUBENAS - Tout'enbus)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.1,"currency":"EUR","product":"Ticket 1 trajet, non réutilisable : un ticket à chaque montée · tarifs inchangés 2026-2027, relus le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://toutenbus.fr/tarifs/","checkedAt":"2027-01-02","flat":true},
{"network":"TRA Mobilité Albertville","operatorPattern":"^(?:TRA Mobilité Albertville|ALBERTVILLE - TRA Mobilité)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.4,"currency":"EUR","product":"Ticket unitaire (Point Info Bus, e-boutique, dépositaires, à bord) · tarifs à compter du 1er septembre 2026, relus le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.mobilites-arlysere.fr/wp-content/uploads/2021/08/FH24-Arlysere.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"Chamonix Mobilité","operatorPattern":"^(?:Chamonix Bus|CHAMONIX - Chamonix Bus|Réseau urbain Chamonix|Chamonix Mobilite)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire|Nuit|N[1-9])","amount":1.7,"currency":"EUR","product":"Ticket unité 1 h acheté à l’avance (appli Chamonix Mobilité), 2,20 € à bord ; gratuit avec un forfait de ski de 4 h ou plus · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.chamonix.net/sites/default/files/Attachments/chamonix-bus-timetable-winter.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"ÉVA'D Évian","operatorPattern":"^(?:ÉVA'D Évian|EVIAN - ÉVA'D|Réseau urbain EVA'D|EVAD)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire|VEX)","amount":1.2,"currency":"EUR","product":"Ticket simple 1 h, vendu à bord, sur tout le réseau ÉVA’D (hors ligne VEX à 15 €) · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.evad.fr/voyageur-occasionnel/","checkedAt":"2027-01-02","flat":true},
{"network":"RLV Mobilités Riom","operatorPattern":"^(?:RLV Mobilités Riom|RIOM - RLV Mobilités)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.3,"currency":"EUR","product":"Ticket unité 1 h, correspondances comprises · guide RLV Mobilités à partir du 1er septembre 2025, relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://storage.googleapis.com/is-wp-150-prod/uploads-preprod/date_year/date_month/GUIDE-RLV-MOBILITES-SEPT-2025-BD.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"Proxim iTi","operatorPattern":"^(?:Proxim iTi Bonneville – La Roche|BONNEVILLE-LA ROCHE-REIGNIER-VIUZ - Proxim iTi)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.7,"currency":"EUR","product":"Ticket unité (pass 1 déplacement), correspondances possibles pendant 1 h 30 sur les lignes régulières · tarif à compter du 1er septembre 2024, relu le 02/01/2027","validityMinutes":90,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.proximiti.fr/tarifs-abonnements/lignes-regulieres-de-bus/","checkedAt":"2027-01-02","flat":true},
{"network":"Ruban Bourgoin-Jallieu","operatorPattern":"^(?:Ruban(?: Bourgoin-Jallieu)?|BOURGOIN-JALLIEU - Ruban)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.3,"currency":"EUR","product":"Ticket unité sur l’application SNCF Connect (1,50 € à bord) · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-ruban","checkedAt":"2027-01-02","flat":true},
{"network":"Arvan Bus 3CMA","operatorPattern":"^(?:Réseau urbain 3CMA|Arvan Bus)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.2,"currency":"EUR","product":"Ticket unité valable 2 heures (Cœur de Maurienne Arvan Bus) · relu le 02/01/2027","validityMinutes":120,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-3cma-bus","checkedAt":"2027-01-02","flat":true},
{"network":"Star Roanne","operatorPattern":"^(?:Star Roanne|ROANNE - Star)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.4,"currency":"EUR","product":"Ticket unité 1 h, allers-retours et correspondances ; réseau gratuit le samedi et le dimanche · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.bus-star.com/reservation-service-flexy/","checkedAt":"2027-01-02","flat":true},
{"network":"Ycéo Saint-Nazaire","operatorPattern":"^(?:Ycéo(?: Saint-Nazaire)?|YCEO)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire|Flex|Nuit|Access)","amount":1.5,"currency":"EUR","product":"Ticket 1h (appli, m-ticket, distributeur), correspondances incluses ; 2 € vendu à bord · tarifs unitaires inchangés au 1er juillet 2026, relus le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.yceo-mobilite.fr/mes-titres-et-tarifs/titres-transport/","checkedAt":"2027-01-02","flat":true},
{"network":"Oléane Les Sables-d’Olonne","operatorPattern":"^(?:OL[EÉ]ANE|Ol[ée]ane)(?: Les Sables-d[’']Olonne)?$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR|scolaire|Tramouette|Marinette|^M[1-9]$)","amount":1.5,"currency":"EUR","product":"Ticket 1h bus et transport sur réservation, correspondance comprise · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.oleane-mobilites.fr/titres-et-tarifs/tickets-pass-bus-et-tsr/","checkedAt":"2027-01-02","flat":true},
{"network":"TUL Laon","operatorPattern":"^Réseau urbain TUL$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.2,"currency":"EUR","product":"Ticket unité : 1 trajet dans l’heure, correspondances autorisées (à bord, agence, appli TUL•M) · guide 2025-2026, relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.tul-laon.fr/titres/tickets/ticket-unite","checkedAt":"2027-01-02","flat":true},
{"network":"Transvilles Valenciennes","operatorPattern":"^Transvilles(?: / SIMOUV \\(Valenciennes\\))?$","modes":["Bus","Tram"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.6,"currency":"EUR","product":"Trajet 1 h, correspondances incluses (carte bancaire sans contact ou ticket) ; payant de nouveau depuis le 1er janvier 2027 · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.transvilles.com/pass-cb/","checkedAt":"2027-01-02","flat":true},
{"network":"TUL Laval","operatorPattern":"^TUL(?: \\(Laval Agglomération\\)| Laval)?$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.3,"currency":"EUR","product":"Ticket unité valable 1 h, correspondance et aller-retour compris, vendu par les conducteurs · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.tul-laval.com/titres/titres-occasionnels/ticket-unite","checkedAt":"2027-01-02","flat":true},
{"network":"Filibus Chartres","operatorPattern":"^Filibus(?: \\(Chartres(?: Métropole)?\\)| Chartres)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.5,"currency":"EUR","product":"Titre unitaire 1 h, correspondance comprise, retour non autorisé (carte bancaire à bord ou distributeur) ; 1,80 € en dépannage · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://filibus.fr/tarif/?freq=THM_FARE_4&rub_code=7&thm_import_id=THM_FARE_14","checkedAt":"2027-01-02","flat":true},
{"network":"Astuce Rouen","operatorPattern":"^Astuce(?: \\(Métropole Rouen Normandie\\)| Rouen)$","modes":["Bus","Tram","Métro"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.8,"currency":"EUR","product":"Titre 1 voyage valable 1 h sur tout le réseau Astuce (SMS V1 au 93000 au même prix) ; samedi gratuit avec le titre gratuit · guide des tarifs 2025-2026, relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://media-prd.myastuce.fr/uploads/assets/Guide_des_tarifs_2025_2026_8cde119899.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"Izilo Lorient","operatorPattern":"^Izilo(?: \\(Lorient Agglomération\\)| Lorient)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.5,"currency":"EUR","product":"1 voyage valable 1 h, correspondances comprises · prix au 01/01/2026 (Lorient Agglomération), relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.lorient-agglo.bzh/vos-services/transports/","checkedAt":"2027-01-02","flat":true},
{"network":"Idelis Pau","operatorPattern":"^Idelis(?: \\(Pau Béarn Pyrénées\\))?$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.2,"currency":"EUR","product":"1 déplacement acheté à l’avance (agence, relais, distributeur, appli Modalis ; carte bancaire sur la ligne F), valable 1 h ; 1,50 € ou 1,70 € à bord · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.idelis.fr/tarifs/titres-de-transport-et-tarifs/tous-les-titres","checkedAt":"2027-01-02","flat":true},
{"network":"TADAO Artois","operatorPattern":"^(?:TADAO(?: Lens-Liévin)?)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau entièrement gratuit depuis le 1er janvier 2026, sans titre ni abonnement · relu le 02/01/2027","validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.artois-mobilites.fr/le-reseau-tadao/la-politique-tarifaire/","checkedAt":"2027-01-02","flat":true},
{"network":"Vitalis Poitiers","operatorPattern":"^Vitalis(?: \\(Grand Poitiers\\))?$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.8,"currency":"EUR","product":"1 voyage 1h30 (carte Vpass, billet), 2,10 € à bord ; gratuit le mercredi 13 h – 19 h et du samedi 4 h au dimanche 4 h · tarifs au 1er juillet 2026, relus le 02/01/2027","validityMinutes":90,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://img-scoop-cms.airweb.fr/uploads/sites/3/CGVU-01072026.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"Kicéo Vannes","operatorPattern":"^(?:KICEO \\(Vannes\\)|Kic[ée]o(?: Vannes| \\(Vannes Agglomération\\))?)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.5,"currency":"EUR","product":"Ticket 1 voyage 1 h (KorriGo, QR code ou carte bancaire sans contact), 2 € vendu par le conducteur · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.kiceo.fr/les-titres-occasionnels/","checkedAt":"2027-01-02","flat":true},
{"network":"Irigo Angers","operatorPattern":"^(?:Irigo \\(Angers Loire Métropole\\)|IRIGO Angers|IRIGO)$","modes":["Bus","Tram"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.7,"currency":"EUR","product":"Ticket 1 voyage (distributeur, M-Ticket, agence), 2 € en dépannage à bord · guide des tarifs juillet 2026, relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://files.irigo.fr/s3fs-public/fichiers/documents/Guide%20tarifaire%202026%20WEB.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"Bibus Brest","operatorPattern":"^Bibus(?: \\(Brest Métropole\\)| Brest)?$","modes":["Bus","Tram","Téléphérique"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.7,"currency":"EUR","product":"Ticket unité valable 1 heure (bus, tram, téléphérique) · gamme tarifaire Bibus, relue le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://files2.bibus.fr/s3fs-public/documents/Gamme%20tarifaire%20Bibus.pdf","checkedAt":"2027-01-02","flat":true},
{"network":"LiA Le Havre","operatorPattern":"^LiA(?: \\(Le Havre Seine Métropole\\)| Le Havre)?$","modes":["Bus","Tram","Funiculaire"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.8,"currency":"EUR","product":"Titre 1 heure (bus, tramway, funiculaire), à valider à chaque montée · tarifs au 1er décembre 2025, relus le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.transports-lia.fr/fr/titre-1-heure","checkedAt":"2027-01-02","flat":true},
{"network":"Citéa Valence","operatorPattern":"^Cit[ée]a(?: \\(Valence Romans Mobilités\\))?$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.4,"currency":"EUR","product":"Billet unité vendu à bord, valable 1 h (ni aller-retour ni parcours successif sur la même ligne) · relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.valenceromansmobilites.fr/tarifs-abonnements/bus/","checkedAt":"2027-01-02","flat":true},
{"network":"TUB Saint-Brieuc","operatorPattern":"^TUB Saint-Brieuc$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.5,"currency":"EUR","product":"Ticket à l’unité, 1 h, correspondance possible dans l’heure · tarif relu le 02/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-tub","checkedAt":"2027-01-02","flat":true},
{"network":"Choletbus","operatorPattern":"^Choletbus(?: \\(Cholet Agglomération\\))?$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":1.5,"currency":"EUR","product":"Titre 1 Voyage · tarif relu le 02/01/2027","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-choletbus","checkedAt":"2027-01-02","flat":true},
{"network":"Figeac Le Bus","operatorPattern":"^Figeac – Le Bus$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-bus","checkedAt":"2027-01-02","flat":true},
{"network":"L'Agglo en Bus Gap","operatorPattern":"^(?:L'Agglo en Bus \\(Gap\\)|Réseau urbain L'Agglo en Bus)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-lagglo-en-bus","checkedAt":"2027-01-02","flat":true},
{"network":"Évidence Cahors","operatorPattern":"^Évidence \\(Grand Cahors\\)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-evidence","checkedAt":"2027-01-02","flat":true},
{"network":"Libellus Castres","operatorPattern":"^(?:Libellus \\(Castres\\)|Réseau urbain Libellus)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-libellus","checkedAt":"2027-01-02","flat":true},
{"network":"T'MM Neuves-Maisons","operatorPattern":"^(?:T'MM \\(CC Moselle et Madon\\)|Réseau urbain T'MM)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-tmm","checkedAt":"2027-01-02","flat":true},
{"network":"Imag'in Calais","operatorPattern":"^Sitac \\(Calais\\)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-imagin","checkedAt":"2027-01-02","flat":true},
{"network":"tic Compiègne","operatorPattern":"^TIC \\(Compiègne\\)$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-tic","checkedAt":"2027-01-02","flat":true},
{"network":"Bastibus Villefranche-de-Rouergue","operatorPattern":"^Bastibus Villefranche-de-Rouergue$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-bastibus","checkedAt":"2027-01-02","flat":true},
{"network":"Élios Grand Villeneuvois","operatorPattern":"^Elios Grand Villeneuvois$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-elios","checkedAt":"2027-01-02","flat":true},
{"network":"i'Bus Bernay","operatorPattern":"^I[’']BUS Bernay$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-ibus","checkedAt":"2027-01-02","flat":true},
{"network":"Horizon Châteauroux","operatorPattern":"^HORIZON Châteauroux$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-horizon","checkedAt":"2027-01-02","flat":true},
{"network":"Brévibus Saint-Brevin","operatorPattern":"^Brévibus$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-brevibus","checkedAt":"2027-01-02","flat":true},
{"network":"Linéotim Morlaix","operatorPattern":"^Linéotim Morlaix urbain$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-lineotim","checkedAt":"2027-01-02","flat":true},
{"network":"May'bus Mayenne","operatorPattern":"^Réseau urbain May'bus$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-maybus","checkedAt":"2027-01-02","flat":true},
{"network":"Vit'o Bus Vitré","operatorPattern":"^Réseau urbain Vitobus$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-vitobus","checkedAt":"2027-01-02","flat":true},
{"network":"Dinamo Dinan","operatorPattern":"^Réseau urbain Dinamo$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-dinamo","checkedAt":"2027-01-02","flat":true},
{"network":"Lib'bus Noyon","operatorPattern":"^Réseau urbain Lib'Bus$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-lib-bus","checkedAt":"2027-01-02","flat":true},
{"network":"Tohm Pont-Sainte-Maxence","operatorPattern":"^TOHM Oise et Halatte · lignes régulières$","modes":["Bus"],"excludeLines":"(?:TAD|TPMR|PMR|scolaire)","amount":0,"currency":"EUR","product":"Réseau gratuit pour tous, sans titre (catalogue SNCF Connect, relu le 02/01/2027)","validityMinutes":null,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-tohm","checkedAt":"2027-01-02","flat":true},
{"network":"Optymo Belfort","operatorPattern":"^Optymo(?: \\(Belfort\\))?$","modes":["Bus"],"excludeLines":"(?:TPMR|PMR|TAD|scolaire)","amount":1.2,"currency":"EUR","product":"Ticket numérique 1 trajet via SNCF Connect, valable 1 h · tarif relu le 01/01/2027","validityMinutes":60,"validFrom":"2027-01-01","validUntil":"2027-01-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-optymo","checkedAt":"2027-01-01","flat":true},
 {"network":"Moova Vesoul","operatorPattern":"^Moova \\(Vesoul\\)$","modes":["Bus"],"excludeLines":"(?:flexo|access|tad|scolaire)","amount":1,"currency":"EUR","product":"Ticket unité, correspondances 1 h · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.viamobigo.fr/fr/titres-et-tarifs/7/Fare/moova-ticket-unite/303","checkedAt":"2026-12-28","flat":true},
 {"network":"ECLA Mobilités","operatorPattern":"^(?:Tallis|ECLA(?: Mobilit[ée]s)?) \\(Lons(?:-le-Saunier)?\\)$","modes":["Bus"],"includeLines":"^(?:[1-4]|Navette urbaine|TAD urbain)$","amount":1.5,"currency":"EUR","product":"Pass 1 voyage urbain, correspondances 1 h · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.ecla-mobilites.fr/tarifs/titres-et-tarifs/tous-les-titres/","checkedAt":"2026-12-28","flat":true},
 {"network":"ECLA Mobilités","operatorPattern":"^(?:Tallis|ECLA(?: Mobilit[ée]s)?) \\(Lons(?:-le-Saunier)?\\)$","modes":["Bus"],"includeLines":"^TAD p[ée]riurbain$","amount":3,"currency":"EUR","product":"Pass 1 voyage TAD périurbain, réservation nécessaire · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.ecla-mobilites.fr/tarifs/titres-et-tarifs/tous-les-titres/","checkedAt":"2026-12-28","flat":true},
 {"network":"Grandole Mobilités","operatorPattern":"^Grandole(?: Mobilit[ée]s)? \\(Dole\\)$","modes":["Bus"],"excludeLines":"(?:flexi|senior|sénior|scolaire|junior|tad)","amount":1,"currency":"EUR","product":"Ticket unitaire, correspondances 1 h · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.grandole-mobilites.fr/tarifs","checkedAt":"2026-12-28","flat":true},
 {"network":"Ginko Besançon","operatorPattern":"^Ginko \\(Besan[çc]on\\)$","modes":["Bus","Tram"],"excludeLines":"(?:gare|diabolo|clinique|access|tad)","amount":1.4,"currency":"EUR","product":"PASS carte bancaire 1h, samedi gratuit · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.ginko.voyage/tarifs/titres-et-tarifs/tous-les-titres/","checkedAt":"2026-12-28","flat":true},
 {"network":"Divia Dijon","operatorPattern":"^Divia(?: Mobilités)?(?: \\(Dijon\\))?$","modes":["Bus","Tram"],"excludeLines":"(?:city|navette|diviacc[eè]s)","amount":2,"currency":"EUR","product":"Paiement bancaire sans contact à bord, correspondances 1 h · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://information.divia.fr/titres-et-tarifs/ou-acheter-mon-titre/bus-tram/","checkedAt":"2026-12-28","flat":true},
 {"network":"Côte&Bus Beaune","operatorPattern":"^(?:C[ôo]te\\s*(?:&|et)\\s*Bus|C[ôo]t['’]Bus) \\(Beaune\\)$","modes":["Bus"],"includeLines":"^(?:1|2|4|B1|B2|C2|10|12|14|16|20|LR\\s*113)$","amount":1,"currency":"EUR","product":"Ticket unitaire","validFrom":"2026-12-02","validUntil":"2026-12-31","source":"https://www.sncf-connect.com/catalogue/description/reseau-cote-bus","checkedAt":"2026-12-02","flat":true},
 {"network":"AuxR_M le bus (Auxerre)","operatorPattern":"^(?:L[ée]o \\(Auxerre\\)|AuxR_M le bus(?: \\(Auxerre\\))?)$","modes":["Bus"],"amount":1.5,"currency":"EUR","product":"Ticket unitaire plein tarif, espèces ou carte bancaire à bord · tarif relu le 28/12/2026","validFrom":"2026-01-01","validUntil":"2027-01-31","source":"https://www.auxrmlebus.com/tarifs/","checkedAt":"2026-12-28","flat":true},
 {"network":"Tanéo Nevers","operatorPattern":"^Tan[ée]o \\(Nevers\\)$","modes":["Bus"],"amount":1.4,"currency":"EUR","product":"Ticket Solo sans contact ou e-ticket ; 2 € auprès du conducteur ; correspondances 1 h · tarif relu le 28/12/2026","validityMinutes":60,"validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.taneo-bus.fr/titres-tarifs/tarifs-et-titres-de-transport","checkedAt":"2026-12-28","flat":true},
 {"network":"Cars Mobigo Saône-et-Loire","operatorPattern":"^Mobigo Saône-et-Loire \\(71\\)$","modes":["Bus"],"includeLines":"^(?:(?:LR|TAD)\\s*)?(?:70[1-6]|709|71[0-5]|71[7-9]|75[1-3]|123|129|318)$","amount":2,"currency":"EUR","product":"Ticket unitaire car, sans correspondance gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.viamobigo.fr/fr/titres-et-tarifs/7/Fare/mobigo-ticket-unitaire/467","checkedAt":"2026-12-28","flat":true},
 {"network":"Cars Mobigo Jura","operatorPattern":"^Mobigo Jura \\(39\\)$","modes":["Bus"],"amount":2,"currency":"EUR","product":"Ticket unitaire car, sans correspondance gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.viamobigo.fr/fr/titres-et-tarifs/7/Fare/mobigo-ticket-unitaire/476","checkedAt":"2026-12-28","flat":true},
 {"network":"Cars Mobigo Doubs","operatorPattern":"^Mobigo Doubs \\(25\\)$","modes":["Bus"],"includeLines":"^(?:LR\\s*)?20[1-9]$","amount":2,"currency":"EUR","product":"Ticket unitaire car, sans correspondance gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.viamobigo.fr/fr/titres-et-tarifs/7/Fare/mobigo-ticket-unitaire/476","checkedAt":"2026-12-28","flat":true},
 {"network":"Cars Mobigo Côte-d’Or","operatorPattern":"^Mobigo Côte-d[’'‘]Or \\(21\\)$","modes":["Bus"],"includeLines":"^(?:(?:LR|TAD)\\s*)?(?:10[1-9]|11[0-9]|12[0-9]|15[0129]|300|705|813)$","amount":2,"currency":"EUR","product":"Ticket unitaire car; exception navettes centre-ville Dijon non intégrée · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.viamobigo.fr/fr/titres-et-tarifs/7/Fare/mobigo-ticket-unitaire/461","checkedAt":"2026-12-28","flat":true},
 {"network":"Cars Mobigo Haute-Saône","operatorPattern":"^Mobigo Haute-Saône \\(70\\)$","modes":["Bus"],"amount":2,"currency":"EUR","product":"Ticket unitaire car, sans correspondance gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.viamobigo.fr/fr/titres-et-tarifs/7/Fare/mobigo-ticket-unitaire/476","checkedAt":"2026-12-28","flat":true},
 {"network":"Cars Mobigo Yonne","operatorPattern":"^Mobigo Yonne \\(89\\)$","modes":["Bus"],"amount":2,"currency":"EUR","product":"Ticket unitaire car, sans correspondance gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.viamobigo.fr/fr/titres-et-tarifs/7/Fare/mobigo-ticket-unitaire/467","checkedAt":"2026-12-28","flat":true},
 {"network":"Cars Mobigo Nièvre","operatorPattern":"^Mobigo Nièvre \\(58\\)$","modes":["Bus"],"amount":2,"currency":"EUR","product":"Ticket unitaire car, sans correspondance gratuite · tarif relu le 28/12/2026","validFrom":"2026-12-02","validUntil":"2027-01-31","source":"https://www.viamobigo.fr/fr/titres-et-tarifs/7/Fare/mobigo-ticket-unitaire/476","checkedAt":"2026-12-28","flat":true},
 {network:'Tignes',operatorPattern:'^Tignes · Circuit 2100$',modes:['Bus'],includeLines:'^2100$',amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-05-02',source:'https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_2100_HIVER.pdf',checkedAt:'2026-12-01',flat:true},
 {network:'Tignes',operatorPattern:'^Tignes · Circuit 1800$',modes:['Bus'],includeLines:'^1800$',amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-05-02',source:'https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_1800_HIVER.pdf',checkedAt:'2026-12-01',flat:true},
 {network:'Tignes',operatorPattern:'^Tignes · Circuit 1550$',modes:['Bus'],includeLines:'^1550$',amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-05-02',source:'https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_1550_HIVER.pdf',checkedAt:'2026-12-01',flat:true},
 {network:'Tignes',operatorPattern:'^Navettes Tignes$',modes:['Bus'],
  includeLines:'^(?:1550|1800|2100)$',amount:0,currency:'EUR',product:'Navette gratuite',
  validFrom:'2026-11-27',validUntil:'2026-12-11',source:'https://www.tignes.net/guide-station/mobilite/se-deplacer',checkedAt:'2026-12-01',flat:true},
 {network:'Tignes',operatorPattern:'^Navettes Tignes$',modes:['Bus'],
  includeLines:'^(?:1550|1800|2100)$',amount:0,currency:'EUR',product:'Navette gratuite de la station, saison d’hiver 2026-2027',
  validFrom:'2026-12-12',validUntil:'2027-05-02',source:'https://www.transbus.org/reseaux/73320.html ; https://www.skiinfo.fr/alpes-du-nord/tignes/evenements.html',checkedAt:'2027-01-01',flat:true},
 {network:'Valbus',operatorPattern:'^Navettes Val-d[’\\x27]Isère$',modes:['Bus'],
  includeLines:'^(?:B|J|RD|RT)$',amount:0,currency:'EUR',product:'Navette gratuite',
  validFrom:'2026-11-28',validUntil:'2027-05-02',source:'https://www.mairie-valdisere.fr/vie-quotidienne/se-deplacer/vos-trajets-du-quotidien/',checkedAt:'2026-12-01',flat:true},
 {network:'Tignes – Val d’Isère',operatorPattern:'^(?:Navettes Tignes|Navettes Val-d[’\x27]Isère)$',modes:['Bus'],
  includeLines:'^Navette liaison$',amount:0,currency:'EUR',product:'Navette gratuite',
  validFrom:'2026-11-28',validUntil:'2027-05-02',source:'https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_VDI_HIVER.pdf',checkedAt:'2026-12-01',flat:true},
 {network:'Haute-Tarentaise',operatorPattern:'^Haute-Tarentaise · Sainte-Foy – Villaroger$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-19',validUntil:'2027-01-03',source:'https://www.saintefoy-tarentaise.fr/wp-content/uploads/2026/11/Horaire-navette-Sainte-Foy-hiver.pdf#page=2',checkedAt:'2026-12-01',flat:true},
 {network:'Haute-Tarentaise',operatorPattern:'^Haute-Tarentaise · Sainte-Foy – Villaroger$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2027-02-06',validUntil:'2027-03-07',source:'https://www.saintefoy-tarentaise.fr/wp-content/uploads/2026/11/Horaire-navette-Sainte-Foy-hiver.pdf#page=2',checkedAt:'2026-12-01',flat:true},
 {network:'Haute-Tarentaise',operatorPattern:'^Haute-Tarentaise · Sainte-Foy – Villaroger$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2027-04-03',validUntil:'2027-04-18',source:'https://www.saintefoy-tarentaise.fr/wp-content/uploads/2026/11/Horaire-navette-Sainte-Foy-hiver.pdf#page=2',checkedAt:'2026-12-01',flat:true},
 {network:'Sainte-Foy-Tarentaise',operatorPattern:'^Sainte-Foy · Navette Village$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-04-25',source:'https://www.saintefoy-tarentaise.fr/wp-content/uploads/2026/11/Horaire-navette-Sainte-Foy-hiver.pdf',checkedAt:'2026-12-01',flat:true},
 {network:'Cars Région Savoie',operatorPattern:'^Cars Région Savoie · S80 Bourg-Saint-Maurice – La Rosière$',modes:['Bus'],includeLines:'^S80$',amount:3,currency:'EUR',
  product:'Aller simple plein tarif',validFrom:'2026-12-12',validUntil:'2027-04-17',
  source:'https://www.larosiere.net/wp-content/uploads/2026/10/horaires-26-27-VD.pdf',checkedAt:'2026-11-30',flat:true},
 {network:'Haute-Tarentaise',operatorPattern:'^Haute-Tarentaise · Séez – Les Écudets$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-19',validUntil:'2027-03-28',
  source:'https://seez.fr/vivre-a-seez/transports/',checkedAt:'2026-11-30',flat:true},
 {network:'Haute-Tarentaise',operatorPattern:'^Haute-Tarentaise · Bourg-Saint-Maurice – Séez$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-04-30',
  source:'https://seez.fr/vivre-a-seez/transports/',checkedAt:'2026-11-30',flat:true},
 {network:'Les Arcs',operatorPattern:'^Les Arcs · Arc 1800 – Chantel$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-04-24',
  source:'https://www.hautetarentaise.fr/cms_viewFile.php?idtf=254034&path=Guide-Mobilite-Hiver-2026-2027-interactif.pdf#page=11',checkedAt:'2026-11-30',flat:true},
 {network:'Les Arcs',operatorPattern:'^Les Arcs · Arc 1600 – Courbaton$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-04-24',
  source:'https://www.hautetarentaise.fr/cms_viewFile.php?idtf=254034&path=Guide-Mobilite-Hiver-2026-2027-interactif.pdf#page=13',checkedAt:'2026-11-30',flat:true},
 {network:'Les Arcs',operatorPattern:'^Les Arcs · Arc 1600 – Arc 1950/2000$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-04-24',
  source:'https://www.hautetarentaise.fr/cms_viewFile.php?idtf=254034&path=Guide-Mobilite-Hiver-2026-2027-interactif.pdf#page=13',checkedAt:'2026-11-30',flat:true},
 {network:'Les Arcs',operatorPattern:'^Les Arcs · Arc 1600 – Arc 1800$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-04-24',
  source:'https://www.hautetarentaise.fr/cms_viewFile.php?idtf=254034&path=Guide-Mobilite-Hiver-2026-2027-interactif.pdf#page=13',checkedAt:'2026-11-30',flat:true},
 {network:'Haute-Tarentaise',operatorPattern:'^Haute-Tarentaise · Bourg-Saint-Maurice – Landry$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-04-24',
  source:'https://www.hautetarentaise.fr/cms_viewFile.php?idtf=254034&path=Guide-Mobilite-Hiver-2026-2027-interactif.pdf#page=13',checkedAt:'2026-11-30',flat:true},
 {network:'Peisey-Vallandry',operatorPattern:'^Peisey-Vallandry · Nordic Express$',modes:['Bus'],includeLines:'^(?:[BCD]|B bis)$',amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-04-24',source:'https://www.peisey-vallandry.com/brochures-plans.html',checkedAt:'2026-11-30',flat:true},
 // Navettes hivernales gratuites, sources officielles des stations.
 {network:'Les 2 Alpes',operatorPattern:'^Les 2 Alpes · lignes 1 à 8$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-11-28',validUntil:'2027-05-02',
  source:'https://www.mairie2alpes.fr/mon-quotidien/transport-et-stationnement/navettes-gratuites/',checkedAt:'2026-11-30',flat:true},
 {network:'La Plagne (altitude)',operatorPattern:'^La Plagne · navettes d.altitude$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-12',validUntil:'2027-04-25',
  source:'https://www.la-plagne.com/decouvrir-la-plagne/pratique/navettes-liaisons/navettes-liaisons-en-altitude',checkedAt:'2026-11-30',flat:true},
 {network:'La Plagne (Montalbert)',operatorPattern:'^La Plagne · Aime Gare – Montalbert$',modes:['Bus'],amount:0,currency:'EUR',
  product:'Navette gratuite',validFrom:'2026-12-13',validUntil:'2027-04-16',
  source:'https://www.la-plagne.com/decouvrir-la-plagne/pratique/navettes-liaisons/navettes-et-liaisons-a-la-plagne-montalbert',checkedAt:'2026-11-30',flat:true},
 // Haute-Savoie : tarif PLAT OFFICIEL sur les seules lignes listées dans la grille
 // régionale « Tarifs au 1er mars 2026 », mise à jour septembre 2026.
 // ATTENTION : Y02/Y21/Y22/Y51/Y62/Y63/272/274 disposent de grilles séparées et sont exclus.
 {network:'Cars Région Haute-Savoie (lignes à tarif plat)',operatorPattern:'^cars\\s*r[ée]gion\\s*haute[- ]savoie$',modes:['Bus'],
  includeLines:'^Y(?:13|0[34]|8[1-6]|9[1-4])$',amount:1.70,currency:'EUR',
  product:'1 voyage plein tarif, lignes Y13/Y03/Y04/Y81–Y86/Y91–Y94 exclusivement',
  validFrom:'2026-03-01',validUntil:'2026-12-31',
  source:'https://storage.googleapis.com/is-wp-170-prod/uploads-prod/2026/08/cars_region_haute_savoie_tarifs_MAJ-septembre_2026_Y13-03-04-81-82-83-84-85-86-91-92-93-94.pdf',
  checkedAt:'2026-11-13',flat:true},
 // Sibra (Grand Annecy) : CGV « Règlement bus et cars 2026/2027 », gamme applicable à partir du 01/07/2026
 // sur l'ensemble du réseau : 1 voyage vendu sans support (rechargement / achat digital) 2,00 € ; à bord 2,50 € ;
 // valable 1 h, correspondances comprises. Vérifié le 13/11/2026.
 {network:'Sibra',operatorPattern:'^sibra(\\s+annecy)?$',modes:['Bus'],amount:2.00,currency:'EUR',
  product:'1 voyage (achat digital ou rechargement ; 2,50 € à bord), 1 h correspondances comprises',validityMinutes:60,
  validFrom:'2026-07-01',validUntil:'2027-06-30',source:'https://www.sibra.fr/app/uploads/2026/07/Reglement_BUS_CARS_CGV_01072026_3.pdf',
  checkedAt:'2026-11-13',flat:true},
 // RTM (Marseille, zone bleue : Marseille, Allauch, Plan-de-Cuques, Septèmes) : grille officielle RTM « DOPEX 11/26 »
 // en vigueur au 01/11/2026 (PDF fourni par le convoyeur, tout public) : ticket Solo 2,00 € (sans carte), 1,60 € avec
 // recharge sur lacarte, 2,50 € à bord du bus ; valable 1 h en correspondance (grille RTM : « validable 1h en correspondance »).
 // Prix retenu : Solo 2,00 € (toujours disponible, sans support). Vérifié le 18/11/2026.
 {network:'RTM',operatorPattern:'^rtm\\b',modes:['Bus','Tram','Métro'],amount:2.00,currency:'EUR',
  product:'ticket Solo 1 voyage (1,60 € sur lacarte, 2,50 € à bord), 1 h correspondances comprises, zone bleue',validityMinutes:60,
  validFrom:'2026-11-01',validUntil:'2027-06-30',source:'https://www.rtm.fr/ — grille tarifaire RTM DOPEX 11/26 en vigueur au 01/11/2026',
  checkedAt:'2026-11-18',flat:true},
 // Lignes d'Azur (Nice, tram + bus urbains) : « Guide des tarifs » édition octobre 2026 (PDF fourni par le convoyeur) :
 // Solo 1 voyage 1,70 € (téléphone / carte), 2,00 € Solo Secours à bord ; correspondances dans les 74 min après la 1re validation.
 // Hors lignes à tarification spécifique (aéroport, interurbain Ticket Azur 2,50 €). Vérifié le 18/11/2026.
 {network:"Lignes d'Azur",operatorPattern:'^lignes d.azur\\b',modes:['Bus','Tram'],amount:1.70,currency:'EUR',
  product:'Solo 1 voyage (2,00 € à bord), correspondances 74 min, lignes urbaines hors tarification spécifique',validityMinutes:74,
  validFrom:'2026-10-01',validUntil:'2027-06-30',source:'https://www.lignesdazur.com/ — Guide des tarifs Lignes d\u2019Azur, édition octobre 2026',
  checkedAt:'2026-11-18',flat:true},
 // 01/01/2027 : TCL Lyon. Seules les lignes entièrement dans les zones 1 et 2 sont chiffrées (métro, tram, funiculaire,
 // lignes C et TB). Les autres cars TCL (K…) changent de zone selon l'arrêt : prix à confirmer.
 {network:'TCL Lyon',operatorPattern:'^tcl\\b',modes:['Métro','Tram','Funiculaire'],amount:2.10,currency:'EUR',
  product:'ticket 1 voyage zones 1 et 2 (Métropole de Lyon), 1 h correspondances comprises',validityMinutes:60,
  validFrom:'2026-09-01',validUntil:'2027-08-31',source:'https://www.tcl.fr/sites/default/files/2026-05/TCL_Campagne_Unification_Guide_Tarifaire_Mai2026_W.pdf',
  checkedAt:'2026-11-17',flat:true},
 {network:'TCL Lyon',operatorPattern:'^tcl\\b',modes:['Bus','Trolleybus'],includeLines:'^(C\\d+E?|TB\\d+)$',amount:2.10,currency:'EUR',
  product:'ticket 1 voyage zones 1 et 2 (Métropole de Lyon), 1 h correspondances comprises',validityMinutes:60,
  validFrom:'2026-09-01',validUntil:'2027-08-31',source:'https://www.tcl.fr/sites/default/files/2026-05/TCL_Campagne_Unification_Guide_Tarifaire_Mai2026_W.pdf',
  checkedAt:'2026-11-17',flat:true},
 // Tisséo (Toulouse, métro/tram/bus/téléphérique) : e-boutique Tisséo « 1 déplacement » tout public 1,90 € (ticket, carte ou
 // carte bancaire) ; 2,50 € « dernière minute ». Un déplacement = jusqu'à 4 lignes en 1 h après la 1re validation
 // (CGVU Tisséo, art. IV). Vérifié le 18/11/2026 (page transmise par le convoyeur).
 {network:'Tisséo',operatorPattern:'^tiss[ée]o\\b',modes:['Bus','Tram','Métro'],amount:1.90,currency:'EUR',
  product:'1 déplacement tout public (2,50 € dernière minute), 1 h, 4 lignes maximum',validityMinutes:60,
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://eboutique.tisseo.fr/fr/produits/1-deplacement-pour-tous-occ',
  checkedAt:'2026-11-18',flat:true},
 // TaM (Montpellier, tram + bus) : tickets individuels (page TaM transmise par le convoyeur) : Ticket 1h30 2,10 €,
 // valable 1h30 dès l'achat sur tout le réseau. Vérifié le 18/11/2026.
 {network:'TaM',operatorPattern:'^tam\\b(?!\\s+amb)',modes:['Bus','Tram'],amount:2.10,currency:'EUR',
  product:'Ticket 1h30 (4 h : 3,80 € ; 24 h : 6,50 €), tout le réseau TaM',validityMinutes:90,
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://www.tam-voyages.com/ — tickets individuels TaM, Ticket 1h30',
  checkedAt:'2026-11-18',flat:true},
 // Tango (Nîmes Métropole) : guide tarifaire « tarifs valables à partir du 1er septembre 2025 » (PDF fourni par le convoyeur) :
 // Pass Unité 1,40 € valable 1 heure après validation ; Pass 2 voyages 2,80 € ; Pass Journée 3,60 €. Vérifié le 18/11/2026.
 {network:'Tango',operatorPattern:'^tango\\b',modes:['Bus','Tram'],amount:1.40,currency:'EUR',
  product:'Pass Unité 1 voyage (Pass 2 voyages 2,80 € ; Pass Journée 3,60 €), 1 h après validation',validityMinutes:60,
  validFrom:'2025-09-01',validUntil:'2026-12-31',source:'https://www.tangobus.fr/ — guide tarifaire Tango, tarifs au 01/09/2025',
  checkedAt:'2026-11-18',flat:true},
 // Mistral (Toulon, bus) : page officielle reseaumistral.com « 1 voyage terrestre » 1,40 € (tout public, occasionnel).
 // Durée de validité / correspondances non précisées sur la page : chaque trajet en bus est donc compté séparément
 // (prudent). Bateau-bus (2,00 €) non géré. Vérifié le 18/11/2026.
 {network:'Mistral',operatorPattern:'^(r[ée]seau\\s+)?mistral\\b',modes:['Bus'],amount:1.40,currency:'EUR',
  product:'1 voyage terrestre (bus), tout public',
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://www.reseaumistral.com/titres/1-voyage/1-voyage-terrestre',
  checkedAt:'2026-11-18',flat:true},
 // Le Bus (Fréjus / Saint-Raphaël) : « Ticket unité » 1,50 €, 1 voyage (voyageurs occasionnels, tarif fourni par le convoyeur
 // depuis le site du réseau). Pas de durée de validité indiquée : chaque trajet compté séparément. Vérifié le 18/11/2026.
 {network:'Le Bus Estérel',operatorPattern:'^le bus \\(est[ée]rel',modes:['Bus'],amount:1.50,currency:'EUR',
  product:'Ticket unité (1 voyage)',
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://www.esterelcotedazur-lebus.fr/horaires/',
  checkedAt:'2026-11-18',flat:true},
 // TEDbus (Draguignan) : ticket unitaire 1,40 € (page SNCF Connect du réseau, « même prix qu'au guichet »). Durée de validité non
 // vérifiée : chaque trajet est compté séparément. Vérifié le 18/11/2026.
 {network:'TEDbus',operatorPattern:'^tedbus\\b',modes:['Bus'],amount:1.40,currency:'EUR',
  product:'Ticket unitaire',
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://www.sncf-connect.com/catalogue/description/reseau-tedbus',
  checkedAt:'2026-11-18',flat:true},
 // Lignes de l'Agglo (Aubagne) : réseau (bus, cars, tramway) gratuit pour tous, sans titre ni validation (FAQ officielle du réseau).
 {network:"Lignes de l'Agglo (Aubagne)",operatorPattern:"^lignes de l.agglo",modes:['Bus','Tram'],amount:0,currency:'EUR',
  product:'Réseau gratuit (aucun titre requis)',
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://lignes-agglo.fr/foire-aux-questions',
  checkedAt:'2026-11-18',flat:true},
 // Aix en Bus (secteur urbain Aix, niveau tarifaire 2 de La Métropole Mobilité) : gamme tarifaire urbaine au 01/11/2026
 // (page fournie par le convoyeur) : 1 voyage & open payment 1,40 €, à bord 1,90 €, 24 h 4,60 €, 10 voyages 11 €.
 // Validité 1 h : durée de la grille Métropole (comme la RTM). Vérifié le 18/11/2026.
 {network:'Aix en Bus',operatorPattern:'^aix en bus$',modes:['Bus'],amount:1.40,currency:'EUR',
  product:'1 voyage (open payment / appli, 1,90 € à bord), niveau 2 secteur Aix, 1 h',validityMinutes:60,
  validFrom:'2026-11-01',validUntil:'2027-06-30',source:'https://www.lametropolemobilite.fr/ — gamme tarifaire urbaine au 01/11/2026, niveau 2',
  checkedAt:'2026-11-18',flat:true},
 // Palm Bus (Cannes Pays de Lérins) : page tarifs Palm Bus (transmise par le convoyeur) : Ticket 1 voyage 1,80 € (à bord, conducteur
 // ou carte bancaire), validité 59 min, correspondance autorisée, aller-retour interdit. Vérifié le 18/11/2026.
 {network:'Palm Bus',operatorPattern:'^palm\\s*bus',modes:['Bus'],amount:1.80,currency:'EUR',
  product:'Ticket 1 voyage (à bord ou carte bancaire), 59 min, correspondance autorisée, aller-retour interdit',validityMinutes:59,
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://www.palmbus.fr/ — tarifs Palm Bus, ticket 1 voyage',
  checkedAt:'2026-11-18',flat:true},
 // Ales'Y (Alès) : tarif par zone (zone 1 centrale 1,10 € / zone 2 périphérique 1,80 €). Pas d'entrée tant que la liste des
 // communes de la zone 1 n'est pas fournie : un prix unique serait faux pour la zone 2 (voir échange du 18/11/2026).
 // Orizo (Grand Avignon, bus + tram) : guide « Tarifs ORIZO » (PDF fourni par le convoyeur, tarifs en vigueur en mars 2025,
 // fichier 07/2025) : Ticket 1 voyage 1,40 €, valable 1 h correspondance comprise (10 voyages 10 €, Pass journée 3,50 €).
 // Date du guide ancienne : prix retenu jusqu'au 31/12/2026, à rafraîchir si une grille plus récente existe. Vérifié le 18/11/2026.
 {network:'Orizo',operatorPattern:'^orizo\\b',modes:['Bus','Tram'],amount:1.40,currency:'EUR',
  product:'Ticket 1 voyage (10 voyages 10 € ; Pass journée 3,50 €), 1 h correspondance comprise',validityMinutes:60,
  validFrom:'2025-03-01',validUntil:'2026-12-31',source:'https://www.orizo.fr/ — guide des tarifs ORIZO (tarifs en vigueur en mars 2025)',
  checkedAt:'2026-11-18',flat:true},
 {network:'Orizo',operatorPattern:'^orizo\\b',modes:['Bus','Tram'],amount:1.40,currency:'EUR',
  product:'Ticket 1 voyage, 1 h correspondance comprise · tarif relu le 01/01/2027',validityMinutes:60,
  validFrom:'2027-01-01',validUntil:'2027-01-31',source:'https://www.sncf-connect.com/app/catalogue/description/reseau-orizo',
  checkedAt:'2027-01-01',flat:true},
 // Sankéo (Perpignan Méditerranée Métropole) : dépliant « Les tickets » (image fournie par le convoyeur) : Aller simple 1,30 €
 // (1,50 € à bord), 1 voyage valable 1 h 30, correspondances possibles ; Duo 2,30 € ; Pass 24 h 4,50 ; 10 voyages 10 €. Vérifié le 18/11/2026.
 {network:'Sankéo',operatorPattern:'^sank[ée]o\\b',modes:['Bus'],amount:1.30,currency:'EUR',
  product:'Aller simple (1,50 € à bord ; Duo 2,30 € ; 10 voyages 10 €), 1 h 30 correspondances possibles',validityMinutes:90,
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://www.sankeo.com/ — dépliant tarifs Sankéo, aller simple',
  checkedAt:'2026-11-18',flat:true},
 // beeMob (Béziers Méditerranée) : page « Tarifs » du réseau (transmise par le convoyeur) : ticket unité 1,00 € (bus en paiement
 // sans contact ou appli), correspondance gratuite 1 h après oblitération, aller-retour non autorisé ; ticket journée 3,00 €. Vérifié le 18/11/2026.
 {network:'beeMob',operatorPattern:'^bee\\s*mob\\b',modes:['Bus'],amount:1.00,currency:'EUR',
  product:'Ticket unité (ticket journée 3,00 €), correspondance 1 h, aller-retour non autorisé',validityMinutes:60,
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://www.beemob.fr/ — tarifs beeMob, ticket unité',
  checkedAt:'2026-11-18',flat:true},
 // Citibus (Narbonne) : page officielle citibus.fr « Citi1 - Ticket Unité » 1,20 € (CitiJour 3 €). Durée de validité non précisée
 // sur la page : chaque trajet est compté séparément (prudent). Vérifié le 18/11/2026.
 {network:'Citibus',operatorPattern:'^citibus\\b',modes:['Bus'],amount:1.20,currency:'EUR',
  product:'Citi1 ticket unité (CitiJour 3,00 €)',
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://www.citibus.fr/titres/les-tickets-citibus/citi1-ticket-unite',
  checkedAt:'2026-11-18',flat:true},
 // Envibus (Antibes – Sophia Antipolis) : gamme tarifaire Envibus du 04/11/2025 (envibus.fr) : ticket unitaire 1 € (point de vente, distributeur
 // ou appli Envibus Ticket), 1,50 € à bord, valable 1 h ; pass 10 voyages 8 €, pass journée 3,50 €. Même prix sur antibesjuanlespins.com.
 // Valable jusqu'au 31/12/2026. Vérifié le 18/11/2026.
 {network:'Envibus',operatorPattern:'^envibus\\b',modes:['Bus'],amount:1.00,currency:'EUR',
  product:'Ticket unitaire (appli / distributeur ; 1,50 € à bord ; pass 10 voyages 8 €), 1 h · tarif relu le 28/12/2026',validityMinutes:60,
  validFrom:'2025-11-04',validUntil:'2027-01-31',source:'https://www.envibus.fr/fileadmin/user_upload/icila/Dossier_PMR__mai2026.pdf',
  checkedAt:'2026-12-28',flat:true},
 // Sète Agglopôle Mobilité (SAMobilité) : Guide tarifaire 2026 (PDF Keolis fourni par le convoyeur) et page mobilite.agglopole.fr : ticket unitaire 1,30 € (carte bancaire sur
 // le valideur, smartphone ou appli), 1,60 € auprès du conducteur, valable 1 h correspondances comprises. Vérifié le 18/11/2026.
 {network:'Sète',operatorPattern:'^s[èe]te\\b',modes:['Bus'],amount:1.30,currency:'EUR',
  product:'Ticket unitaire (appli / carte bancaire ; 1,60 € auprès du conducteur), 1 h correspondances comprises',validityMinutes:60,
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://www.mobilite.agglopole.fr/en/check-your-ticket-and-fare',
  checkedAt:'2026-11-18',flat:true},
 // RTCA (Carcassonne Agglo, réseaux urbain et non urbain) : page tarifs RTCA (transmise par le convoyeur) : Ticket Blanc 1 h
 // 1,00 € sur l'appli mobile RTCA, 1,20 € à bord des bus. Vérifié le 18/11/2026.
 {network:'RTCA',operatorPattern:'^rtca\\b',modes:['Bus'],amount:1.00,currency:'EUR',
  product:'Ticket Blanc 1 h (appli mobile RTCA ; 1,20 € à bord), réseaux urbain et non urbain',validityMinutes:60,
  validFrom:'2026-11-18',validUntil:'2027-06-30',source:'https://rtca.carcassonne-agglo.fr/ — tarifs RTCA, Ticket Blanc 1 h',
  checkedAt:'2026-11-18',flat:true},
 // M réso (Métropole grenobloise, Grésivaudan, Voironnais) : tarifs au 01/09/2026 (reso-m.fr) :
 // 1 voyage 2,00 € valable 1 h sur tout M réso, correspondances et retours compris ; 2,60 € à bord.
 // 2,00 € est toujours un prix valable ; un trajet entièrement intra-Grésivaudan peut coûter 1,00 €.
 {network:'M réso',operatorPattern:'^m\\s?r[ée]so\\b',modes:['Bus','Tram'],amount:2.00,currency:'EUR',
  product:'1 voyage 1 h, tout M réso (2,60 € à bord ; 1,00 € si trajet intra-Grésivaudan)',validityMinutes:60,
  validFrom:'2026-09-01',validUntil:'2027-08-31',source:'https://www.reso-m.fr/67-un-tarif-pour-chacun.htm',
  checkedAt:'2026-11-13',flat:true},
 // Ondéa Grand Lac (Aix-les-Bains) : « Titres pour tous - tarifs applicables du 1er juillet 2026 » (ondeagrandlac.fr) :
 // titre 1 voyage (M-Ticket, appli) 1,70 €, 1 h, correspondances autorisées. Non utilisable sur les lignes de
 // proximité/scolaires en car (100 à 105, 200 à 208, 301, 303, 304, 400…) : lignes numérotées ≥ 100 exclues.
 {network:'Ondéa',operatorPattern:'^ond[ée]a\\b',modes:['Bus'],amount:1.70,currency:'EUR',excludeLines:'^\\d{3,}$',
  product:'1 voyage M-Ticket (application Ondéa Grand Lac), 1 h',validityMinutes:60,
  validFrom:'2026-07-01',validUntil:'2027-06-30',source:'https://www.ondeagrandlac.fr/tarifs/choisir-son-titre',
  checkedAt:'2026-11-13',flat:true},
 // TAC Mobilités (Annemasse Agglo, zone 210) : « Guide des tarifs », TARIFS EN VIGUEUR AU 13/12/2026 (PDF de décembre 2026,
 // files.tac-mobilites.fr, lu le 25/12/2026) : ticket unité valable 60 minutes 1,70 € (carte bancaire sans contact,
 // application, ou conducteur toutes lignes) ; 2,00 € auprès du conducteur à bord de la T1 ; tous transports de la zone 210
 // (bus, tram, TAD). Fin de validité prudente : 11/12/2027 (changement de service annuel).
 {network:'TAC',operatorPattern:'^tac\\b',modes:['Bus','Tram'],amount:1.70,currency:'EUR',
  product:'ticket unité 60 min, zone 210 (2,00 € auprès du conducteur de la T1)',validityMinutes:60,
  validFrom:'2026-12-13',validUntil:'2027-12-11',
  source:'https://files.tac-mobilites.fr/s3fs-public/documents/Guide%20des%20tarifs%20-%20d%C3%A9cembre%202026_0.pdf',
  checkedAt:'2026-12-25',flat:true},
 // Synchro Bus (Grand Chambéry) : délibération n° 080-25 C du 10/04/2025, « tarifs applicables à compter du
 // 7 juillet 2025 » : ticket 1 voyage 1,40 €, valable 1 h correspondance comprise (1,70 € vendu à bord en espèces
 // ou CB). Recherché le 13/11/2026 : aucune délibération de 2026 modifiant ce tarif n'a été trouvée (les actes de
 // 2026 trouvés — lignes Montagne 20/12/2025, achat de bus 26/02/2026 — ne touchent pas le ticket 1 voyage de base).
 // À revérifier si une révision « juillet 2026 » est publiée.
 {network:'Synchro',operatorPattern:'^synchro\\b',modes:['Bus'],amount:1.40,currency:'EUR',
  product:'1 voyage, 1 h correspondance comprise (1,70 € vendu à bord)',validityMinutes:60,
  validFrom:'2025-07-07',validUntil:'2026-12-31',
  source:'https://www.grandchambery.fr/fileadmin/mediatheque/Oxyad/DelmDec/indexdelm_20250410/Acte16655.pdf',
  checkedAt:'2026-11-13',flat:true},
 // TAM (Ambérieu-en-Bugey) : fiche tarifaire « À COMPTER DU 1ER JANVIER 2026 » hébergée sur philibert-transport.fr,
 // le site de Cars Philibert — l'exploitant du réseau TAM confirmé par transbus.org/reseaux/01500.html — donc une
 // source directement attribuable à l'opérateur (contrairement au premier lien storage.googleapis.com, un simple
 // bucket WordPress sans attribution claire, conservé ci-dessous comme corroboration). Titre 1 voyage tout public
 // 1,10 € ; enfant -4 ans gratuit ; 4-12 ans 0,60 € ; carte 10 trajets (Oùra) 9,50 € ; abonnement mensuel adulte
 // 27,00 €. Les deux sources, indépendantes, donnent le même montant : tarif confirmé. Vérifié le 13/11/2026.
 {network:'TAM',operatorPattern:'^TAM(?:\\s+Amb[ée]rieu(?:-en-Bugey)?)?$',modes:['Bus'],amount:1.10,currency:'EUR',
  product:'1 voyage tout public, 1 h avec correspondance · tarif relu le 28/12/2026',validityMinutes:60,
  validFrom:'2026-01-01',validUntil:'2027-01-31',
  source:'https://philibert-transport.fr/wp-content/uploads/2017/08/TAM-TARIFS-2026.pdf',
  checkedAt:'2026-12-28',flat:true},
 // J'ybus (Rumilly, réseau urbain CCRTS) : ticket unité confirmé à 1,00 € sur l'ensemble du réseau par trois
 // sources concordantes vérifiées le 13/11/2026 : (1) le règlement/CGV officiel du réseau, hébergé sur jybus.fr
 // lui-même, « Ticket unité ... Dans le bus : auprès du conducteur 1,00 € Plein tarif », valable 1 h ; (2)
 // fr.wikipedia.org/wiki/Transport_en_commun_de_Rumilly, qui précise que lors de la hausse tarifaire liée à
 // l'extension du réseau (janvier 2023) « le ticket 1 heure... est maintenu à 1 € sur l'ensemble du réseau
 // J'ybus » — donc un tarif réseau explicitement désigné comme tel, pas une extrapolation ; (3) la délibération
 // Rumilly Terre de Savoie du 03/11/2025 sur le contrat dépositaire de billetterie Oùra pour J'ybus, qui atteste
 // d'un dispositif de vente de titres toujours actif à cette date récente.
 {network:"J'ybus",operatorPattern:"^j['’]?y\\s*bus(?:\\s+rumilly)?$",modes:['Bus'],amount:1.00,currency:'EUR',
  product:'ticket unité, 1 h, tout le réseau · tarif relu le 28/12/2026',validityMinutes:60,
  validFrom:'2023-01-01',validUntil:'2027-01-31',
  source:'https://www.jybus.fr/sites/jybus/files/page/reglement_bus_-_rumilly_vf_1.pdf',
  checkedAt:'2026-12-28',flat:true},
 // STAR'T (Thonon-les-Bains) : star-t.fr, « Titres et abonnements », tarifs « Depuis le 19/12/2022 » (vérifié
 // le 13/11/2026 par accès direct au site officiel) : ticket 1 heure tout public, zone A, 1,20 €. Réservé aux
 // lignes urbaines explicitement identifiées (A, B, C, D, M, N, NL) ; les lignes interurbaines et les trajets
 // A+B restent à confirmer tant que les zones des arrêts ne sont pas établies.
 {network:"STAR'T zone A",operatorPattern:"^(?:star['’]?t(?:\\s+thonon)?|thonon-les-bains\\s*-\\s*star['’]?t)$",
  modes:['Bus'],includeLines:'^(?:A|B|C|D|M|N|NL)$',amount:1.20,currency:'EUR',
  product:'ticket 1 heure tout public, zone A',validityMinutes:60,
  validFrom:'2022-12-19',validUntil:'2026-12-31',
  source:'https://www.star-t.fr/titres-abonnements/titres-abonnements',
  checkedAt:'2026-11-13',flat:true},
 // Cars Région Ain : NOUVELLE GRILLE OFFICIELLE AU 01/03/2026.
 // Régie des Transports de l'Ain + Cars Philibert : 1 voyage 2,30 €, 10 voyages 17 €,
 // correspondances permises dans les 2 heures. Exceptions territoriales : Neyron–Béligneux
 // La Valbonne (1 €), tarification TCL Crépieux–Lyon, RUBIS ligne A32 Dompierre–Bourg,
 // COLIBRI Neyron–Beynost. Exclure les parcours exceptionnels non résolus plutôt que 2,30 € faux.
 {network:'Cars Région Ain',operatorPattern:'^cars\\s*r[ée]gion\\s*ain$',modes:['Bus'],amount:2.30,currency:'EUR',
  product:'1 voyage réseau hors tarifications locales dérogatoires, correspondance 2 h',validityMinutes:120,
  validFrom:'2026-03-01',validUntil:'2026-12-31',
  source:'https://transportsdelain.fr/wp-content/uploads/Nouvelle-tarification-au-01032026-2.pdf',
  checkedAt:'2026-11-13',flat:true},
 // 24/12/2026 : audit de couverture transport-coverage.js (DETAILS star_rennes/tbm_bordeaux/tao_orleans/
 // ilevia_lille/naolib_nantes, tous « fare_attributes non vérifié dans ce flux » depuis le 20/11 ou le 27/11 —
 // ces 5 flux officiels ne publient en effet aucun fare_attributes.txt ; aucune des 5 grilles ci-dessous n'était
 // encore dans ce fichier). Chaque prix retenu est corroboré par au moins deux sources indépendantes (page/communiqué
 // officiel de l'exploitant + presse économique ou site spécialisé citant la même grille datée).
 // STAR (Rennes Métropole, métro + bus) : ticket 1 heure 1,70 € (star.fr, confirmé par un comparateur spécialisé
 // de réseaux de métro citant le renouvellement de contrat Keolis de janvier 2026, et par une offre promotionnelle
 // du réseau datée de 2026 affichant le même montant). Correspondances incluses pendant 1 h.
 {network:'STAR',operatorPattern:'^star(?:\\s*\\(rennes\\s*m[ée]tropole\\))?$',modes:['Bus','Métro'],amount:1.70,currency:'EUR',
  product:'Ticket 1 heure, correspondances incluses',validityMinutes:60,
  validFrom:'2026-01-01',validUntil:'2027-06-30',source:'https://www.star.fr/ — ticket 1 heure (confirmé par mapa-metro.com et une offre star.fr de 2026)',
  checkedAt:'2026-12-24',flat:true},
 // TBM (Bordeaux Métropole, tram + bus ; navette fluviale Le Bato incluse mais non modélisée ici) : 1 Voyage
 // 1,90 € sur support rechargeable/appli (2,10 € acheté à bord du bus), 1 h correspondances illimitées. Grille
 // gelée pour 2027 (hausse 2027 annoncée mais le ticket à 1,90 € ne bouge pas, lebonbon.fr 29/09/2026) ;
 // confirmée aussi par quoifaireabordeaux.com (avril 2026) et mapa-metro.com (vérifié décembre 2026).
 {network:'TBM',operatorPattern:'^tbm$',modes:['Bus','Tram'],amount:1.90,currency:'EUR',
  product:'1 Voyage support rechargeable/appli (2,10 € à bord du bus), 1 h correspondances illimitées',validityMinutes:60,
  validFrom:'2026-01-01',validUntil:'2027-12-31',source:'https://www.infotbm.com/ — 1 Voyage (confirmé par lebonbon.fr 29/09/2026 et quoifaireabordeaux.com)',
  checkedAt:'2026-12-24',flat:true},
 // TAO (Orléans Métropole, tram + bus) : ticket 1 voyage 1,80 €, correspondances illimitées dans l'heure qui suit
 // la première validation (page officielle de vente SNCF Connect du réseau TAO, même grille reprise par un
 // comparateur de prix indépendant). Durée de validité confirmée par la page de vente elle-même.
 {network:'TAO',operatorPattern:"^tao(?:\\s*\\(orl[ée]ans\\))?$",modes:['Bus','Tram'],amount:1.80,currency:'EUR',
  product:'Ticket 1 voyage, correspondances illimitées dans l\u2019heure suivant la 1re validation',validityMinutes:60,
  validFrom:'2026-01-01',validUntil:'2027-06-30',source:'https://www.sncf-connect.com/catalogue/description/reseau-tao — ticket 1 voyage TAO',
  checkedAt:'2026-12-24',flat:true},
 // ILEVIA (Métropole Européenne de Lille, métro + tram + bus) : ticket unitaire 1,90 € depuis le 01/08/2026
 // (hausse confirmée par lebonbon.fr le 04/08/2026 et sa version anglaise en.lebonbon.fr : passage de 1,80 € à
 // 1,90 €, ticket SMS 2,10 €). Durée de validité non reprécisée dans ces articles : chaque trajet est donc
 // compté séparément (prudent), comme pour les autres réseaux sans confirmation explicite de correspondance.
 {network:'ILEVIA',operatorPattern:'^ilevia$',modes:['Bus','Tram','Métro'],amount:1.90,currency:'EUR',
  product:'Ticket unitaire (2,10 € par SMS ; carnet 10 voyages 16,60 €), depuis le 01/08/2026',
  validFrom:'2026-08-01',validUntil:'2027-06-30',source:'https://www.ilevia.fr/ — ticket unitaire (confirmé par lebonbon.fr 04/08/2026)',
  checkedAt:'2026-12-24',flat:true},
 // Naolib (Nantes Métropole, tram + bus ; Navibus inclus mais non modélisé ici) : ticket 1 heure 1,80 €,
 // correspondances incluses (grille au 01/07/2024, confirmée inchangée par l'annonce officielle de Nantes
 // Métropole du 15/04/2024 et par un comparateur spécialisé de réseaux de tramway). Réseau ENTIÈREMENT GRATUIT
 // le week-end (samedi 00h00 → dimanche 23h59) : voir la règle dédiée dans fareFor() ci-dessus, qui court-circuite
 // ce prix les jours concernés plutôt que d'afficher 1,80 € à tort.
 {network:'Naolib',operatorPattern:'^naolib$',modes:['Bus','Tram'],amount:1.80,currency:'EUR',
  product:'Ticket 1 heure, correspondances incluses (gratuit le week-end, cf. fareFor)',validityMinutes:60,
  validFrom:'2024-07-01',validUntil:'2027-06-30',source:'https://metropole.nantes.fr/actualites/transports-en-commun-nouvelles-offres-et-nouveaux-tarifs-annonces',
  checkedAt:'2026-12-24',flat:true},
 // Exemple de format (NE PAS activer sans preuve) :
 // {network:'Exemple',operatorPattern:'^exemple$',modes:['Bus'],amount:0,currency:'EUR',product:'1 voyage',
 //  validFrom:'2026-01-01',validUntil:'2026-12-31',source:'https://www.sibra.fr/…',checkedAt:'2026-11-13',flat:true}
];
function valid(e){
 return e&&typeof e.network==='string'&&typeof e.operatorPattern==='string'&&Array.isArray(e.modes)&&
  typeof e.amount==='number'&&Number.isFinite(e.amount)&&e.amount>=0&&/^(EUR|CHF)$/.test(e.currency)&&
  /^https:\/\//.test(e.source||'')&&/^\d{4}-\d{2}-\d{2}$/.test(e.validFrom||'')&&/^\d{4}-\d{2}-\d{2}$/.test(e.validUntil||'')&&
  /^\d{4}-\d{2}-\d{2}$/.test(e.checkedAt||'')&&e.flat===true;
}
// Grilles officielles déjà présentes dans le dépôt (zones prouvées arrêt par arrêt).
const TPG=/^tpg(?:\s+gen[eè]ve|\s*\(gen[eè]ve, zone 10\))?$/i;
function officialZoneFare(leg){
 const y51=root.CPTY51Fares;
 if(!y51||!leg||!leg.gtfsRaw)return null;
 let q=null;try{q=y51.reference({legs:[leg.gtfsRaw]}).portions[0];}catch(_){return null;}
 if(!q||typeof q.amountEUR!=='number'||!Number.isFinite(q.amountEUR))return null;
 return {amount:q.amountEUR,currency:'EUR',source:'Y51 '+q.fromArea+' → '+q.toArea+' · '+(q.zone==='S'?'zone SIBRA':'zone '+q.zone)+
  ' · '+q.product+' · grille officielle AURA en vigueur au '+q.effectiveFrom+' (vérifiée le '+q.checkedOn+')',url:q.source};
}
// Léman Pass multizones 10 + 210 : 4,80 € plein tarif, 90 min, tous modes dans les deux zones.
// Sources lues le 25/12/2026 : guide des tarifs TAC « en vigueur au 13/12/2026 » (Léman Pass zones 210 + 10, billet unité
// 16 ans et +, 90 min, tous modes) : 5,00 € ; grille officielle 274 du 13/12/2026 au 11/12/2027 (multizones 10,210) :
// 5,00 €, les deux concordent. Fin de validité prudente : 11/12/2027.
// Appliqué seulement à un TRAIN dont un arrêt est la gare d'Annemasse (zone 210) et l'autre une gare Léman
// Express du canton de Genève (zone 10). Tout autre cas : pas de prix.
const LEMAN_PASS={amount:5.00,currency:'EUR',network:'Léman Pass multizones 10+210',validityMinutes:90,
 validFrom:'2026-12-13',validUntil:'2027-12-11',checkedAt:'2026-12-25',
 source:'https://files.tac-mobilites.fr/s3fs-public/documents/Guide%20des%20tarifs%20-%20d%C3%A9cembre%202026_0.pdf'};
const ZONE10_STATIONS=['geneve','geneve cornavin','geneve-secheron','geneve-aeroport','lancy-pont-rouge','lancy-bachet',
 'geneve-champel','geneve-eaux-vives','chene-bourg','chambesy','les tuileries','genthod-bellevue','creux-de-genthod',
 'versoix','pont-ceard','vernier','meyrin','zimeysa','satigny','russin','la plaine'];
const ZONE210_STATIONS=['annemasse'];
function stationKey(name){
 return String(typeof name==='string'?name:(name&&typeof name==='object'?(name.name||name.stopName||name.label||''):'')).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  .replace(/^gare (de |d')?/,'').replace(/,? ?gare$/,'').replace(/\s*\(.*\)$/,'').replace(/\s+/g,' ').trim();
}
const LEMAN_PASS_ACTIVE=true;
function lemanPassFare(leg){
 if(!LEMAN_PASS_ACTIVE)return null;
 if(!leg||leg.mode!=='Train'||typeof leg.departure!=='string')return null;
 const day=leg.departure.slice(0,10);if(day<LEMAN_PASS.validFrom||day>LEMAN_PASS.validUntil)return null;
 const a=stationKey(leg.from),b=stationKey(leg.to);
 const pair=(ZONE210_STATIONS.includes(a)&&ZONE10_STATIONS.includes(b))||(ZONE210_STATIONS.includes(b)&&ZONE10_STATIONS.includes(a));
 if(!pair)return null;
 return {amount:LEMAN_PASS.amount,currency:LEMAN_PASS.currency,network:LEMAN_PASS.network,validityMinutes:LEMAN_PASS.validityMinutes,
  combined:{amount:LEMAN_PASS.amount,covers:[ZONE10.network,'TAC'],label:'billet Léman Pass multizones 10+210 (tous modes dans les deux zones)'},
  source:LEMAN_PASS.network+' · billet unité plein tarif, 90 min · '+LEMAN_PASS.source+' (valable jusqu’au 11/12/2027, vérifié le '+LEMAN_PASS.checkedAt+')'};
}
// unireso « Tout Genève », zone 10 = tout le canton de Genève, valable sur tpg, CFF et Mouettes : billet 60 min,
// 2e classe, prix entier 3,00 CHF. Sources officielles lues le 14/11/2026 : unireso.com/titres-de-transport
// (« Billet zone 10 | 60 min. | 3,00 CHF ») et dépliant tarifaire unireso « Dès le 14 décembre 2025 ». Fin de validité
// prudente : 11/12/2027 (changement d'horaire annuel) ; 3,00 CHF relu le 25/12/2026. Appliqué seulement si les DEUX arrêts sont prouvés dans le
// canton : gare de la liste ZONE10_STATIONS pour un train ; pour un bus/tram, opérateur tpg ET localité genevoise
// en tête du nom d'arrêt officiel (« Genève, Bel-Air »). Un arrêt français (Saint-Julien, Collonges, Annemasse…)
// ou inconnu = pas de prix : le trajet relève alors du Léman Pass, non intégré.
const ZONE10={amount:3.00,currency:'CHF',network:'unireso Tout Genève (zone 10)',validityMinutes:60,
 validFrom:'2026-12-13',validUntil:'2027-12-11',checkedAt:'2026-12-25',source:'https://www.unireso.com/titres-de-transport/'};
const ZONE10_LOCALITIES=['geneve','geneve-eaux-vives','geneve-champel','geneve-secheron','geneve-aeroport','carouge ge','lancy',
 'lancy-bachet','lancy-pont-rouge','petit-lancy','grand-lancy','chene-bourg','chene-bougeries','thonex','vernier','meyrin','onex',
 'plan-les-ouates','grand-saconnex','le grand-saconnex','cologny','confignon','perly','troinex','bardonnex','croix-de-rozon',
 'versoix','satigny','pregny-chambesy','chambesy'];
function zone10Locality(name){
 const raw=String(typeof name==='string'?name:(name&&typeof name==='object'?(name.name||name.stopName||name.label||''):''));
 if(!raw.includes(','))return false; // forme officielle « Localité, arrêt » exigée
 const head=raw.split(',')[0].normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
 return ZONE10_LOCALITIES.includes(head);
}
function zone10Fare(leg){
 if(!leg||leg.kind==='walk'||typeof leg.departure!=='string'||typeof leg.provider!=='string')return null;
 const day=leg.departure.slice(0,10);if(day<ZONE10.validFrom||day>ZONE10.validUntil)return null;
 const provider=leg.provider.trim();
 // Cars transfrontaliers 271/272/274 : titre de parcours Léman Pass propre à ces lignes, non interchangeable
 // (note de validation tarifaire du 14/11/2026, lemanpass.com/faq) — jamais le billet zone 10, même entre deux
 // arrêts genevois.
 if(/^\s*(?:27[124])\s*$/.test(String(leg.line||'').replace(/^[A-Za-z]+\s+/,'')))return null;
 let inside=false;
 if(leg.mode==='Train')inside=/^(sbb|cff|sncf)\b/i.test(provider)&&ZONE10_STATIONS.includes(stationKey(leg.from))&&ZONE10_STATIONS.includes(stationKey(leg.to));
 else if(leg.mode==='Bus'||leg.mode==='Tram')inside=TPG.test(provider)&&zone10Locality(leg.from)&&zone10Locality(leg.to);
 if(!inside)return null;
 return {amount:ZONE10.amount,currency:ZONE10.currency,network:ZONE10.network,validityMinutes:ZONE10.validityMinutes,
  source:ZONE10.network+' · billet 60 min, 2e classe, prix entier · '+ZONE10.source+' (valable jusqu’au 11/12/2027, vérifié le '+ZONE10.checkedAt+')'};
}
// LIGNE 272 Annecy – Genève (ALPBUS / Cars Région Haute-Savoie) : grille officielle « Du 13/12/2026 au 11/12/2027 »
// publiée par les tpg (LIT_grille_tarifaire_20261213_20271211.pdf), lue le 25/12/2026 (matrice identique à 2026).
// Les trajets internes France ont leur propre prix en zones 3 et 4 (priceFr). Le prix
// dépend du couple de communes (matrice départ/arrivée du document, extraite case par case et vérifiée symétrique).
// La commune de chaque arrêt vient de son identifiant officiel dans le flux Oùra (FR:<code INSEE>:ZE:<n°>), recoupé
// avec la Base Adresse Nationale (docs/sources-tarifs/cars74-271-272-274-arrets.txt). Arrêt inconnu, non recoupé,
// même commune ou zone Sibra : aucun prix. « combined » = titre couvrant aussi la zone 10 de Genève (voir priceOf).
const L272={validFrom:'2026-12-13',validUntil:'2027-12-11',checkedAt:'2026-12-25',
 source:'https://www.tpg.ch/sites/default/files/2026-11/LIT_grille_tarifaire_20261213_20271211.pdf',
 order:['GE','SJ','NEY','BEA','PRE','SBL','AND','COP','CRU','ALL','FIL','PRI','ANN'],
 // Lignes = départ, colonnes = arrivée dans l'ordre ANN PRI FIL ALL CRU COP AND SBL PRE BEA NEY SJ GE.
 rows:{GE:'5 4 4 4 3 3 3 3 L L L L -',SJ:'4 3 3 3 2 2 2 2 P P P P L',NEY:'4 3 3 2 2 1 1 1 P P P P L',BEA:'3 3 3 2 1 1 1 1 P P P P L',
  PRE:'3 3 2 2 1 1 1 1 - P P P L',SBL:'3 2 2 2 1 1 1 - 1 1 1 2 3',AND:'3 2 2 2 1 1 - 1 1 1 1 2 3',COP:'3 2 2 1 1 - 1 1 1 1 1 2 3',
  CRU:'2 2 1 1 - 1 1 1 1 1 2 2 3',ALL:'2 1 1 - 1 1 2 2 2 2 2 3 4',FIL:'S S - 1 1 2 2 2 2 3 3 3 4',PRI:'S - S 1 2 2 2 2 3 3 3 3 4',
  ANN:'- S S 2 2 3 3 3 3 3 4 4 5'},
 cols:['ANN','PRI','FIL','ALL','CRU','COP','AND','SBL','PRE','BEA','NEY','SJ','GE'],
 // [billet unité Parcours, billet unité Parcours + zone 10] ; P = zone locale 230 ; L = Léman Pass multizones 10+230.
 price:{'1':[1.70,null],'2':[4.00,null],'3':[6.40,9.70],'4':[8.60,11.90],'5':[11.30,14.60],P:[1.60,null],L:[4.90,4.90]},
 priceFr:{'3':6.60,'4':8.90},
 insee:{'74006':'ALL','74009':'AND','74031':'BEA','74088':'COP','74096':'CRU','74201':'NEY','74216':'PRE','74228':'SBL','74282':'FIL'},
 geneva:['6608','6623','6628','6633','6643'],
 annecy:['57539','57834','57835','57866','57867','58714','58715'],pringy:['57836','57837','57875','57876'],
 stJulien:['57858','57859','57922','57960','57961','57962','57963','58810','92693'],douane:['57860','57861'],
 excluded:['58653'] // Burgaz : identifiant « Fillière », BAN « Allonzier-la-Caille » — non recoupé, pas de prix
};
function line272Locality(id){
 const m=/^FR:(\d{4,5}):ZE:(\d+):HAUTExSAVOIE$/.exec(String(id||''));if(!m)return null;
 const [,code,ze]=m;if(L272.excluded.includes(ze))return null;
 if(L272.geneva.includes(code))return 'GE';
 if(code==='74010')return L272.annecy.includes(ze)?'ANN':L272.pringy.includes(ze)?'PRI':null;
 if(code==='74243')return L272.douane.includes(ze)?'GE':L272.stJulien.includes(ze)?'SJ':null;
 return L272.insee[code]||null;
}
// 31/12/2026 : le flux « Alpbus Fournier (ligne 272) » n'a pas les identifiants Oùra ; ses noms d'arrêts « Commune, Arrêt »
// désignent les mêmes arrêts que la liste vérifiée ci-dessus. Burgaz et tout nom inconnu : aucun prix.
const L272_NOMS=[[/^annecy, pringy (gare|bourg)$/,'PRI'],[/^annecy, (gare routi[eè]re|eglise des fins|galbert|colombi[eè]re)$/,'ANN'],
 [/^saint-julien, douane$/,'GE'],[/^saint-julien, (route feig[eè]res|centre|gare|cervonnex|casino|rue des muguets)$/,'SJ'],
 [/^neydens, /,'NEY'],[/^beaumont, le ch[aâ]ble$/,'BEA'],[/^pr[eé]silly, /,'PRE'],[/^saint-blaise, mont[- ]sion$/,'SBL'],[/^andilly, jussy$/,'AND'],
 [/^copponex, /,'COP'],[/^cruseilles, /,'CRU'],[/^allonzier-(c\.|caille), /,'ALL'],[/^filli[eè]re, (p\+r|croix d'or)$/,'FIL'],
 [/^(gen[eè]ve-a[eé]roport, |lancy-bachet, |lancy-pont-rouge, |plan-les-ouates, galaise$|vernier, avanchets)/,'GE']];
const l272ParNom=v=>{const n=String(typeof v==='string'?v:v&&v.name||'').trim().toLowerCase();const r=L272_NOMS.find(([re])=>re.test(n));return r?r[1]:null;};
function line272Fare(leg){
 if(!leg||leg.kind==='walk'||leg.mode!=='Bus'||typeof leg.provider!=='string'||typeof leg.departure!=='string')return null;
 const alpbus=/^alpbus fournier \(ligne 272/i.test(leg.provider.trim());
 if(!(alpbus||/^cars\s*r[ée]gion\s*haute[- ]savoie$/i.test(leg.provider.trim()))||String(leg.line||'').trim()!=='272')return null;
 const day=leg.departure.slice(0,10);if(day<L272.validFrom||day>L272.validUntil)return null;
 const raw=leg.gtfsRaw||{},pick=(v,p)=>typeof v==='string'&&v?v:(p&&(p.stopId||p.stop_id||p.id))||null;
 // Flux sans identifiant Oùra : le nom exact d'un arrêt de la liste vérifiée suffit (même ligne 272).
 const a=alpbus?l272ParNom(leg.from):line272Locality(pick(raw.from,leg.fromPoint))||l272ParNom(leg.from),b=alpbus?l272ParNom(leg.to):line272Locality(pick(raw.to,leg.toPoint))||l272ParNom(leg.to);
 if(!a||!b)return null;
 const cell=L272.rows[a].split(' ')[L272.cols.indexOf(b)],back=L272.rows[b].split(' ')[L272.cols.indexOf(a)];
 if(cell!==back)return null; // la matrice officielle est symétrique : toute incohérence = pas de prix
 const t=L272.price[cell];if(!t)return null;
 const p=a!=='GE'&&b!=='GE'&&L272.priceFr[cell]?[L272.priceFr[cell],null]:t;
 const label=cell==='L'?'Léman Pass multizones 10+230':cell==='P'?'zone locale 230':'zone '+cell+(a==='GE'||b==='GE'?' (billet unité Parcours)':'');
 return {amount:p[0],currency:'EUR',network:'Ligne 272 ALPBUS · '+label,validityMinutes:cell==='L'?90:null,
  ...(p[1]!==null&&(a==='GE'||b==='GE')?{combined:{amount:p[1],covers:ZONE10.network,label:cell==='L'?label:'billet unité Parcours + zone 10'}}:{}),
  source:'Ligne 272 · '+label+' · grille officielle du 13/12/2026 au 11/12/2027 · '+L272.source+' (vérifiée le '+L272.checkedAt+')'};
}
// Ligne 274 Sallanches – Genève Aéroport (Jacquet / Cars Région Haute-Savoie) : grille officielle « Déplacements
// transfrontaliers » du 13/12/2026 au 11/12/2027 (dépliant horaires et tarifs, lu le 25/12/2026). Billet unité Parcours par commune française <> Genève ;
// « Parcours + zone 10 » retenu seulement si le trajet continue dans Genève (priceOf). Commune = code INSEE de
// l'identifiant officiel d'arrêt, recoupé avec la Base Adresse Nationale. Nangy (multizones 10,210) non recoupé,
// trajets internes France (matrice couleur) et internes Genève : aucun prix.
const L274={validFrom:'2026-12-13',validUntil:'2027-12-11',checkedAt:'2026-12-25',
 source:'https://storage.googleapis.com/is-wp-170-prod/uploads-prod/2026/11/cars_region_haute_savoie_horaires_274_2026-2027.pdf',
 geneva:['6621','6623','6634'],
 zone:{'74128':1,'74241':2,'74304':2,'74311':2,'74042':3,'74276':4,'74183':4,'74256':5},
 price:{1:[4.60,5.00],2:[6.00,6.50],3:[6.40,8.20],4:[7.50,8.30],5:[11.40,14.70]}};
// Transaltitude (cars Région, lignes de stations de l'Isère) : tarifs saison 2026-2027 publiés station par station
// sur transaltitude.fr (lus le 02/01/2027), uniquement entre la gare de départ (Grenoble gare routière, INSEE 38185,
// ou Valence TGV, 26004) et la commune de la station. Prix retenu : plein tarif aller simple acheté sur le web
// (en agence et à bord plus cher, indiqué dans la source). Arrêt intermédiaire ou trajet entre stations : aucun prix.
const TRANSALTITUDE={validFrom:'2026-11-28',validUntil:'2027-04-25',checkedAt:'2027-01-02',
 web:{oisans:[23.50,25.50,30],vercors:[18,20,25],valence:[33.50,35.50,40]},
 lines:{TA2A:['38185',['38253'],'oisans','les-2-alpes'],TAAH:['38185',['38191'],'oisans','lalpe-dhuez'],
  TAAU:['38185',['38020'],'oisans','auris-en-oisans'],TAOZ:['38185',['38289'],'oisans','oz-3300'],
  TAVA:['38185',['38527'],'oisans','vaujany'],TAVR:['38185',['38550'],'oisans','villard-reculas'],
  TAAG:['38185',['38264'],'vercors','alpe-du-grand-serre'],TAGV:['38185',['38186'],'vercors','gresse-en-vercors'],
  TAME:['38185',['38225'],'vercors','autrans'],TALA:['38185',['38205'],'vercors','lans-en-vercors'],
  TACO:['38185',['38548'],'vercors','villard-de-lans'],
  TAVM:['26004',['38225','38205'],'valence','autrans'],TAVC:['26004',['38548','38129'],'valence','correncon-en-vercors']}};
function transaltitudeFare(leg){
 if(!leg||leg.kind==='walk'||leg.mode!=='Bus'||typeof leg.provider!=='string'||typeof leg.departure!=='string')return null;
 if(!/^(?:REGION\s*-\s*)?cars\s+r[ée]gion\s+transaltitude$/i.test(leg.provider.trim()))return null;
 const L=TRANSALTITUDE.lines[String(leg.line||'').trim().toUpperCase()];if(!L)return null;
 const day=leg.departure.slice(0,10);if(day<TRANSALTITUDE.validFrom||day>TRANSALTITUDE.validUntil)return null;
 const raw=leg.gtfsRaw||{},pick=(v,p)=>typeof v==='string'&&v?v:(p&&(p.stopId||p.stop_id||p.id))||null;
 const code=id=>{const m=/^FR:(\d{5}):ZE:\d+:TRANSALTITUDE$/.exec(String(id||''));return m?m[1]:null;};
 const a=code(pick(raw.from,leg.fromPoint)),b=code(pick(raw.to,leg.toPoint));if(!a||!b)return null;
 const [origine,stations,groupe,page]=L;
 if(!((a===origine&&stations.includes(b))||(b===origine&&stations.includes(a))))return null;
 const [web,agence,bord]=TRANSALTITUDE.web[groupe];
 const url='https://www.transaltitude.fr/fr/station/'+page+'/';
 return {amount:web,currency:'EUR',network:'Transaltitude · '+(origine==='26004'?'Valence TGV':'Grenoble')+' ↔ station',validityMinutes:null,
  source:'Transaltitude · aller simple plein tarif sur le web, saison 2026-2027 (en agence '+agence.toFixed(2).replace('.',',')+' €, à bord '+bord+' €) · '+url+' (vérifié le '+TRANSALTITUDE.checkedAt+')'};
}
function line274Fare(leg){
 if(!leg||leg.kind==='walk'||leg.mode!=='Bus'||typeof leg.provider!=='string'||typeof leg.departure!=='string')return null;
 if(!/^cars\s*r[ée]gion\s*haute[- ]savoie$/i.test(leg.provider.trim())||String(leg.line||'').trim()!=='274')return null;
 const day=leg.departure.slice(0,10);if(day<L274.validFrom||day>L274.validUntil)return null;
 const raw=leg.gtfsRaw||{},pick=(v,p)=>typeof v==='string'&&v?v:(p&&(p.stopId||p.stop_id||p.id))||null;
 const code=id=>{const m=/^FR:(\d{4,5}):ZE:\d+:HAUTExSAVOIE$/.exec(String(id||''));return m?m[1]:null;};
 const a=code(pick(raw.from,leg.fromPoint)),b=code(pick(raw.to,leg.toPoint));if(!a||!b)return null;
 const ga=L274.geneva.includes(a),gb=L274.geneva.includes(b);if(ga===gb)return null;
 const z=L274.zone[ga?b:a],p=L274.price[z];if(!p)return null;
 return {amount:p[0],currency:'EUR',network:'Ligne 274 · zone '+z+' (billet unité Parcours)',validityMinutes:null,
  combined:{amount:p[1],covers:ZONE10.network,label:'billet unité Parcours + zone 10'},
  source:'Ligne 274 · zone '+z+' <> Genève · grille officielle du 13/12/2026 au 11/12/2027 · '+L274.source+' (vérifiée le '+L274.checkedAt+')'};
}
// tpg, lignes urbaines transfrontalières entre Saint-Julien-en-Genevois (zone 230) et le canton de Genève (zone 10) :
// billet Léman Pass multizones 10+230, 4,90 €, 90 min, tous modes dans les deux zones — même grille officielle 272
// (« Titre Multizones 10,230 ») et lemanpass.com/tarifs. Seule la localité « Saint-Julien » (nom officiel d'arrêt
// « Saint-Julien, … ») est prouvée en zone 230 ; Collonges, Archamps, etc. : aucun prix.
function lemanMultizone230Fare(leg){
 if(!leg||leg.kind==='walk'||leg.mode!=='Bus'||typeof leg.provider!=='string'||typeof leg.departure!=='string')return null;
 if(!TPG.test(leg.provider.trim()))return null;
 if(/^\s*(?:27[124])\s*$/.test(String(leg.line||'').replace(/^[A-Za-z]+\s+/,'')))return null;
 const day=leg.departure.slice(0,10);if(day<L272.validFrom||day>L272.validUntil)return null;
 const head=n=>{const raw=String(typeof n==='string'?n:(n&&typeof n==='object'?(n.name||n.stopName||n.label||''):''));
  return raw.includes(',')?raw.split(',')[0].normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().trim():'';};
 // Zone 230 officielle = « St-Julien y compris Collonges et Valleiry » (lemanpass.com/tarifs) ; billet 10+230 : 4,90 €
 // (lemanpass.com/points-de-vente, code 10230). Archamps et autres communes : non prouvé, aucun prix.
 const sj=n=>['saint-julien','collonges','valleiry'].includes(head(n))&&!/douane/i.test(String(n));
 if(!((sj(leg.from)&&zone10Locality(leg.to))||(sj(leg.to)&&zone10Locality(leg.from))))return null;
 return {amount:4.90,currency:'EUR',network:'Léman Pass multizones 10+230',validityMinutes:90,
  combined:{amount:4.90,covers:ZONE10.network,label:'Léman Pass multizones 10+230'},
  source:'Léman Pass · billet multizones 10+230, 90 min · https://www.lemanpass.com/points-de-vente/ et '+L272.source+' (vérifié le 2026-12-25)'};
}
// STAR'T (Thonon Agglomération) : tarif par zone de l'arrêt. Zone A / zone B = listes officielles de communes
// (star-t.fr, « Titres & abonnements ») ; chaque arrêt ci-dessous a sa commune (Base Adresse Nationale) ET le
// zone_id du flux officiel concordants (517 arrêts, relevé du 15/11/2026, docs/sources-tarifs/start-arrets.txt).
// Ticket 1 heure tout public : 1,20 € dans une zone, 2,20 € entre A et B. Arrêt absent ou discordant, ligne 271,
// lignes scolaires : aucun prix.
const START_ZONE={A:new Set('AL_BOTA1 AL_BOTA2 AL_BOUG1 AL_BOUG2 AL_CENT1 AL_CENT2 AL_CERB1 AL_CERB2 AL_CHA1 AL_CHA2 AL_CHVI1 AL_CHVI2 AL_COML1 AL_COML2 AL_CRES1 AL_CRES2 AL_CTON1 AL_CTON2 AL_EGL1 AL_EGL2 AL_GOUI1 AL_GOUI2 AL_GRAA1 AL_HUTI2 AL_LASS1 AL_LASS2 AL_LAUR1 AL_LAUR2 AL_LEYR1 AL_LEYR2 AL_MACH1 AL_MACH2 AL_MESD1 AL_MESD2 AL_MESI1 AL_MESI2 AL_MONT1 AL_MONT2 AL_NOYE1 AL_NOYE2 AL_NOYE5 AL_ORAT1 AL_ORAT2 AL_SOUR1 AL_SOUR2 AL_VALE1 AL_VALE2 AL_VSF1 AL_VSF2 AR_CHL1 AR_CHL2 AR_DEUD1 AR_DEUD2 AR_ERMI1 AR_ERMI2 AR_LONN1 AR_LONN2 AR_PRCA1 AR_PRCA2 At_Boug1 At_Boug2 AT_CEAU1 AT_CEAU2 At_Char1 At_Char2 AT_CHEn1 AT_CHEn2 AT_CIM1 AT_CIM2 AT_CON1 AT_CON2 At_Ecol1 At_Ecol2 AT_FOIs1 AT_FOIs2 AT_FOSx1 AT_FOSx2 At_Lavo1 At_Lavo2 At_Long1 At_Long2 AT_PEYL1 AT_PEYL2 AT_PICA1 AT_PICA2 AT_PSEC1 AT_PSEC2 At_Saug1 At_Saug2 AT_SAVo1 AT_SAVo2 AT_SECH1 AT_SECH2 At_Vign1 At_Vign2 CE_EC1 CE_PESS1 CE_PESS2 CE_REYR1 CE_REYR2 DR_CHEV1 DR_CHEV2 DR_CHL1 DR_CHL2 DR_MAUG1 DR_MAUG2 DR_XLIE1 DR_XLIE2 LY_CAPI1 LY_CAPI2 LY_CIM1 LY_CIM2 LY_CRUT1 LY_CRUT2 Ly_Ctre1 LY_HERM1 LY_HERM2 LY_MOUA1 LY_MOUA2 LY_TROS1 LY_TROS2 MA_5CHE1 MA_5CHE2 MA_AGRS1 MA_AGRS2 MA_BRI1 MA_BRI2 MA_CCOM1 MA_CMON1 MA_CMON2 MA_COLL1 MA_COLL2 MA_DRTY1 MA_DRTY2 MA_DURS1 MA_DURS2 MA_ECOL1 MA_ECOL2 MA_JOUV1 MA_JOUV2 MA_LACR1 MA_LACR2 MA_MCDO1 MA_MCDO2 MA_RFOR1 MA_RFOR2 MA_RONS1 MA_RONS2 MA_SALL1 MA_SALL2 MA_SPO1 MA_SPO2 MA_VIL1 MA_VIL2 MA_ZUSI1 MA_ZUSI2 O_CHAR1 O_CHAR2 O_Char4 O_CHL1 O_CHL2 O_COLO1 O_COLO2 O_FAVR1 O_FAVR2 O_FILL1 O_FILL2 O_GDCH1 O_GDCH2 O_Han1 O_Han2 O_JOUV1 O_JOUV2 O_PAMP1 O_PAMP2 O_PROP1 O_PROP2 O_SORC1 O_SORC2 O_STD1 O_STD2 O_STD3 PE_BREC1 PE_BREC2 PE_DAUD1 PE_DAUD2 PE_EPRI1 PE_GAR1 S_BONN1 S_BONN2 S_BONPO1 S_BONPO2 S_CHAV1 S_CHAV2 S_CHL1 S_CHL2 S_CHV1 S_CHV2 S_CONT1 S_CONT2 S_ECBU1 S_ECBU2 S_EG1 S_EG2 S_FILEC1 S_FILEC2 S_FILFR1 S_FILFR2 S_FILL1 S_FILL2 S_JUSS1 S_JUSS2 S_VOIE1 S_VOIE2 T_ADEP1 T_ADEP2 T_AUMO1 T_AUMO2 T_BDC1 T_BDC2 T_BDC3 T_BDC4 T_BDC5 T_BDC5B T_BDC6 T_BLC1 T_BLC2 T_CAEP1 T_CAEP2 T_ChamB1 T_ChamB2 T_CHAR1 T_CHAR2 T_CHATH1 T_CHATH2 T_Chatl1 T_Chatl2 T_CIM1 T_CIM2 T_CINL1 T_CINL2 T_CITA1 T_CITA2 T_CLAR1 T_CLAR2 T_CLCHA1 T_CLCHA2 T_CLRIA1 T_CLRIA2 T_CMED1 T_CMed2 T_COCHA1 T_COCHA2 T_COLL1 T_COLL2 T_ComRg1 T_ComRg2 T_CoPar1 T_CoPar2 T_CoPlg1 T_CoPlg2 T_CRANT1 T_CRANT2 T_CRET1 T_CRET2 T_DOIE1 T_DOIE2 T_DOUA1 T_DOUA2 T_DucSa1 T_DucSa2 T_ECLET1 T_ECLET2 T_ECMOR1 T_ECMOR2 T_EGVAL1 T_EGVAL2 T_EPIN1 T_EPIN2 T_ETUL1 T_ETUL2 T_EUR1 T_FLEY1 T_FLEY2 T_FON1 T_FON2 T_ForRi1 T_ForRi2 T_FoyCl1 T_FoyCl2 T_FUNAM1 T_FUNAV2 T_gAndr1 T_gAndr2 T_GEN1 T_GEN2 T_GNV1 T_GNV2 T_GRAEG1 T_GRAEG2 T_GREC1 T_GREC2 T_HARP1 T_HARP2 T_HOPI1 T_HOPI2 T_JARC1 T_JARC2 T_JFer1 T_JFer2 T_JJROU1 T_JJROU2 T_LETR1 T_LETR2 T_LIBE1 T_LIBE2 T_LIBE3 T_LYVER3 T_MAR1 T_MAR2 T_MARA1 T_MARA2 T_MARC1 T_MARC2 T_MARCD1 T_MASC1 T_MASC2 T_MES1 T_MES2 T_MORC2 T_MOU1 T_MOU2 T_NAR1 T_NAR2 T_PAT1 T_PAT2 T_PELE1 T_PELE2 T_Perro1 T_Perro2 T_PILL1 T_PILL2 T_Pinso1 T_Pinso2 T_Piott1 T_Piott2 T_Plant1 T_Plant2 T_PORI1 T_PORI2 T_PR1 T_PREC1 T_PREC2 T_PVER1 T_PVER2 T_RiCom1 T_RiCom2 T_ROSE1 T_ROSE2 T_SCOE1 T_SCOE2 T_sDcam1 T_sDSta1 T_sDSta2 T_SEN1 T_SEN2 T_SerrM1 T_SerrM2 T_SHOL1 T_SHOL2 T_STJOS1 T_STJOS2 T_STMA1 T_STMA2 T_TASS1 T_TASS2 T_THAL1 T_THAL2 T_Thys1 T_Thys2 T_TOL1 T_TOL2 T_TROL2 T_TUL1 T_TUL2 T_VAL1 T_VAL2 T_VerGR1 T_VerGR2 T_VERN1 T_VERN2 T_VGEG1 T_VGEG2 T_VGVIL1 T_VGVIL2 T_VIO1 T_VIO2 T_VXCAM1 T_VXCAM2 T_ZIVG1'.split(' ')),
 B:new Set('AN_LGLI1 AN_LGLI2 AN_LJMO1 BA_ABOI1 BA_ABOI2 BA_CEPI1 BA_CEPI2 BA_CHEC1 BA_CHEC2 Ba_ChL1 BA_CHL2 BA_CRAM1 BA_CRAM2 BA_CRAS1 BA_CRAS2 BA_CTIR1 BA_CTIR2 BA_GDP1 BA_GDP2 BA_PEUP1 BA_PEUP2 BA_TUIL1 BA_TUIL2 BC_CFMU2 BC_Foug1 BC_Foug2 BC_GARE1 BC_GARE2 BC_LANG1 BC_LANG2 BC_MAI1 BC_MAI2 BC_MTB1 BC_MTB2 BC_PRES1 BC_PRES2 BC_Tann1 BC_ZBrac BR_CHL1 BR_CHL2 BR_MORZ1 BR_MORZ2 CL_CHL1 CL_CHL2 CL_FICH1 CL_FICH2 CL_VERE1 CL_VERE2 D_AUBO2 D_AvLac1 D_AvLac2 D_Cas2 D_Casi1 D_coBCh0 D_COBCH1 D_COBCH2 D_COSTF1 D_CPLA1 D_CPLA2 D_EG1 D_EG2 D_MAI1 D_MAI2 D_PTCO1 D_PTCO2 D_VOIR1 EX_CHEV1 EX_CHEV2 EX_CHL1 EX_CHL2 EX_FATT1 EX_FATT2 EX_PINE1 EX_PINE2 F_PICU1 F_PICU2 F_REZI1 F_REZI2 F_SSEC1 F_SSEC2 LO_BIOL1 LO_BIOL2 LO_CHL1 LO_CHL2 LO_NVEC1 LO_NVEC2 LO_THCO2 LO_THG1 LO_THG2 LO_THOL1 LO_THOL2 LU_CHL1 LU_CHL2 MAS_CHL1 MAS_CHL2 MC_GAR1 MC_GAR2 ME_BROL1 ME_BROL2 ME_CHL1 ME_CHL2 ME_ESRT1 ME_ESRT2 ME_FRIZ1 ME_FRIZ2 ME_REPI1 ME_REPI2 ME_VERE1 ME_VERE2 VF_EC2 VF_LPSU2 VF_STHU VG_2M1 Y_MOTT1 Y_MOTT2 Y_PREP1 Y_PREP2'.split(' '))};
function startZoneFare(leg){
 if(!leg||leg.kind==='walk'||leg.mode!=='Bus'||typeof leg.provider!=='string'||typeof leg.departure!=='string')return null;
 if(!/^(?:star['’]?t(?:\s+thonon)?|thonon-les-bains\s*-\s*star['’]?t)$/i.test(leg.provider.trim()))return null;
 const line=String(leg.line||'').trim();if(!line||/^271$/.test(line)||/^(?:sTh|S[A-Z]{2,})/.test(line))return null;
 const day=leg.departure.slice(0,10);if(day<'2022-12-19'||day>'2027-03-31')return null;
 const ancien=day>'2026-12-31'?{aConfirmer:true}:{};
 const raw=leg.gtfsRaw||{},pick=(v,p)=>typeof v==='string'&&v?v:(p&&(p.stopId||p.stop_id||p.id))||null;
 const zone=id=>START_ZONE.A.has(id)?'A':START_ZONE.B.has(id)?'B':null;
 const a=zone(pick(raw.from,leg.fromPoint)),b=zone(pick(raw.to,leg.toPoint));if(!a||!b)return null;
 const inter=a!==b;
 return {amount:inter?2.20:1.20,currency:'EUR',network:inter?"STAR'T zones A+B":"STAR'T zone "+a,validityMinutes:60,...ancien,
  source:"STAR'T · ticket 1 heure tout public "+(inter?'A+B':'zone '+a)+" · https://www.star-t.fr/titres-abonnements/titres-abonnements (vérifié le 15/11/2026)"};
}
// STAR'T : trajets interzones A+B prouvés sur les lignes L et 142.
// Les Arts (Thonon, zone A) ↔ Mairie (Bons-en-Chablais, zone B).
// Ne pas généraliser à d'autres arrêts sans leur commune/zone vérifiée.
function startInterzoneFare(leg){
 if(!leg||leg.kind==='walk'||leg.mode!=='Bus'||typeof leg.provider!=='string')return null;
 if(!/^(?:star['’]?t(?:\s+thonon)?|thonon-les-bains\s*-\s*star['’]?t)$/i.test(leg.provider.trim()))return null;
 if(!/^(?:L|142)$/i.test(String(leg.line||'').trim()))return null;
 const day=typeof leg.departure==='string'?leg.departure.slice(0,10):'';
 if(day<'2022-12-19'||day>'2027-03-31')return null;
 const ancien=day>'2026-12-31'?{aConfirmer:true}:{};
 const norm=s=>String(typeof s==='string'?s:(s&&typeof s==='object'?(s.name||s.stopName||s.label||''):'')).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const a=norm(leg.from),b=norm(leg.to);
 const thonon=s=>s==='les arts'||s==='thonon les bains les arts'||s==='sacre coeur'||s==='thonon les bains sacre coeur';
 const bons=s=>s==='mairie'||s==='bons en chablais mairie';
 if(!((thonon(a)&&bons(b))||(thonon(b)&&bons(a))))return null;
 return {amount:2.20,currency:'EUR',network:"STAR'T zones A+B",validityMinutes:60,...ancien,
  source:"STAR'T · ticket 1 heure tout public A+B · https://www.star-t.fr/titres-abonnements/titres-abonnements (vérifié le 13/11/2026)"};
}
// Ales'Y (Alès) : zones tarifaires lues dans le GTFS officiel du réseau (champ zone_id des arrêts, zone 1 = centre, zone 2 = périphérie).
// Nom d'arrêt homonyme dans les deux zones => zone 2 (prudent). Source : data/gtfs/alesy-ales.zip, vérifié le 18/11/2026.
const ALESY_Z1=new Set([
 'a schenk|abbaye|acacias|alensac|alep|allemandes|alumni|amandiers|ampere|andre gide|arbousset|',
 'archives municipales|ardon|artes|aubessas|auvergne|av albert 1er|avene|badaras|bar chateau|barbusse|',
 'bartassade|bas bresis|bas pras|bassine|bertine|bilina|billot|blanas|boisset et gaujac|boissier sauvages|',
 'bonnefont|boutons or|bouzac|brabo|brigade|brissac|brussieres|bvd louis blanc|c bernard|cabries|cachin|cambons|',
 'cameyras|campnebout|camus|cap cevennes|cardonnieres|carmentramen|carnot|carrefour|carride|casanova|castellot|',
 'caussonille|cauvas|cauvel|cavalas|cavalerie|cavalier|cazevielle|celas|centr ales|cerisiers|cevennes|',
 'cfa mejannes|ch d avene|ch de vales|ch des martyrs|ch des rouves|ch du planas|ch du pont|chabrier|chalets|',
 'chanteclair|chantilly|charriere|chataigniers|chene blanc|chenes rouges|chirac|chopin|churchill|cibel|',
 'cimetiere 1|cimetiere 2|cite camont|cite peri|city|clair logis|clara|clavieres|clos villard|coiras|',
 'college diderot|college dumas|college florian|college moulin|colombier|conilheres|cornadel|coubertin|courlas|',
 'courtin|cris ca|croix clementine|croix de bauzon|croix de fauvie|croupillac|cypres|dabias|daudet bellevue|',
 'daufes|delaune|dhombres|drulhes|dumas|ecluse|ecole cendras|ecole des mines|ecole rousson|ecole st martin de v|',
 'eglantiers|eglise tamaris|entree sud|erables|ermitage|estrangladou|euzieres|faverolles|ferme aux abeilles|',
 'feverol|florian|font bastide|font vive|fontaine|fontvieille|forges|freres lumiere|g brassens|g peri|g sand|',
 'gagarine|gare routiere|gare routiere quai a|gare routiere quai b|gare routiere quai c|gare routiere quai d|',
 'gare routiere quai e|gare sncf|gascut|gatef|gayettes|genets|gevaudan|gibertine|giono|goubert|grabieux|granat|',
 'grand rue j moulin|grimoux|guibert|h boucher|halles de l abbaye|hameau du viget|haut bresis|hopital|',
 'hotel de ville|huit mai|impots|j brel|j curie|j guesde|j moulin|j perrin|j renard|j vales|j verne|jacquande|',
 'jalabert|jardins|jardins de monteze|jeanne d arc|josse|l aire|l escale|l olm|la baronne|la barriere|la baume|',
 'la blaquiere|la burguerine|la carride|la colline|la coste|la draille|la fare alais|la foret|la gigaliere|',
 'la jasse bernard|la legue|la loubiere|la luquette|la miraillette|la recherche|la royale|la serre|la source|',
 'la tourette|labahou|lacan|lacan 2|lafayette|lamourier|landers|lariasse|larnede|las paouzes|laurian|',
 'lavabreille|lavoisier|le brouzet|le chateau|le cratere|le deves|le devois|le grand devois|le lionnais|',
 'le marche|le mas|le mineur|le plot|le provencal|le puech arnaguet|le quai|le ranquet|le rieu|le soulier|',
 'lefebvre|leo lagrange|leprince ringuet|les amandiers|les astries|les blacous|les bleuets|les chenes|',
 'les chevaux|les christollines|les combes|les cotes|les elzieres|les escarieux|les espinaux|les frenes|',
 'les gourts|les jonquieres|les lauriers|les mares|les muriers|les olivettes|les oliviers|les pensions|',
 'les plantiers|les plos|les pras|les pres|les serres|les sorbiers|levreau|liberation|lycee jb dumas|',
 'lycee prevert|magnanarelles|mairie prim|maison pour tous|mal juin|maladreries|malataverne|malraux|mandela|',
 'mardilhon|marechal|margue|marignac|marmousets|marot|marronniers|mas bedosse|mas bregon|mas bruguier|mas cauvy|',
 'mas cevenol|mas chabert|mas clausel|mas d ayrolles|mas d hours|mas d olympie|mas de crante|mas de treve|',
 'mas justet|mas la garrigue|mas miger|mas rathier|mas ricaud|mas rouge|mas vidal|mazac|menudiere|mercier|',
 'mesanges|mimosas|mistral|monac|mons|montaud|monteze|montmoirac|moulin|moulin cevenol|moulin du juge|moulinet|',
 'muriers|myriapole|napoleon|narval|negadis|nicot|notre dame des pins|oliveraie|p a b|pailleras|panissiere|',
 'pansera|parc de brueges|parc expo|peguy|pelico|pelloutier|perdrix|perrache|perret|perusse|petit devois|',
 'peyremalle|peyrigoux|pierre plantee|pinsons|piscine|pist 4|place st jean|pont avene|pont d arene|pont d avene|',
 'pont neuf|pont sncf|pont vieux|poulverel|prairie|pre cevenol|pres rasclaux|prieur|primeveres|promelles|',
 'provence|puech long|pyramide|quartier auzas|quatre chemins|racine|raiol|rameau|ravel|redillon|redonnel|',
 'republique|rhone|ribot|rocade|rose des vents|roucaute|rouget de lisle|roussel|rouvegues|rouvierette|',
 'rue beauteville|rue de la meuniere|rue des mourgues|rue guynemer|rue lamartine|rue michelet|rue pablo picasso|',
 'rue sauvages|rue st vincent|rue stalingrad|ruisseau rouge|s allende|saut du loup|sauvagnac|sauve|sauvezon|',
 'serre blanc|serre des fonts|seuil d ales|severac|sicard|sidonie|silhol|silot|soleil|sous prefecture|',
 'square beltrame|st alban|st etienne|st georges|st raby|ste bernadette|sully|talabot|tamaris|tour vieille|',
 'transhumance|traouca|traverse|treillettes|trespaux|tribies|trois chenes|trouillas|val d arias|verau|vermeil|',
 'vermeillet|vieilles ecoles|vieux moulin|vignerons|vignette|vigouroux|vincent d indy|viradel|voutins|',
 'voutins expo|zephyre|zi traverse'
].join('|').replace(/\|\|/g,'|').split('|'));
const ALESY_Z2=new Set([
 'a france|a peyric|abeilleres|abribus|affenadou|agniel|aiguebelle|airolet|alauzene|algere|ancienne abbaye|',
 'antignargues|argentan|argilliers gare|arlinde|aubignac|aubrias|auzon croix|auzon rte ales|bambouseraie|',
 'baralys|barbe|barrage|bas bordezac|bastide mairie|bastides|baudenes|bayssac|beausejour|bedousse|bel air|',
 'bellevue|beraud|berbie|berguerolles|besseges|bezouts|blateiras|blateiras generargues|boissille|bordezac|',
 'boucherie|bouffaro|boulodrome|bouschets|briqueterie|brousses|brouzet|bruguerolle|bruguiere puech|',
 'cabanette bas|cabine telephonique|cabridies|cal|calade|camp figoux|camp long|camp ravin|camplogis|',
 'campsoureille|cantonade|carnoules|carreau de la mine|carrefour d39 d21|carrefour rte d ales|carriere|',
 'cassagnette|cassagnoles|castagno|castellas|cave|cave diassette|centre|ch de l olm|chambonredon camping|',
 'chamborigaud|champ de foire|champagnat|champclauson|charbes|charles bois|chateau|chatenet|cimetiere|',
 'cite carriere|cite foret|cite gare|clabades|clairac|clet meyrannes|clet passerelle|col d uglas|col du peras|',
 'college castellas|college deparcieux|college lapierre|college ledignan|conboules|condamine|corday 1|corday 2|',
 'corday lafayette sud|costes|costettes|cote de long|croisement|croisement bas|croisement haut|croix des vents|',
 'crouzet|crouzets|dansadou|danton|deaux|descente|devesoir|ecole affenadou|ecole aujac|ecole auzon|',
 'ecole brouzet les a|ecole castelnau v|ecole cruviers l|ecole de mialet|ecole generargues|ecole l affenadou|',
 'ecole la vernarede|ecole lasalle|ecole le buis|ecole le pontil|ecole le pradel|ecole massillargues a|',
 'ecole mialet|ecole navacelles|ecole petit villard|ecole st just et v|ecole st maurice de c|',
 'ecole ste cecile d a|ecole taillades|ecole thoiras corbes|ecole tornac|ecole venarede|ecoles des taillades|',
 'entree martgnargues|entree martignargues|epide|escamparas|esfiel|esperandieu|euzet|foirail|',
 'fontaine des mamans|fontanels|fontanilles|foussignargues|francisque|frigoule|gai soleil|gammal|gardonnenque|',
 'gare|gauzignan|gendarmerie|gornies|gounod|gourret|guillen|hangar des mines|hardy|haute levade e|',
 'haute levade o|henri barbusse|horloge|i borne|j callon|j delpuech|j frizon|jeu de paume|jeu du mail|l abrit|',
 'l aragon|l arboux|l astreau|l aubradou|l ayrolle|l elze|l hermet|l impostaire|l olivier|la bayte|la begude|',
 'la bruyere|la cabane|la canebiere|la cezarenque|la croisee|la droude|la fabrique|la favede lavoir|',
 'la font croutade|la frigoule|la grande terre|la jasse|la jasse station|la levade|la montagnette|la montee|',
 'la pertuiserie|la pise|la placette|la plaine|la poste|la tavernole|la tour|la valette|la vernarede|la vigere|',
 'la vignasse|la vigne|lafayette 2|lafayette 3|lafont croustade|lale|lamelouze|langevin|lardou|larnac|larriget|',
 'lascours|lauzette|lauziere|laval eglise|lavol|le buis|le campet|le figuier|le galissard|le lauret|le mathieu|',
 'le mazel|le moina|le moulinet|le paulin|le peras|le pistou|le plagnol|le planas|le portanier|le rhode|',
 'le rieusset|le roucan|le rouis|le rouvillon|le thau 1|le thau 2|le ventilateur|leo larguier|les abarines|',
 'les alegres|les appens|les arnasseaux|les arnauds|les bancels|les baraquettes|les bois|les bouzieres|',
 'les bouziges|les champs|les conques|les drouilhedes|les faisses|les fumades|les glycines|les grezes|les oules|',
 'les peupliers|les pins|les piolles|les plans|les platanes|les plots|les roches|les sources|lescruvielle|',
 'lestanier|liberte|luxeriere|luziers|lycee marie curie|m feydedie|m gonzales|madaspres|magagne|mages|',
 'magnanerie|maison de l eau|maisons blanches|malerargues|mallenches frontal|marcet|marronnier|martignargues|',
 'martinenches 1|martinet neuf escalier|martinet neuf sortie|maruejols les g|mas amouroux|mas benoit|',
 'mas de cardet|mas de l eglise|mas de l eyrolle|mas de lay|mas des chenes|mas flavard|mas icard|mas martinet|',
 'mas nadal|mas nicolas|mas pages|mas perche|mas ravin|mas rouveyrac|mas soubeyran|mas ste croix|mas sugier|',
 'massanes|massies nord|maternelle genolhac|mayestre|mazel|meilhen|meinquine|mercoiret|mercoirol|meyrannes|',
 'mialet|mikunda|montee lascours|monteils|moulin de beaux|moulin neuf|moulinas|musee du desert|nougarede|',
 'oree du bois|pallieres|palmesalade|parenove|pasteur|pastres|paussan|pegairolles|perdigones|picapoule|picasso|',
 'pied de coste|place|place colombier|place st jean de c|planette|plauzolles|pomier|pommeraie|pont d auzon|',
 'pont de l atelier|pont de la gare|pont de rastel 1|pont de rastel 2|pont de salindrenque|pont de salindres|',
 'pont des alegres|pont droude|pont troue|portal|portes|poujade|pradinas|puit thomas|quatre routes|quatre vents|',
 'r chabalier|r hermitant|ranc|rastel cimetiere|rastel sortie|ravat|raye|reigoux|remise|revety|revolution|rhode|',
 'riviere|rompue haute|ron traoucat|roquo peiro|roubarbel|rouvelongue|rouveyrolle|rouvieres|rte de genolhac|',
 'saillens haut|salle des fetes|salon de coiffure|sarrasin|savignargues|serre manie|sigoulette|sollier|',
 'sorrtie senechas|sortie senechas|souleirol|soustelle|st croix de c|st dezery|st etienne de l o|st julien de c|',
 'st paul la c|st sebastien d a|st simon|st theodorit|stade|stribick|suzon|tapet|temple|thelisse|thibon blanc|',
 'tilleul|tilleuls|titoune|traslissard|trescol eglise|trescol mosquee|trois ours|trois perdrix|trois routes|',
 'v hugo|vacquieres|valat brousses|van gogh|vendras|vernarede|viaduc|vidourle|vieilles fumades|vigiere|',
 'vignaners|villa bechard|villaret bas|villaret serre|vivi'
].join('|').replace(/\|\|/g,'|').split('|'));
function alesyFare(leg){
 if(!leg||leg.kind==='walk'||!/^ales.?y\b/i.test(String(leg.provider||'').trim()))return null;
 const day=typeof leg.departure==='string'?leg.departure.slice(0,10):'';
 if(day<'2026-11-18'||day>'2027-06-30')return null;
 const norm=s=>String(typeof s==='string'?s:(s&&typeof s==='object'?(s.name||s.stopName||s.label||''):'')).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const zone=s=>ALESY_Z2.has(s)?2:(ALESY_Z1.has(s)?1:0);
 const za=zone(norm(leg.from)),zb=zone(norm(leg.to));
 if(!za||!zb)return null;
 const src="https://www.alesy.fr/ — Ales’Y, titres occasionnels (zone 1 : 1,10 € 1 h ; zone 2 et trajet entre les 2 zones : 1,80 € 1 h 30)";
 if(za===1&&zb===1)return {amount:1.10,currency:'EUR',network:"Ales'Y zone 1",validityMinutes:60,source:src};
 return {amount:1.80,currency:'EUR',network:"Ales'Y zone 2 / entre zones",validityMinutes:90,source:src};
}
// INFLEX: only a proven cross-border pair; never assume a country from an unknown stop.
function distribusInflexFare(leg){
 if(!leg||leg.kind==='walk'||leg.mode!=='Bus'||!/^Distribus \(CA Saint-Louis Agglomération\)$/i.test(String(leg.provider||'').trim()))return null;
 const day=typeof leg.departure==='string'?leg.departure.slice(0,10):'';
 if(day<'2026-12-02'||day>'2026-12-31')return null;
 const line=String(leg.line||'').trim();
 if(!/^(603|604|608)$/.test(line))return null;
 const norm=v=>String(typeof v==='string'?v:(v&&(v.name||v.stopName||v.label)||'')).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const fr=v=>/^(?:stl |saint louis |saint louis$|sierentz |sierentz$)/.test(v)&&!/\bfrontiere\b/.test(v);
 const ch=v=>line==='608'?/^(?:(?:basel|bale|allschwil) )?bachgraben$/.test(v):/^(?:(?:basel|bale) )?schifflande$/.test(v);
 const x=norm(leg.from),y=norm(leg.to);
 if(!((fr(x)&&ch(y))||(ch(x)&&fr(y))))return null;
 return {amount:day<'2026-12-13'?3.3:3.8,currency:'EUR',network:'Distribus Inflex',validityMinutes:null,source:day<'2026-12-13'?'https://www.distribus.com/se-deplacer/se-rendre-en-suisse':'https://www.distribus.com/actualites/evolution-des-tarifs-des-transports-suisses-compter-du-13-decembre-2026'};
}
// 25/12/2026 (choix de Laurent, « A ») : après le 31/12, le dernier prix officiel 2026 reste affiché avec la mention
// « tarif 2026, à confirmer » tant que le réseau n'a pas été revérifié (jusqu'au 31/03/2027 au plus tard). Ce n'est
// jamais un prix vérifié. Les réseaux à gratuité selon le jour ne sont pas reportés le week-end.
// 31/12/2026 (Laurent : « tout doit être mis à jour et corrigé automatiquement quand c'est expiré ») : la même règle vaut
// pour toute grille qui expire ensuite, pendant 90 jours au plus, avec la date d'expiration affichée.
function dernierTarif2026(leg,grids,day){
 if(day<'2027-01-01')return null;
 const limite=new Date(Date.parse(day+'T12:00:00Z')-90*86400000).toISOString().slice(0,10);
 const line=String(leg.line||'').trim();
 const c=grids.filter(e=>valid(e)&&e.validUntil>='2026-12-31'&&e.validUntil<day&&e.validUntil>=limite&&e.modes.includes(leg.mode)&&new RegExp(e.operatorPattern,'i').test(leg.provider.trim())&&
  !(typeof e.excludeLines==='string'&&new RegExp(e.excludeLines,'i').test(line))&&
  !(typeof e.includeLines==='string'&&!new RegExp(e.includeLines,'i').test(line))&&
  !grids.some(g=>g.network===e.network&&g.validUntil>e.validUntil));
 if(c.length!==1)return null;
 const e=c[0];
 if([0,6].includes(new Date(day+'T12:00:00Z').getUTCDay())&&/^(T2C Clermont-Ferrand|SUB Nancy|STAN Nancy|Ginko Besançon|Naolib|STAS Saint-Étienne|Vitalis Poitiers|Astuce Rouen|Star Roanne)$/.test(e.network))return null;
 const mention=e.validUntil==='2026-12-31'?'tarif 2026, à confirmer':'tarif expiré le '+e.validUntil.split('-').reverse().join('/')+', à confirmer';
 return {amount:e.amount,currency:e.currency,network:e.network,validityMinutes:Number.isFinite(e.validityMinutes)?e.validityMinutes:null,aConfirmer:true,mention,
  source:e.network+' · '+e.product+' · '+e.source+' (vérifié le '+e.checkedAt+', '+mention+')'};
}
// Île-de-France : ticket unique Métro-Train-RER (métro, RER, Transilien, 2 h) et ticket Paris Région <> Aéroports.
// Sources lues le 30/12/2026 : service-public.gouv.fr (actualité A18679) et iledefrance-mobilites.fr, grilles 2026 et 2027.
// Gares hors Île-de-France desservies par ces lignes (département de la commune la plus proche, relevé sur les horaires
// du dépôt, plus Malesherbes par prudence) : aucun prix. Lignes TER : aucun prix.
const IDF_HORS=new Set(["auneau","bonneval","boran sur oise","bueil","champigny sur yonne","chantilly gouvieux","chartres","chateau thierry","chezy sur marne","creil","crepy en valois","dordives","dreux","epernon","etigny veron","ferrieres fontenay","gare de chantilly gouvieux","gare de ferrieres fontenay","jouy","la borne blanche","la ferte milon","la villette saint prest","lavilletertre","le plessis belleville","liancourt saint pierre","maintenon","malesherbes","marchezais broue","mareuil sur ourcq","montargis","nanteuil le haudouin","nogent l artaud charly","ormoy villers","orry la ville coye","pont sur yonne","precy sur oise","saint leu d esserent","saint piat","sens","vernon giverny","villeneuve la guyard","villeneuve sur yonne","voves"]);
const IDF_TRAINS=['transilien_idf','idfm-idfm-1046','idfm-idfm-71'];
const IDF_PRIX={'2026':[2.55,14],'2027':[2.60,14.90]};
const IDF_RESEAU='Île-de-France · Métro-Train-RER';
function idfRailFare(leg){
 if(!leg||leg.kind==='walk'||typeof leg.departure!=='string')return null;
 const id=String(leg.gtfsRaw?.networkId||leg.networkId||''),metro=leg.mode==='Métro';
 if(!(metro&&/^idfm[_-]/.test(id))&&!((leg.mode==='Train'||leg.mode==='RER')&&IDF_TRAINS.includes(id)))return null;
 if(/\bTER\b/i.test(String(leg.line||'')))return null;
 const prix=IDF_PRIX[leg.departure.slice(0,4)];if(!prix)return null;
 const nom=v=>String(typeof v==='string'?v:(v?.name||v?.stopName||''));
 const cle=v=>nom(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 if(!nom(leg.from)||!nom(leg.to)||IDF_HORS.has(cle(leg.from))||IDF_HORS.has(cle(leg.to)))return null;
 const aero=[leg.from,leg.to].some(v=>/^(?:roissypole )?aeroport\b|^orly [1-4]/.test(cle(v)));
 const source='https://www.iledefrance-mobilites.fr/tarifs-titres-de-transport-en-commun';
 if(aero)return {amount:prix[1],currency:'EUR',network:'Île-de-France · ticket Aéroports',validityMinutes:120,
  combined:{amount:prix[1],covers:IDF_RESEAU,label:'ticket Paris Région <> Aéroports'},source:'Ticket Paris Région <> Aéroports, plein tarif · '+source};
 return {amount:prix[0],currency:'EUR',network:IDF_RESEAU,validityMinutes:120,source:'Ticket Métro-Train-RER, plein tarif · '+source};
}
// Île-de-France : ticket Bus-Tram (bus, tram, Tzen, Noctilien bus, TAD, cars express, câble C1, funiculaire ; 1 h 30).
// Orlybus, Roissybus → ticket Aéroports (couvert par idfRailFare). OrlyVal → pas un bus/tram.
// Sources : iledefrance-mobilites.fr tarifs 2026 et 2027, ratp.fr/titres-et-tarifs/ticket-bus-tram, CGVU ticket Bus-Tram juin 2026.
const IDF_BUS_PRIX={'2026':2.05,'2027':2.10};
function idfBusTramFare(leg){
 if(!leg||leg.kind==='walk'||typeof leg.departure!=='string')return null;
 const m=leg.mode;if(m!=='Bus'&&m!=='Tram'&&m!=='Trolleybus'&&m!=='Funicular'&&m!=='Cable car')return null;
 const id=String(leg.gtfsRaw?.networkId||leg.networkId||'');
 if(!/^idfm[_-]/.test(id))return null;
 const line=String(leg.line||'').trim();
 if(/orlybus|roissybus/i.test(line))return null;
 const prix=IDF_BUS_PRIX[leg.departure.slice(0,4)];if(!prix)return null;
 const source='https://www.iledefrance-mobilites.fr/tarifs-titres-de-transport-en-commun';
 return {amount:prix,currency:'EUR',network:'Île-de-France · Bus-Tram',validityMinutes:90,source:'Ticket Bus-Tram, plein tarif · '+source};
}
// 30/12/2026 (Laurent : « oui ») : TGV INOUI, OUIGO, Intercités → prix maximum officiel du plein tarif en 2de classe.
let plafonds=null;
function setPlafonds(d){plafonds=d;}
// Noms des horaires ↔ noms des grilles tarifaires (même gare, écriture différente).
const GARES_AUTRES_NOMS={'PARIS GARE DU NORD':'PARIS NORD','PARIS BERCY BOURG PAYS D AUV':'PARIS BERCY','PARIS BERCY BOURGOGNE PAYS D AUVERGNE':'PARIS BERCY','NIMES CENTRE':'NIMES','AVIGNON CENTRE':'AVIGNON','AEROPORT CHARLES DE GAULLE TGV':'AEROPORT CDG TGV ROISSY','AEROPORT CDG2 TGV ROISSY':'AEROPORT CDG TGV ROISSY','CHAMPAGNE ARDENNE TGV':'CHAMPAGNE ARDENNE','BESANCON FRANCHE COMTE TGV':'BESANCON F COMTE TGV','MOUTIERS SALINS BRIDES LES B':'MOUTIERS SALINS BRIDES L BAINS'};
function cleGare(v){const k=cleBrute(v);return GARES_AUTRES_NOMS[k]||k;}
function cleBrute(v){return String(typeof v==='string'?v:(v?.name||v?.stopName||'')).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase()
 .replace(/[^A-Z0-9]+/g,' ').replace(/\bHALL\b|\bET\b|\b\d+\b/g,' ').replace(/\bSAINTE?\b/g,m=>m.length>5?'STE':'ST').replace(/\s+/g,' ').trim().replace(/ (VILLE|GARE SNCF|GARE)$/,'');}
function plafondSncf(leg){
 if(!plafonds||!leg||leg.kind==='walk'||leg.mode!=='Train'||typeof leg.departure!=='string')return null;
 const txt=[leg.line,leg.provider,leg.gtfsRaw?.from,leg.gtfsRaw?.routeId].filter(Boolean).join(' ');
 if(/lyria|l[ée]man|eurostar|trenitalia|renfe|\bTER\b/i.test(txt))return null;
 // Les horaires embarqués ne portent qu'un code de ligne (« 001B ») : la marque est dans l'identifiant officiel SNCF.
 const code=String(leg.sncfTripId||leg.tripId||'').match(/_[A-Z]:(OUI|OGO|IC|ICN):/)?.[1];
 const marque=/ouigo/i.test(txt)?(/classique/i.test(txt)?'ouigoClassique':'ouigo'):/inoui/i.test(txt)?'inoui':/intercit/i.test(txt)?'intercites':{OUI:'inoui',OGO:'ouigo',IC:'intercites',ICN:'intercites'}[code]||null;
 const t=marque&&plafonds[marque];if(!t||!t.depuis||leg.departure.slice(0,10)<t.depuis)return null;
 const amount=t.prix[[cleGare(leg.from),cleGare(leg.to)].sort().join('|')];if(!(amount>0))return null;
 const nom={inoui:'TGV INOUI',ouigo:'OUIGO',ouigoClassique:'OUIGO Train Classique',intercites:'Intercités'}[marque];
 return {amount,currency:'EUR',network:nom,plafond:true,validityMinutes:null,source:nom+' · prix maximum officiel, plein tarif 2de classe · '+plafonds.source};
}
// Rhônexpress : 16,30 € en ligne (17,40 € au distributeur) jusqu'au 3/01/2027 (rhonexpress.fr/fr_FR/tarifs) ; 16 € annoncés
// à partir du 4/01/2027 (presse ; le site officiel n'avait pas encore publié le montant le 31/12/2026 : « à confirmer »).
function rhonexpressFare(leg){
 if(!leg||leg.kind==='walk'||typeof leg.departure!=='string'||!/rh[oô]n[- ]?express/i.test(String(leg.line||'')+' '+String(leg.provider||'')))return null;
 const day=leg.departure.slice(0,10);if(day<'2026-12-01'||day>'2027-12-31')return null;
 const nouveau=day>='2027-01-04';
 return {amount:nouveau?16:16.30,currency:'EUR',network:'Rhônexpress',validityMinutes:null,...(nouveau?{aConfirmer:true,mention:'prix annoncé, à confirmer'}:{}),
  source:nouveau?'Rhônexpress · aller simple annoncé à partir du 4/01/2027 · https://www.economiematin.fr/rhonexpress-tarifs-2027-janvier-septembre-correspondances-tcl (vérifié le 31/12/2026)':'Rhônexpress · aller simple en ligne (17,40 € au distributeur) · https://www.rhonexpress.fr/fr_FR/tarifs (vérifié le 31/12/2026)'};
}
// Pays de Gex (zone Léman Pass 250) : trajet en bus TPG entièrement côté français. Prix lu le 31/12/2026 sur la page de
// l'agglomération (non datée : « à confirmer »). Challex et Pougny (zone 240) et tout arrêt suisse sont exclus.
const GEX=/^(ferney|pr[eé]vessin(-mo[eë]ns)?|saint-genis|thoiry), /i;
function paysDeGexFare(leg){
 if(!leg||leg.kind==='walk'||leg.mode!=='Bus'||typeof leg.departure!=='string'||!TPG.test(String(leg.provider||'').trim()))return null;
 const day=leg.departure.slice(0,10);if(day<'2026-12-13'||day>'2027-12-11')return null;
 const nom=v=>String(typeof v==='string'?v:v&&v.name||'').trim();
 if(!GEX.test(nom(leg.from))||!GEX.test(nom(leg.to)))return null;
 return {amount:1.60,currency:'EUR',network:'Léman Pass · billet local zone 250 (Pays de Gex)',validityMinutes:60,aConfirmer:true,mention:'prix de l’agglo, à confirmer',
  source:'Pays de Gex agglo · billet unitaire zone 250 · https://www.paysdegexagglo.fr/9688-tarifs-et-points-de-vente.htm (lu le 31/12/2026)'};
}
// 01/01/2027 : le nom d'un réseau dans les horaires n'est pas toujours celui de sa grille. Correspondances exactes
// seulement (même réseau, écrit autrement) : un nom absent de cette liste n'est jamais rapproché.
const ALIAS_RESEAUX={'Réseau interurbain Mobigo':'Mobigo Saône-et-Loire (71)','CAR Mobigo (71)':'Mobigo Saône-et-Loire (71)','DiviaMobilités Dijon':'Divia','Divia Mobilités (Dijon)':'Divia','Rubis Bourg-en-Bresse':'Rubis','Ginko Besançon':'Ginko (Besançon)',
 'TAO Orléans':'TAO','TAO (Orléans Métropole)':'TAO','STAR Rennes':'STAR','Naolib Nantes':'Naolib','Naolib (Nantes Métropole)':'Naolib',
 'TBM (Bordeaux Métropole)':'TBM','ilévia Métropole Européenne de Lille':'ILEVIA','ilévia (Métropole Européenne de Lille)':'ILEVIA',
 'T2C (Clermont Auvergne Métropole)':'T2C',
 // 02/01/2027 (inventaire AURA + frontière suisse) : noms réels des flux GTFS que les grilles ne reconnaissaient pas.
 'T2C (Clermont Auvergne Métropole, SMTC)':'T2C','Optymo (Territoire de Belfort)':'Optymo','OPTYMO urbain':'Optymo','OPTYMO suburbain':'Optymo',
 'Moova (CA de Vesoul)':'Moova (Vesoul)','Réseau urbain moova':'Moova (Vesoul)','moova':'Moova (Vesoul)',
 'Réseau urbain Ginko':'Ginko (Besançon)','Ginko':'Ginko (Besançon)','Tallis (CA ECLA, Lons-le-Saunier)':'Tallis (Lons)',
 'monRéZO (CUCM Le Creusot – Montceau-les-Mines)':'monRéZO','Réseau urbain MonRéZO':'monRéZO','CUCM':'monRéZO',
 "L'va Vienne":'L’va','VIENNE - L’va':'L’va',
 'Navettes saisonnières Tignes':'Navettes Tignes','Tignes':'Navettes Tignes',"Navettes saisonnières Val d'Isère":'Navettes Val-d’Isère','STVI':'Navettes Val-d’Isère',
 'Navettes hivernales des 2 Alpes':'Les 2 Alpes · lignes 1 à 8','2 ALPES':'Les 2 Alpes · lignes 1 à 8'};
function fareFor(leg,grids){
 const plafond=plafondSncf(leg);if(plafond)return plafond;
 const inflex=distribusInflexFare(leg);if(inflex)return inflex;
 const rx=rhonexpressFare(leg);if(rx)return rx;
 if(!Array.isArray(grids))grids=GRIDS;
 const zoned=officialZoneFare(leg);if(zoned)return zoned;
 const alesy=alesyFare(leg);if(alesy)return alesy;
 const leman=lemanPassFare(leg);if(leman)return leman;
 const startZ=startZoneFare(leg);if(startZ)return startZ;
 const startAB=startInterzoneFare(leg);if(startAB)return startAB;
 const l272=line272Fare(leg);if(l272)return l272;
 const gex=paysDeGexFare(leg);if(gex)return gex;
 const l274=line274Fare(leg);if(l274)return l274;
 const tal=transaltitudeFare(leg);if(tal)return tal;
 const lm230=lemanMultizone230Fare(leg);if(lm230)return lm230;
 const z10=zone10Fare(leg);if(z10)return z10;
 const idf=idfRailFare(leg);if(idf)return idf;
 const idfbt=idfBusTramFare(leg);if(idfbt)return idfbt;
 if(!leg||leg.kind==='walk'||typeof leg.provider!=='string'||!leg.provider.trim())return null;
 if(Object.hasOwn(ALIAS_RESEAUX,leg.provider.trim()))leg={...leg,provider:ALIAS_RESEAUX[leg.provider.trim()]};
 // Official departmental GTFS agency names carry a REGION prefix.
 leg={...leg,provider:leg.provider.trim().replace(/^REGION\s*-\s*(?=cars\s+r[ée]gion\s+(?:ain|allier|ard[èe]che|cantal|dr[ôo]me|is[èe]re|haute[- ]loire|loire|puy[- ]de[- ]d[ôo]me|haute[- ]savoie|savoie)$)/i,'')};
 const day=typeof leg.departure==='string'?leg.departure.slice(0,10):null;if(!day)return null;
 // Certaines liaisons Cars Région Ain ont des tarifs locaux dérogatoires.
 if(/^cars\s*r[ée]gion\s*ain$/i.test(leg.provider.trim())){
  const line=String(leg.line||'').trim();
  const stops=[leg.from,leg.to,leg.fromPoint,leg.toPoint].map(s=>String(typeof s==='string'?s:(s&&typeof s==='object'?(s.name||s.stopName||s.label||s.address||''):'')).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase());
  if(/^A32$/i.test(line)||stops.some(s=>/\b(neyron|beligneux|crepieux|beynost|dompierre|lyon)\b/.test(s)))return null;
 }
 const matches=grids.filter(e=>valid(e)&&e.modes.includes(leg.mode)&&new RegExp(e.operatorPattern,'i').test(leg.provider.trim())&&
  day>=e.validFrom&&day<=e.validUntil&&
  !(typeof e.excludeLines==='string'&&new RegExp(e.excludeLines,'i').test(String(leg.line||'').trim()))&&
  !(typeof e.includeLines==='string'&&!new RegExp(e.includeLines,'i').test(String(leg.line||'').trim())));
 if(!matches.length)return dernierTarif2026(leg,grids,day);
 if(matches.length!==1)return null; // ambiguïté = pas de prix
 const e=matches[0];
 if(e.network==='T2C Clermont-Ferrand'){const m=String(leg.departure).match(/T(\d{2}):(\d{2})/);const dow=new Date(day+'T12:00:00Z').getUTCDay();if(!m&&[0,1,6].includes(dow))return null;const minutes=m?Number(m[1])*60+Number(m[2]):0;if(dow===0||(dow===6&&minutes>=255)||(dow===1&&minutes<90))return {amount:0,currency:'EUR',network:e.network,validityMinutes:null,source:'Week-end gratuit · https://www.t2c.fr/page/la-gratuite-les-samedis-et-dimanches'};}
 // SUB: no verified price on free-travel days until the entire portion's territory is proven.
 if(e.network==='SUB Nancy' && ([0,6].includes(new Date(day+'T12:00:00Z').getUTCDay()) || day==='2026-12-25'))return null;
 if(e.network==='STAN Nancy' && (e.amount===0 || [0,6].includes(new Date(day+'T12:00:00Z').getUTCDay()) || ['2026-08-15','2026-11-01','2026-11-11','2026-12-25'].includes(day)))return {amount:0,currency:'EUR',network:e.network,validityMinutes:null,source:e.source};
 if(e.network==='Ginko Besançon' && new Date(day+'T12:00:00Z').getUTCDay()===6)return {amount:0,currency:'EUR',network:e.network,validityMinutes:null,source:'Samedi gratuit · https://www.besancon.fr/actualite/ginko-nouveaux-tarifs-a-partir-du-1er-juillet/'};
 // 02/01/2027 : STAS gratuit chaque samedi, du premier tram (4 h) au dernier (1 h le dimanche), jusqu'au 31/12/2027.
 if(e.network==='STAS Saint-Étienne'){const m=String(leg.departure).match(/T(\d{2}):(\d{2})/),dow=new Date(day+'T12:00:00Z').getUTCDay(),h=m?Number(m[1]):null;
  if((dow===6||dow===0)&&h===null)return null;
  if(day<='2027-12-31'&&((dow===6&&h>=4)||(dow===0&&h<1)))return {amount:0,currency:'EUR',network:e.network,validityMinutes:null,source:'Samedi gratuit (4 h – 1 h), expérimentation jusqu’au 31/12/2027 · https://www.saint-etienne.fr/actualites/stas-le-samedi-cest-gratuit'};}
 // 02/01/2027 : Vitalis gratuit le mercredi 13 h – 19 h et du samedi 4 h au dimanche 4 h (CGVU Vitalis du 01/07/2026).
 if(e.network==='Vitalis Poitiers'){const m=String(leg.departure).match(/T(\d{2}):(\d{2})/),dow=new Date(day+'T12:00:00Z').getUTCDay(),h=m?Number(m[1]):null;
  if([0,3,6].includes(dow)&&h===null)return null;
  if((dow===3&&h>=13&&h<19)||(dow===6&&h>=4)||(dow===0&&h<4))return {amount:0,currency:'EUR',network:e.network,validityMinutes:null,source:'Gratuité Vitalis (mercredi 13 h – 19 h, samedi 4 h – dimanche 4 h) · https://img-scoop-cms.airweb.fr/uploads/sites/3/CGVU-01072026.pdf'};}
 // 02/01/2027 : réseau Astuce gratuit le samedi (Métropole Rouen Normandie, titre « Samedi gratuit »).
 if(e.network==='Astuce Rouen'&&new Date(day+'T12:00:00Z').getUTCDay()===6)return {amount:0,currency:'EUR',network:e.network,validityMinutes:null,source:'Samedi gratuit (titre gratuit à valider) · https://metropole-rouen-normandie.fr/print-node/3950'};
 // 02/01/2027 : Star Roanne gratuit pour tous le samedi et le dimanche (Roannais Agglomération, depuis septembre 2023).
 if(e.network==='Star Roanne'&&[0,6].includes(new Date(day+'T12:00:00Z').getUTCDay()))return {amount:0,currency:'EUR',network:e.network,validityMinutes:null,source:'Gratuit le week-end · https://www.aggloroanne.fr/fileadmin/Aggloroanne.fr/6_Documents/Actualites/2023/09-Septembre-2023/MAG_AGGLO_SEPTEMBRE_2023_OK_planche.pdf'};
 // Naolib (Nantes) : gratuit du samedi 00h00 au dimanche 23h59 inclus (confirmé par Nantes Métropole et par
 // un second récit indépendant du réseau), quel que soit le lieu de résidence du voyageur.
 if(e.network==='Naolib' && [0,6].includes(new Date(day+'T12:00:00Z').getUTCDay()))return {amount:0,currency:'EUR',network:e.network,validityMinutes:null,source:'Week-end gratuit (samedi 00h00 – dimanche 23h59) · https://metropole.nantes.fr/actualites/nos-bons-plans-pour-se-deplacer-et-stationner-a-nantes-la-nuit'};
 // 30/12/2026 (Laurent a la carte illico LIBERTÉ) : tarifs Proximité 2027 publiés par la Région avec cette carte.
 if(e.amount===4&&e.validFrom==='2027-01-01'&&/^Cars Région/.test(e.network)&&/^illico_liberte(_jeunes)?$/.test(carte()||'')){
  // JEUNES : -50 % tous les jours (2 €). SOLIDAIRE et MOBILITÉ : réduction non confirmée sur ces cars, plein tarif.
  const jeunes=carte()==='illico_liberte_jeunes',amount=jeunes||weekendOuFerie(day)?2:2.8;
  return {amount,currency:e.currency,network:e.network,validityMinutes:180,source:e.network+' · 1 voyage avec carte illico LIBERTÉ'+(jeunes?' JEUNES':'')+' · '+e.source+' (vérifié le 2026-12-30)'};
 }
 return {amount:e.amount,currency:e.currency,network:e.network,validityMinutes:Number.isFinite(e.validityMinutes)?e.validityMinutes:null,
  source:e.network+' · '+e.product+' · '+e.source+' (vérifié le '+e.checkedAt+')'};
}
function carte(){try{return typeof root.CP_CARTE_SNCF==='function'?root.CP_CARTE_SNCF():null;}catch(_){return null;}}
function weekendOuFerie(day){
 const d=new Date(day+'T12:00:00Z'),y=d.getUTCFullYear();
 if(d.getUTCDay()===0||d.getUTCDay()===6||/-(01-01|05-01|05-08|07-14|08-15|11-01|11-11|12-25)$/.test(day))return true;
 // Pâques (calcul grégorien), puis lundi de Pâques, Ascension et lundi de Pentecôte.
 const a=y%19,b=Math.floor(y/100),c=y%100,h=(19*a+b-Math.floor(b/4)-Math.floor((b-Math.floor((b+8)/25)+1)/3)+15)%30,
  l=(32+2*(b%4)+2*Math.floor(c/4)-h-c%4)%7,m=Math.floor((a+11*h+22*l)/451),
  paques=Date.UTC(y,Math.floor((h+l-7*m+114)/31)-1,((h+l-7*m+114)%31)+1,12);
 return [1,39,50].some(n=>paques+n*864e5===d.getTime());
}
const api={ALIAS_RESEAUX,GRIDS,fareFor,setPlafonds,cleGare,plafondSncf,weekendOuFerie,valid,officialZoneFare,lemanPassFare,startInterzoneFare,startZoneFare,zone10Fare,line272Fare,line272Locality,line274Fare,lemanMultizone230Fare,stationKey};
if(typeof module==='object'&&module.exports)module.exports=api;
root.CPTransportFareGrids=api;
if(root.document&&typeof root.fetch==='function')
 root.fetch('data/plafonds-sncf.json?j='+new Date().toISOString().slice(0,10)).then(r=>r.ok?r.json():null).then(d=>{if(d)setPlafonds(d);}).catch(()=>{});
})(typeof window!=='undefined'?window:globalThis);
