#!/usr/bin/env python3
"""Convoyage Ultra — prépare côté serveur de petits flux GTFS officiels servis par l'application.

1. Extrait de l'agrégat régional Oùra (data.gouv) les réseaux absents des flux propres
   (J'y bus Rumilly, TAM Ambérieu, Cars Région Isère, Cars Région Savoie) en GTFS réduits.
2. Recopie les flux propres déjà utilisés (TAC, Synchro, Ondéa, Star't) pour qu'ils soient servis
   depuis le site de l'application (même origine : pas de blocage CORS sur le téléphone).

Aucun horaire ni tarif n'est créé : les sources sont les GTFS et fiches horaires officiels, avec leurs
fare_attributes / fare_rules quand le producteur les publie. Chaque fichier est validé (tables
obligatoires, calendrier, références) et plafonné en taille ; un manifeste daté (SHA-256) est écrit.
Usage : python3 scripts/build_regional_gtfs.py [--aggregate fichier.zip] [--out data/gtfs] [--offline]
"""
import gc, time, argparse, csv, hashlib, io, json, os, re, sys, tempfile, unicodedata, urllib.request, zipfile, datetime
from copy import copy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gtfs_heure_paris import vers_heure_paris

UA = {'User-Agent': 'ConvoyageUltra-GTFS/1.0'}
MAX_OUT = 12 * 1024 * 1024
MAX_FILE = 64 * 1024 * 1024  # taille décompressée maximale d'une table acceptée par le chargeur de l'application
# 28/11/2026 : opentransportdata.swiss (portail officiel suisse) renvoie 403 Forbidden à toute requête
# automatisée — y compris avec un User-Agent de navigateur courant, et même depuis un vrai navigateur
# (pare-feu anti-robot/anti-datacenter, pas une simple vérification d'en-tête). On passe par le miroir
# MobilityData (mobilitydatabase.org), qui republie ce même flux GTFS officiel suisse sans ce blocage.
# Authentification : jeton de rafraîchissement (compte gratuit Laurent) stocké dans le secret GitHub
# MOBILITYDATA_REFRESH_TOKEN, jamais dans le dépôt — voir .github/workflows/build-regional-gtfs.yml.
# 25/12/2026 : l'horaire suisse change chaque année à la mi-décembre et le miroir publie CHAQUE année sous un
# NOUVEL identifiant. mdb-2898 (année 2026) s'est arrêté au 17/12 ; l'année 2027 (13/12/2026 – 11/12/2027)
# est mdb-3619 (mobilitydatabase.org/feeds/gtfs/mdb-3619). À renouveler en décembre 2027 : un test le rappelle.
MOBILITYDATA_FEED_ID = 'mdb-3619'  # "Switzerland Aggregate 2027" (SKI+) — timetable-2027-gtfs2020
MOBILITYDATA_FEED_VALIDE_JUSQU_AU = '2027-12-11'
def mobilitydata_swiss_gtfs_url():
    """Dernier horaire officiel suisse (agrégat national), via le miroir MobilityData plutôt que le
    portail suisse direct (bloqué pour tout client automatisé, cf. commentaire ci-dessus)."""
    refresh_token = os.environ.get('MOBILITYDATA_REFRESH_TOKEN')
    if not refresh_token:
        raise SystemExit('MOBILITYDATA_REFRESH_TOKEN manquant (secret GitHub non configuré ou absent en local)')
    token_req = urllib.request.Request('https://api.mobilitydatabase.org/v1/tokens',
        data=json.dumps({'refresh_token': refresh_token}).encode('utf-8'),
        headers={**UA, 'Content-Type': 'application/json', 'Accept': 'application/json'})
    with urllib.request.urlopen(token_req, timeout=60) as r:
        access_token = json.load(r).get('access_token')
    if not access_token:
        raise SystemExit('MobilityData : jeton de rafraîchissement refusé (access_token absent de la réponse)')
    datasets_req = urllib.request.Request(
        'https://api.mobilitydatabase.org/v1/gtfs_feeds/%s/datasets' % MOBILITYDATA_FEED_ID,
        headers={**UA, 'Accept': 'application/json', 'Authorization': 'Bearer ' + access_token})
    with urllib.request.urlopen(datasets_req, timeout=90) as r:
        datasets = json.load(r)
    # L'API renvoie l'historique du plus récent au plus ancien ; on garde le premier avec une URL hébergée.
    datasets = datasets if isinstance(datasets, list) else datasets.get('datasets', [])
    # 24/12/2026 (Laurent : TPG renvoie « agence trouvée mais aucune course » depuis plusieurs jours malgré
    # un rafraîchissement quotidien réussi) : la même archive hébergée (mdb-2898-202612110202.zip, calendrier
    # expiré au 17/12) revient identique run après run. Impossible de savoir d'ici, sans deviner, si c'est
    # l'API MobilityData elle-même qui n'a pas republié de version plus récente de ce flux depuis le 11/12,
    # ou si l'hypothèse « premier élément = le plus récent » est fausse et masque une entrée plus fraîche
    # plus loin dans la liste. On journalise les champs bruts (quels qu'ils soient : pas de nom de champ
    # deviné) de chaque entrée pour trancher au prochain run planifié, sans rien changer à la sélection
    # tant que l'hypothèse n'est pas vérifiée sur une vraie réponse de l'API.
    print('[diagnostic] MobilityData %s : %d jeu(x) de données reçu(s)' % (MOBILITYDATA_FEED_ID, len(datasets)), file=sys.stderr)
    for i, d in enumerate(datasets[:5]):
        print('[diagnostic]   #%d : %s' % (i, json.dumps(d, ensure_ascii=False, default=str)), file=sys.stderr)
    hosted = next((d.get('hosted_url') for d in datasets if d.get('hosted_url')), None)
    if not hosted:
        raise SystemExit('MobilityData : aucune archive hébergée trouvée pour ' + MOBILITYDATA_FEED_ID)
    return hosted
# Réseaux extraits de l'agrégat : motifs sur agency_name / agency_id (normalisés sans accents, minuscules).
EXTRACT = [
    {'id': 'jybus-rumilly', 'network': "J'y bus Rumilly", 'pattern': r"j.?y ?bus|rumilly", 'bounds': [45.80, 5.85, 45.93, 6.05]},
    # 28/12/2026 (Laurent : « mets les horaires de 2026 avec une mention ») : la TAM est lue sur son flux propre
    # (année entière) ; tant que l'année suivante n'est pas publiée, les horaires de l'année écoulée sont
    # reconduits et chaque course porte « (horaires AAAA) ». La publication officielle les remplace d'elle-même.
    {'id': 'tam-amberieu', 'network': 'TAM Ambérieu-en-Bugey', 'pattern': r"\btam\b|amberieu", 'bounds': [45.90, 5.28, 46.02, 5.45],
     'source_url': 'https://api.oura3.cityway.fr/dataflow/offre-tc/download?provider=TAM&dataFormat=GTFS&dataProfil=OPENDATA',
     'reconduire': 90},
    {'id': 'cars-region-isere', 'network': 'Cars Région Isère', 'pattern': r"cars? region.*isere|\bisere\b", 'bounds': [44.69, 4.74, 45.89, 6.36]},
    # 18/11/2026 : Haute-Savoie (Cluses, Taninges, Morzine, Samoëns : lignes Y92/Y93/Y94 à la demande, Y51…), emprise resserrée pour rester sous MAX_OUT.
    {'id': 'cars-region-haute-savoie', 'network': 'Cars Région Haute-Savoie', 'pattern': r"cars? region.*haute.?savoie", 'bounds': [45.90, 6.30, 46.30, 6.85]},
    {'id': 'cars-region-ain', 'network': 'Cars Région Ain', 'pattern': r"cars? region.*\bain\b", 'bounds': [45.75, 4.75, 46.5, 6.15]},
    {'id': 'cars-region-savoie', 'network': 'Cars Région Savoie', 'pattern': r"^(?!.*haute).*(cars? region.*savoie|\bsavoie\b)", 'bounds': [45.05, 5.62, 45.80, 7.19]},
    # 15/11/2026 : tous les autres réseaux de l'agrégat régional Oùra (emprises relevées sur les flux officiels).
    {'id': 'rubis-bourg', 'network': 'Rubis Bourg-en-Bresse', 'pattern': '\\brubis\\b', 'bounds': [46.15, 5.05, 46.52, 5.41]},
    {'id': 'evad-evian', 'network': "ÉVA'D Évian", 'pattern': '\\bevian\\b', 'bounds': [46.24, 6.45, 46.42, 6.86]},
    {'id': 'chamonix-bus', 'network': 'Chamonix Bus', 'pattern': '\\bchamonix\\b', 'bounds': [45.87, 6.74, 46.06, 6.96]},
    {'id': 'proximiti-bonneville', 'network': 'Proxim iTi Bonneville – La Roche', 'pattern': 'proxim ?iti', 'bounds': [45.90, 6.17, 46.23, 6.53], 'source_url': 'https://api.oura3.cityway.fr/dataflow/offre-tc/download?provider=BONNEVILLE&dataFormat=GTFS&dataProfil=OPENDATA'},
    {'id': 'mobivals-valserhone', 'network': "Mobi'Vals Valserhône", 'pattern': "mobi'?vals", 'bounds': [46.08, 5.76, 46.16, 5.87]},
    {'id': 'tra-albertville', 'network': 'TRA Mobilité Albertville', 'pattern': '\\balbertville\\b', 'bounds': [45.55, 6.22, 45.77, 6.59], 'source_url': 'https://api.oura3.cityway.fr/dataflow/offre-tc/download?provider=ARLYSERE&dataFormat=GTFS&dataProfil=OPENDATA', 'reconduire': 90},
    {'id': 'duobus-oyonnax', 'network': 'Duobus Oyonnax', 'pattern': '\\boyonnax\\b', 'bounds': [46.19, 5.59, 46.34, 5.7]},
    {'id': 'ruban-bourgoin', 'network': 'Ruban Bourgoin-Jallieu', 'pattern': '\\bbourgoin', 'bounds': [45.48, 5.08, 45.71, 5.4]},
    {'id': 'lva-vienne', 'network': "L'va Vienne", 'pattern': '^vienne\\b', 'bounds': [45.39, 4.59, 45.69, 5.49]},
    {'id': 'colibri-miribel', 'network': 'Colibri Miribel', 'pattern': '\\bcolibri\\b', 'bounds': [45.8, 4.89, 45.85, 5.04]},
    {'id': 'tico-montluel', 'network': 'TICO Montluel', 'pattern': '\\bmontluel\\b', 'bounds': [45.81, 5.03, 45.88, 5.15]},
    {'id': 'saonibus-trevoux', 'network': 'Saônibus Trévoux', 'pattern': '\\bsaonibus\\b', 'bounds': [45.86, 4.7, 45.97, 4.85]},
    {'id': 'cars-region-express', 'network': 'Cars Région Express', 'pattern': 'cars region express', 'bounds': [44.35, 2.8, 46.78, 6.15]},
    {'id': 'cars-region-loire', 'network': 'Cars Région Loire', 'pattern': 'cars region loire', 'bounds': [45.23, 3.68, 46.22, 4.88]},
    {'id': 'cars-region-drome', 'network': 'Cars Région Drôme', 'pattern': 'cars region drome', 'bounds': [44.04, 4.63, 45.38, 6.1]},
    {'id': 'cars-region-ardeche', 'network': 'Cars Région Ardèche', 'pattern': 'cars region ardeche', 'bounds': [44.25, 3.85, 45.4, 4.95]},
    {'id': 'cars-region-allier', 'network': 'Cars Région Allier', 'pattern': 'cars region allier', 'bounds': [46.02, 2.18, 46.85, 4.07]},
    {'id': 'cars-region-cantal', 'network': 'Cars Région Cantal', 'pattern': 'cars region cantal', 'bounds': [44.67, 2.18, 45.79, 3.32]},
    {'id': 'cars-region-haute-loire', 'network': 'Cars Région Haute-Loire', 'pattern': 'cars region haute-loire', 'bounds': [44.71, 3.23, 45.56, 4.41]},
    {'id': 'coqueligo-annonay', 'network': 'CoqueliGO Annonay', 'pattern': '\\bannonay\\b', 'bounds': [45.21, 4.62, 45.29, 4.72], 'source_url': 'https://api.oura3.cityway.fr/dataflow/offre-tc/download?provider=ANNONAY&dataFormat=GTFS&dataProfil=OPENDATA', 'reconduire': 90, 'semaine_type': '20261207'},
    {'id': 'toutenbus-aubenas', 'network': "Tout'enbus Aubenas", 'pattern': '\\baubenas\\b', 'bounds': [44.54, 4.3, 44.69, 4.47]},
    {'id': 'transcab-aurillac', 'network': "Trans'Cab Aurillac", 'pattern': '\\baurillac\\b', 'bounds': [44.8, 2.22, 45.09, 2.68]},
    {'id': 'montelibus-montelimar', 'network': 'Montélibus Montélimar', 'pattern': '\\bmontelimar\\b', 'bounds': [44.44, 4.69, 44.73, 5.02]},
    {'id': 'maelis-montlucon', 'network': 'Maelis Montluçon', 'pattern': '\\bmontlucon\\b', 'bounds': [46.15, 2.49, 46.42, 2.74], 'source_url': 'https://api.oura3.cityway.fr/dataflow/offre-tc/download?provider=MONTLUCON&dataFormat=GTFS&dataProfil=OPENDATA', 'reconduire': 90, 'semaine_type': '20261207'},
    {'id': 'aleo-moulins', 'network': 'Aléo Moulins', 'pattern': '\\bmoulins\\b', 'bounds': [46.49, 3.27, 46.65, 3.46]},
    {'id': 'tcap-privas', 'network': "T'CAP Privas", 'pattern': '\\bprivas\\b', 'bounds': [44.68, 4.52, 44.84, 4.82]},
    {'id': 'velay-le-puy', 'network': 'Mobilité en Velay (Le Puy)', 'pattern': 'puy-en-velay', 'bounds': [44.97, 3.83, 45.09, 4.01]},
    {'id': 'rlv-riom', 'network': 'RLV Mobilités Riom', 'pattern': '\\briom\\b', 'bounds': [45.83, 3.02, 45.98, 3.24]},
    {'id': 'star-roanne', 'network': 'Star Roanne', 'pattern': '\\broanne\\b', 'bounds': [45.96, 3.78, 46.22, 4.26]},
    {'id': 'smtut-thiers', 'network': 'SMTUT Thiers', 'pattern': '\\bthiers\\b', 'bounds': [45.69, 3.36, 46.03, 3.74], 'source_url': 'https://api.oura3.cityway.fr/dataflow/offre-tc/download?provider=THIERS&dataFormat=GTFS&dataProfil=OPENDATA'},
    {'id': 'mobivie-vichy', 'network': 'MobiVie Vichy', 'pattern': '\\bvichy\\b', 'bounds': [46.06, 3.37, 46.17, 3.49]},
    {'id': 'le37-roussillon', 'network': 'Le 37 Péage-de-Roussillon', 'pattern': 'peage-de-roussillon', 'bounds': [45.3, 4.75, 45.47, 5.07], 'source_url': 'https://transport.data.gouv.fr/resources/83725/download'},
    # 28/11/2026 : présente dans l'agrégat (oura-agencies.json) mais jamais extraite.
    {'id': 'navette-panoramique-domes', 'network': 'Navette Panoramique des Dômes', 'pattern': 'panoramique des domes', 'bounds': [45.72, 2.90, 45.83, 3.15]},
]
# Flux propres recopiés tels quels (après validation).
# Flux trop lourds pour être recopiés tels quels : réduits à une zone géographique (bbox sur stops.txt)
# avant d'être servis. Contrairement à EXTRACT, le filtre porte ici sur les coordonnées des arrêts, pas
# sur le nom de l'agence (utile pour un flux mono-opérateur déjà trop volumineux en lui-même).
# TCL : conserver Lyon centre et le corridor sud jusqu’à Vénissieux.
# L’horizon est ajusté pour rester dans les limites du chargeur mobile.
# Citéa (Valence Romans Mobilités) : bbox testée réellement contre l'archive officielle le 15/11/2026
# (brut 12,2 Mo, hors MAX_OUT) — [44.85,4.80,45.10,5.15] couvre Valence/Romans-sur-Isère/Bourg-lès-Valence
# et produit 4,56 Mo (286 lignes, 17 672 courses, validé localement avant publication).
# STAS (Saint-Étienne Métropole) et T2C (Clermont Auvergne Métropole, SMTC) : URL officielles trouvées via
# le sondage PAN du 15/11/2026 (docs/sources-tarifs/pan-aura-jeux.txt), mais ces deux domaines ne sont pas
# joignables depuis ce poste de développement (bloqués par le bac à sable) — bbox ci-dessous sont des
# estimations géographiques du cœur urbain (ville + communes limitrophes immédiates), PAS mesurées sur le
# flux réel. Si le premier passage CI réel échoue (« aucun arrêt dans la zone ») ou produit un flux
# anormalement petit/gros, élargir ou resserrer avant de considérer le réseau comme fiable.
FILTERED_MIRROR = [
    {'id': 'zou-proximite-sophia', 'network': 'ZOU ! Proximité (Nice, Sophia Antipolis, Grasse, Cannes)',
     'url': 'https://www.datasud.fr/fr/dataset/datasets/3745/resource/5016/download/',
     'pattern': r'^zop:2$', 'route_ids': {'ZOP:620', 'ZOP:622', 'ZOP:629', 'ZOP:630', 'ZOP:631', 'ZOP:632', 'ZOP:636', 'ZOP:637', 'ZOP:650', 'ZOP:651', 'ZOP:653', 'ZOP:655', 'ZOP:660', 'ZOP:662', 'ZOP:663', 'ZOP:664'},
     'bounds': [43.53,6.90,43.76,7.31], 'keep_transfers': True, 'download_limit': 120 * 1024 * 1024},
    {'id': 'zou-proximite-nice-menton', 'network': 'ZOU ! Proximité (Nice, Monaco, Menton)',
     'url': 'https://www.datasud.fr/fr/dataset/datasets/3745/resource/5016/download/',
     'pattern': r'^zop:2$', 'route_ids': {'ZOP:600', 'ZOP:601', 'ZOP:602', 'ZOP:603', 'ZOP:604', 'ZOP:605'},
     'bounds': [43.66,7.25,43.83,7.52], 'keep_transfers': True, 'download_limit': 120 * 1024 * 1024},
    {'id': 'zou-proximite-paillon', 'network': 'ZOU ! Proximité (Nice, Contes, L’Escarène, Lucéram et Peille)',
     'url': 'https://www.datasud.fr/fr/dataset/datasets/3745/resource/5016/download/',
     'pattern': r'^zop:2$', 'route_ids': {'ZOP:610', 'ZOP:611', 'ZOP:612', 'ZOP:613', 'ZOP:614', 'ZOP:615', 'ZOP:616', 'ZOP:617'},
     'bounds': [43.67,7.25,43.96,7.41], 'keep_transfers': True, 'download_limit': 120 * 1024 * 1024},
    {'id': 'zou-proximite-nice-vallees', 'network': 'ZOU ! Proximité (Nice, Valberg, Guillaumes, Entraunes)',
     'url': 'https://www.datasud.fr/fr/dataset/datasets/3745/resource/5016/download/',
     'pattern': r'^zop:2$', 'route_ids': {'ZOP:670', 'ZOP:671', 'ZOP:672', 'ZOP:675'},
     'bounds': [43.64,6.72,44.21,7.24], 'keep_transfers': True, 'download_limit': 120 * 1024 * 1024},
    {'id': 'zou-proximite-forcalquier', 'network': 'ZOU ! Proximité (Avignon, Apt, Forcalquier, Manosque, Digne)',
     'url': 'https://www.datasud.fr/fr/dataset/datasets/3745/resource/5016/download/',
     'pattern': r'^zop:2$', 'route_ids': {'ZOP:400', 'ZOP:430', 'ZOP:480', 'ZOP:481', 'ZOP:482', 'ZOP:483', 'ZOP:904', 'ZOP:905', 'ZOP:910', 'ZOP:913', 'ZOP:915', 'ZOP:920', 'ZOP:916', 'ZOP:924', 'ZOP:926'},
     'bounds': [43.80, 4.76, 44.56, 6.67], 'keep_transfers': True, 'download_limit': 120 * 1024 * 1024},
    {'id': 'vai-embrun', 'network': 'Vaï Embrun', 'dataset': 'reseau-vai-embrun', 'url': 'https://transport.data.gouv.fr/resources/84175/download', 'bounds': [44.49,6.42,44.61,6.57]},
    # CVL Mobilité : ligne régulière A uniquement ; emprise provisoire à contrôler sur stops.txt.
    {'id': 'cvl-chinon-ligne-a', 'network': 'CVL Mobilité Chinon – ligne A', 'dataset': 'reseau-cvlmobilite-plan-de-transport-theorique-ligne-a-format-gtfs', 'url': 'https://transport.data.gouv.fr/resources/82150/download', 'bounds': [47.05, 0.05, 47.40, 0.40]},
    {'id': 'tig-issoudun', 'network': 'TIG+R Issoudun', 'dataset': 'issoudun-offre-theorique-mobilite-reseau-urbain', 'url': 'https://transport.data.gouv.fr/resources/83531/download', 'bounds': [46.70,1.75,47.15,2.25]},
    {'id': 'u-vagabondu', 'network': 'U Vagabondu', 'dataset': 'u-vagabondu', 'url': 'https://transport.data.gouv.fr/resources/84068/download', 'bounds': [41.95,8.48,42.45,9.12]},
    {'id': 'a-citadina', 'network': 'A Citadina Porto-Vecchio', 'url': 'https://transport.data.gouv.fr/resources/81252/download', 'bounds': [41.45,9.12,41.72,9.42]},
    {'id': 'a-berlina', 'network': 'A Berlina', 'url': 'https://transport.data.gouv.fr/resources/82995/download', 'bounds': [41.30,8.85,41.85,9.45]},
    {'id': 'a-balanina', 'network': 'A Balanina', 'url': 'https://transport.data.gouv.fr/resources/84323/download', 'bounds': [42.40,8.75,42.70,9.20]},
    # PAN: sauvegarde officielle du 07/07/2026, source producteur indisponible au 03/12/2026.
    {'id': 'via-strada-corse', 'network': 'Via Strada Corse', 'url': 'https://transport-data-gouv-fr-resource-history-prod.cellar-c2.services.clever-cloud.com/83200/83200.20260707.131624.006772.zip', 'bounds': [41.30,8.48,43.04,9.60]},
    {'id': 'via-bastia', 'network': 'Via Bastia', 'url': 'https://transport.data.gouv.fr/resources/83962/download', 'bounds': [42.55,9.30,42.85,9.50]},
    {'id': 'muvistrada-ajaccio', 'network': 'Muvistrada Ajaccio', 'url': 'https://transport.data.gouv.fr/resources/83836/download', 'bounds': [41.85,8.58,42.05,8.95]},
    # Source départementale officielle : réduction côté serveur, sans couper les courses.
    {'id': 'cars-region-puy-de-dome', 'network': 'Cars Région Puy-de-Dôme',
     'url': 'https://api.oura3.cityway.fr/dataflow/offre-tc/download?provider=PUY_DE_DOME&dataFormat=GTFS&dataProfil=OPENDATA',
     'bounds': [45.15,2.38,46.32,4.12], 'keep_complete_trips': True,
     'horizon_steps': [60,45,30,21,14], 'slim': True, 'download_limit': 120 * 1024 * 1024},
    # Lignes périurbaines ouvertes à tous selon le règlement de la SEMTM.
    {'id': 'tm-montauban-periurbain', 'network': 'TGM Montauban périurbain',
     'url': 'https://transport.data.gouv.fr/resources/84120/download', 'bounds': [43.85,1.15,44.2,1.6],
     'pattern': r'^semtm$', 'route_ids': {line + '-31' for line in (
         '21', '22', '23', '24', '25', '26', '27', '31', '32', '33', '34', '42', '43', '44', '45', '46',
         'N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N10', 'N11', 'N12', 'N13', 'P1', 'P2')},
     # Calendrier scolaire TGM 2026–2027 publié avec la fiche P1/P2.
     'excluded_service_periods': (
         ('20261017', '20261101'), ('20261219', '20270103'), ('20270206', '20270221'),
         ('20270403', '20270418'), ('20270506', '20270509'), ('20270703', '20270829'))},
    # 30/11/2026 : réservation obligatoire (au plus tard 2 h avant, fiches SNCF Gares & Connexions et office de
    # tourisme) alors que le flux indique des montées libres : chaque passage est marqué « à réserver ».
    {'id': 'totoom-occitanie', 'network': 'TOTOOM (Occitanie)', 'dataset': 'lignes-totoom-1', 'url': 'https://transport.data.gouv.fr/resources/84275/download', 'bounds': [43.3, 3.6, 43.95, 4.4],
     'pattern': r'totoom', 'booking_required': True},
    {'id': 'transpor-pays-or', 'network': 'TranspOr (Pays de l Or)', 'dataset': 'offre-transport-en-commun-du-reseau-transpor-gtfs', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/84a0902b-ed56-4a09-8eb7-bb58601ba084', 'bounds': [43.45, 3.8, 43.8, 4.2],
     # 30/11/2026 : la route « TAD » du flux n'a pas de vrais horaires (tous les arrêts par ordre alphabétique,
     # à une minute d'écart) : seules les lignes régulières 1 à 5 sont gardées.
     'pattern': r'transp.?or', 'route_ids': {'7', 'L1', 'L2', 'L5', 'LIGNE_4'}},
    {'id': 'capbus-agde', 'network': 'CapBus (Hérault Méditerranée)', 'dataset': 'gtfs-capbus', 'url': 'https://transport.data.gouv.fr/resources/64163/download', 'bounds': [43.2, 3.2, 43.7, 3.8]},
    {'id': 'ole-lunel', 'network': 'Olé (Lunel Agglo)', 'dataset': 'offre-de-transport-du-reseau-ole-lunel-agglo-gtfs-gtfs-rt-netex', 'url': 'https://transport.data.gouv.fr/resources/83852/download', 'bounds': [43.4, 3.8, 44.0, 4.4]},
    {'id': 'passe-pont-rabastens', 'network': 'Le Passe Pont Rabastens Couffouleux', 'url': 'https://transport.data.gouv.fr/resources/82196/download', 'bounds': [43.75,1.65,43.9,1.85]},
    {'id': 'libea-albi-periurbain', 'network': 'LibéA Albi périurbain', 'url': 'https://transport.data.gouv.fr/resources/81522/download', 'bounds': [43.65,1.75,44.2,2.5]},
    {'id': 'libea-albi-navettes', 'network': 'LibéA Albi navettes', 'url': 'https://transport.data.gouv.fr/resources/79728/download', 'bounds': [43.65,1.75,44.2,2.5]},
    {'id': 'libea-albi-urbain', 'network': 'LibéA Albi urbain', 'url': 'https://transport.data.gouv.fr/resources/79687/download', 'bounds': [43.8,1.95,44.05,2.3]},
    {'id': 'bastibus-villefranche', 'network': 'Bastibus Villefranche-de-Rouergue', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/11c69ecf-c9c0-4f90-a163-10510b7558ef', 'bounds': [44.28,1.96,44.42,2.12]},
    {'id': 'tub-decazeville', 'network': 'TUB Decazeville', 'url': 'https://transport.data.gouv.fr/resources/11492/download', 'bounds': [44.45,2.15,44.65,2.4]},
    {'id': 'agglobus-rodez', 'network': 'Agglobus Rodez', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/f17028a4-61ff-4b84-8856-f7c8937a2c28', 'bounds': [44.25,2.45,44.45,2.75]},
    {'id': 'mio-millau', 'network': 'Mio Millau', 'url': 'https://transport.data.gouv.fr/resources/83978/download', 'bounds': [44.04,2.99,44.15,3.15]},
    # Les services scolaires, PMR et sur réservation sont distincts des lignes urbaines.
    {'id': 'tm-montauban-urbain', 'network': 'Transports Montalbanais', 'url': 'https://transport.data.gouv.fr/resources/84120/download', 'bounds': [43.85,1.15,44.2,1.6],
     'pattern': r'^semtm$',
     'route_ids': {line + '-31' for line in ('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'M', 'UNIV')}},
    {'id': 'navette-oloron', 'network': 'La Navette Oloron', 'url': 'https://zenbus.net/gtfs/static/download.zip?dataset=oloron', 'bounds': [43.14,-0.67,43.23,-0.55]},
    {'id': 'cars-region-pyrenees-atlantiques', 'network': 'Cars Régionaux 64', 'url': 'https://transport.data.gouv.fr/resources/82346/download', 'bounds': [42.75,-1.85,43.65,0.15]},
    {'id': 'cars-region-landes', 'network': 'Cars Régionaux 40', 'url': 'https://transport.data.gouv.fr/resources/82342/download', 'bounds': [43.45,-1.6,44.65,0.2]},
    {'id': 'yego-macs', 'network': 'Yego MACS', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/c5c0943e-0830-46ac-ba18-0d95a7227a4a', 'bounds': [43.45,-1.55,43.95,-1.05]},
    {'id': 'cars-region-lot-et-garonne', 'network': 'Cars Régionaux 47', 'url': 'https://transport.data.gouv.fr/resources/82344/download', 'bounds': [43.9,-0.1,45.0,1.15]},
    {'id': 'elios-villeneuvois', 'network': 'Elios Grand Villeneuvois', 'url': 'https://transport.data.gouv.fr/resources/82189/download', 'bounds': [44.25,0.4,44.6,0.95]},
    {'id': 'mbus-montesquieu', 'network': "M'Bus Montesquieu", 'url': 'https://transport.data.gouv.fr/resources/81555/download', 'bounds': [44.50,-0.75,44.85,-0.35]},
    {'id': 'proxbus-jalle', 'network': 'Proxbus Jalle Eau Bourde', 'url': 'https://transport.data.gouv.fr/resources/81557/download', 'bounds': [44.60,-0.95,44.90,-0.50]},
    {'id': 'alego-coban', 'network': 'Alégo Bassin Nord', 'url': 'https://transport.data.gouv.fr/resources/82155/download', 'bounds': [44.55,-1.3,44.9,-0.7]},
    {'id': 'baia-cobas', 'network': 'Baïa Bassin Sud', 'url': 'https://transport.data.gouv.fr/resources/82319/download', 'bounds': [44.45,-1.35,44.75,-0.85]},
    {'id': 'cars-region-gironde', 'network': 'Cars Régionaux 33 - Gironde', 'url': 'https://transport.data.gouv.fr/resources/82338/download', 'bounds': [44.1,-1.4,45.7,0.4]},
    {'id': 'respire-ile-de-re', 'network': 'RespiRé', 'url': 'https://transport.data.gouv.fr/resources/8597/download', 'bounds': [46.10,-1.57,46.28,-1.12]},
    {'id': 'ariane-aunis', 'network': 'Navette Ariane Aunis Atlantique', 'dataset': 'offre-de-transport-cc-aunis-atlantique', 'url': 'https://transport.data.gouv.fr/resources/83982/download', 'bounds': [46.15,-1.2,46.4,-0.6]},
    {'id': 'cars-region-charente-maritime', 'network': 'Cars Régionaux 17 - Charente Maritime', 'url': 'https://transport.data.gouv.fr/resources/82326/download', 'bounds': [45.0,-1.65,46.4,0.1]},
    {'id': 'trema-bressuire', 'network': 'Tréma Bocage Bressuirais', 'dataset': 'offre-de-transport-ca-du-bocage-bressuirais-1', 'url': 'https://transport.data.gouv.fr/resources/82363/download', 'bounds': [46.65,-0.85,47.15,-0.15]},
    {'id': 'tbus-thouars', 'network': "T'Bus Thouars", 'dataset': 'offre-de-transport-cc-du-thouarsais', 'url': 'https://transport.data.gouv.fr/resources/83533/download', 'bounds': [46.9,-0.4,47.1,-0.05]},
    {'id': 'filbus-saint-maixent', 'network': 'Fil Bus Saint-Maixentais', 'dataset': 'fil-bus-saint-maixentais', 'url': 'https://transport.data.gouv.fr/resources/84279/download', 'bounds': [46.36,-0.30,46.46,-0.14]},
    {'id': 'pybus-parthenay', 'network': 'Pybus Parthenay', 'url': 'https://transport.data.gouv.fr/resources/82619/download', 'bounds': [46.60,-0.32,46.70,-0.18]},
    {'id': 'cars-region-deux-sevres', 'network': 'Cars Régionaux 79 - Deux Sèvres', 'url': 'https://transport.data.gouv.fr/resources/82334/download', 'bounds': [45.75,-1.1,47.3,0.8]},
    {'id': 'cars-region-vienne', 'network': 'Cars Régionaux 86 - Vienne', 'url': 'https://transport.data.gouv.fr/resources/82332/download', 'bounds': [45.8,-0.4,47.3,1.6]},
    {'id': 'cars-region-charente', 'network': 'Cars Régionaux 16 - Charente', 'url': 'https://transport.data.gouv.fr/resources/82324/download', 'bounds': [44.9,-0.6,46.4,1.2]},
    {'id': 'cars-region-dordogne', 'network': 'Cars Régionaux 24 - Dordogne', 'url': 'https://transport.data.gouv.fr/resources/82336/download', 'bounds': [44.3,-0.1,45.9,2.0]},
    {'id': 'cars-region-haute-vienne', 'network': 'Cars Régionaux 87 - Haute Vienne', 'url': 'https://transport.data.gouv.fr/resources/82340/download', 'bounds': [45.3,0.5,46.5,2.3]},
    {'id': 'cars-region-creuse', 'network': 'Cars Régionaux 23 - Creuse', 'url': 'https://transport.data.gouv.fr/resources/82330/download', 'bounds': [45.5,1.1,46.6,2.8]},
    {'id': 'cars-region-correze', 'network': 'Cars Régionaux 19 - Corrèze',
     'url': 'https://transport.data.gouv.fr/resources/82328/download', 'bounds': [44.85, 1.15, 45.85, 2.65]},
    {'id': 'agglobus-gueret', 'network': 'Agglo Bus Grand Guéret', 'dataset': 'agglobus',
     'url': 'https://transport.data.gouv.fr/resources/79483/download', 'bounds': [45.95, 1.75, 46.30, 2.10]},
    {'id': 'max-mende', 'network': 'Max Mende Mobilités (bus urbains de Mende)',
     'url': 'https://transport.data.gouv.fr/resources/8487/download', 'bounds': [44.46,3.43,44.58,3.58]},
    {'id': 'transaltitude-isere', 'network': 'Transaltitude Isère',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/932fb155-53d5-4717-87e0-b42fe3aa538b', 'bounds': [44.89,4.97,45.24,6.14],
     'keep_complete_trips': True, 'keep_transfers': True},
    {'id': 'remi36-433', 'network': 'Rémi 36 · 433 Poitiers – Le Blanc – Châteauroux',
     'url': 'https://fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip',
     'pattern': r'remi\s*36', 'route_ids': {'REMI36:Line:433'},
     # Desserte locale Saint-Maur/Châteauroux : conserver la restriction de la fiche Rémi.
     'stop_access': {
         '0': {'no_pickup': ('CHATEno', 'CHATEbo', 'CHATEba', 'CHATmed', 'CHATgr')},
         '1': {'no_drop_off': ('CHATEno', 'CHATEbo', 'CHATEba', 'CHATmed', 'CHATgr')},
     },
     'bounds': [46.52, 0.28, 46.86, 1.75], 'download_limit': 30_000_000},
    # Rémi, grilles commerciales du 10/11/2026. Les courses scolaires partagent le même route_id.
    {'id': 'remi36-800-trousseau', 'network': 'Rémi 36 · 800 Tours – Loches – Châteauroux',
     'url': 'https://fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip',
     'pattern': r'remi\s*36', 'route_ids': {'REMI36:Line:800'},
     'trip_short_names': set("""
         52800 52803 52804 52804L 52807B 52807L 52808 52809 52811 52812 52813 52813D
         52814 52814D 52815 52815D 52816 52818 52818D 52820 52820D 52821 52821D 52824
         52825 52825D 52826 52826D 52827 52828 52830 52830B 52831 52834 52836 52836D
         52837 52837S 52840 52842 52843 52843D 52844 52845 52846 52846D 52847 52850
         52851 52853 52857 52859 52871 52873
     """.split()),
     # Préfixes des quais GTFS. Sens 1 : Châteauroux vers Tours, sens 0 : Tours vers Châteauroux.
     'stop_access': {
         '0': {'no_pickup': ('CHATgr', 'CHATEcp', 'CHATEpr', 'CHAMBr1'), 'no_drop_off': ('TOURSgr', 'CHAMBchr')},
         '1': {'no_pickup': ('TOURSgr', 'CHAMBr1'), 'no_drop_off': ('CHATgr', 'CHATEcp', 'CHATEpr', 'CHAMBchr')},
     },
     # Le plan Rémi du 10/11 place CHAMBr1 vers Tours et CHAMBchr vers Loches.
     # Le GTFS courant concorde avec les positions des deux quais déplacés.
     'excluded_stops': ('CHAMBla',),
     'bounds': [46.75, 0.64, 47.44, 1.76], 'download_limit': 30_000_000},
    {'id': 'remi36-abfiq', 'network': 'Rémi 36 · lignes A, B, F, I et Q',
     'url': 'https://fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip',
     'pattern': r'remi\s*36',
     'route_ids': {'REMI36:Line:' + line for line in ('A', 'B', 'F', 'I', 'Q')},
     'bounds': [46.39, 0.90, 47.30, 2.38], 'download_limit': 30_000_000},
    {'id': 'remi18-regular', 'network': 'Rémi 18 · lignes 100, 105, 110, 120, 145, 160, 190 et 235',
     'url': 'https://fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip',
     'pattern': r'remi\s*18',
     'route_ids': {'REMI_18:Line:' + line for line in ('100', '105', '110', '120', '145', '160', '190', '235')},
     'bounds': [46.50, 1.76, 47.61, 3.07], 'download_limit': 30_000_000},
    {'id': 'remi18-150-185', 'network': 'Rémi 18 · lignes 150 et 185',
     'url': 'https://fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip',
     'pattern': r'remi\s*18', 'route_ids': {'REMI_18:Line:150', 'REMI_18:Line:185'},
     'bounds': [46.52, 2.01, 47.27, 2.56], 'download_limit': 30_000_000},
    {'id': 'remi36-v-s', 'network': 'Rémi 36 · lignes V et S',
     'url': 'https://fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip',
     'pattern': r'remi\s*36', 'route_ids': {'REMI36:Line:V', 'REMI36:Line:S'},
     'bounds': [46.76, 1.30, 47.16, 2.44], 'download_limit': 30_000_000},
    {'id': 'remi36-u', 'network': 'Rémi 36 · U Vierzon – Issoudun',
     'url': 'https://fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip',
     'pattern': r'remi\s*36', 'route_ids': {'REMI36:Line:U'},
     'bounds': [46.90, 1.95, 47.26, 2.15], 'download_limit': 30_000_000},
    # Nice : le zip d'origine est en ZIP64 (illisible sur le téléphone) → recompressé via le filtre d'emprise.
    # 28/11/2026 : la nouvelle publication pesait 93 Mo décompressés (stop_times.txt), refusés par le chargeur
    # (64 Mo) -> identifiants de courses courts et colonnes inutiles retirées (mêmes courses, mêmes horaires, ~34 Mo).
    {'id': 'lignes-azur-nice', 'network': "Lignes d'Azur (Nice)", 'url': 'https://transport.data.gouv.fr/resources/83178/download',
     'bounds': [43.55, 7.0, 43.9, 7.5], 'slim': True, 'compact_ids': 'laz', 'download_limit': 60 * 1024 * 1024},
    # RTM Marseille : 69 Mo décompressés (51 000 courses) → centre-ville + courses des 45 prochains jours seulement.
    {'id': 'rtm-marseille', 'network': 'RTM (Marseille)', 'url': 'https://transport.data.gouv.fr/resources/39589/download',
     'bounds': [43.25, 5.33, 43.34, 5.46], 'horizon_days': 45, 'slim': True, 'download_limit': 60 * 1024 * 1024},
    {'id': 'tcl-lyon', 'network': 'TCL', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/abebedc6-28cf-4e2e-9c64-db57a40156f8',
     'bounds': [45.68, 4.81, 45.81, 5.09], 'horizon_steps': [35, 28, 21, 14, 10],
     'slim': True, 'download_limit': 60 * 1024 * 1024},
    {'id': 'citea-valence', 'network': 'Citéa (Valence Romans Mobilités)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/46bf6b5c-68c1-4198-a982-caeee88540a3',
     'bounds': [44.85, 4.80, 45.10, 5.15], 'download_limit': 60 * 1024 * 1024},
    {'id': 'stas-saint-etienne', 'network': 'STAS (Saint-Étienne Métropole)',
     'url': 'https://transport.data.gouv.fr/resources/81023/download',
     # Copie de validation PAN du 02/12/2026, valable jusqu'au 28/02/2027.
     'archive_url': 'https://transport-data-gouv-fr-resource-history-prod.cellar-c2.services.clever-cloud.com/81023/81023.20261202.121437.225808.zip',
     'archive_until': '20270228',
     'bounds': [45.38, 4.32, 45.50, 4.45], 'download_limit': 60 * 1024 * 1024},
    {'id': 't2c-clermont', 'network': 'T2C (Clermont Auvergne Métropole, SMTC)',
     'url': 'https://opendata.clermontmetropole.eu/api/v2/catalog/datasets/gtfs-smtc/alternative_exports/gtfs',
     'bounds': [45.72, 3.00, 45.85, 3.20], 'download_limit': 60 * 1024 * 1024},
    # 21/11/2026 : trouvé manquant dans AURA elle-même (vérification « toutes les petites lignes, même locales
    # et à la demande ») — réseau Cherpa (Agglo Pays d'Issoire, Puy-de-Dôme), navette urbaine + TAD par pass annuel.
    {'id': 'cherpa-issoire', 'network': "Cherpa (Agglo Pays d'Issoire)",
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/7d54a219-8fe7-4635-a9fc-cefe5e57462e',
     'bounds': [45.42, 3.05, 45.68, 3.45], 'download_limit': 30 * 1024 * 1024},
    # Régions voisines (étape 18/11/2026 ; Mobigo BFC à rajouter quand l’URL de ressource correcte est connue : l’ancienne donnait 404) : URL data.gouv.fr officielles, bbox limitées aux départements frontaliers d'AURA.
    {'id': 'lio-occitanie-nord', 'network': 'liO Occitanie (Gard, Lozère — limite Ardèche)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/d747fe79-2915-4cdd-8cc5-51a810baaca5',
     'bounds': [44.0, 3.3, 44.95, 4.7], 'download_limit': 120 * 1024 * 1024},
    {'id': 'mobigo-bfc-yonne', 'network': 'Mobigo Yonne (89)',
     'url': 'https://exs.mobigo2.cityway.fr/gtfs.aspx?key=OPENDATA&operatorCode=UT89',
     'bounds': [47.40, 2.89, 48.41, 4.40], 'keep_complete_trips': True, 'keep_transfers': True,
     'download_limit': 60 * 1024 * 1024},
    {'id': 'mobigo-bfc-nievre', 'network': 'Mobigo Nièvre (58)',
     'url': 'https://exs.mobigo2.cityway.fr/gtfs.aspx?key=OPENDATA&operatorCode=UT58',
     'bounds': [46.66, 2.82, 47.60, 4.29], 'keep_complete_trips': True, 'keep_transfers': True,
     'download_limit': 60 * 1024 * 1024},
    {'id': 'mobigo-bfc-haute-saone', 'network': 'Mobigo Haute-Saône (70)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/27cc46db-561f-42c4-8ab2-8436e64c9921',
     'bounds': [47.20,5.30,48.10,6.95], 'keep_complete_trips': True, 'download_limit': 60 * 1024 * 1024},
    {'id': 'mobigo-bfc-cote-d-or', 'network': "Mobigo Côte-d’Or (21)",
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/151b2c7b-e8a9-4873-909e-d376eaeeb1e0',
     'bounds': [46.85,3.85,48.15,5.65], 'keep_complete_trips': True, 'download_limit': 60 * 1024 * 1024},
    {'id': 'mobigo-bfc-doubs', 'network': 'Mobigo Doubs (25)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/a5f952a8-e0d1-439d-9881-b98fb6c202bb',
     'bounds': [46.50,5.53,47.67,7.15], 'keep_complete_trips': True, 'download_limit': 60 * 1024 * 1024},
    {'id': 'mobigo-bfc-jura', 'network': 'Mobigo Jura (39)',
     'url': 'https://exs.mobigo2.cityway.fr/gtfs.aspx?key=OPENDATA&operatorCode=UT39',
     'bounds': [46.14, 4.97, 47.39, 6.22], 'keep_complete_trips': True, 'keep_transfers': True,
     'download_limit': 60 * 1024 * 1024},
    {'id': 'mobigo-bfc-saone-et-loire', 'network': 'Mobigo Saône-et-Loire (71)',
     'url': 'https://exs.mobigo2.cityway.fr/gtfs.aspx?key=OPENDATA&operatorCode=UT71',
     'bounds': [46.19, 3.15, 47.50, 5.61], 'keep_complete_trips': True, 'keep_transfers': True,
     'download_limit': 60 * 1024 * 1024},
    # 27/11/2026 : la publication Tisséo dépasse 12 Mo (recopie brute refusée) -> extrait filtré, sans les tracés.
    {'id': 'tisseo-toulouse', 'network': 'Tisséo (Toulouse)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/64318177-f5b5-4144-a6be-2d0f22d26c77',
     'bounds': [43.20, 0.90, 44.00, 1.95], 'horizon_days': 21, 'slim': True, 'compact_ids': 'tis',
     'keep_transfers': True, 'download_limit': 60 * 1024 * 1024},
    {'id': 'zou-proximite-nord', 'network': 'ZOU ! Proximité (Hautes-Alpes, Vaucluse nord — limite Drôme)',
     'url': 'https://www.datasud.fr/fr/dataset/datasets/3745/resource/5016/download/',
     'bounds': [44.0, 5.0, 45.0, 7.0], 'download_limit': 120 * 1024 * 1024},
    {'id': 'zou-express-nord', 'network': 'ZOU ! Express (Alpes du Sud — limites Isère, Drôme)',
     'url': 'https://transport.data.gouv.fr/resources/82285/download',
     'bounds': [44.0, 5.0, 45.2, 7.2], 'download_limit': 120 * 1024 * 1024},
    # Fil Bleu Tours : était à tort dans MIRROR (copie brute, aucun filtrage réel malgré la bbox affichée
    # — le resserrement du 19/11 n'avait donc rien changé). Toute l'agglomération est déjà dans la bbox
    # (resserrer davantage exclurait des arrêts réels) ; le flux complet dépasse quand même 128 Mo
    # décompressés (157 Mo de stop_times.txt) → même traitement que RTM Marseille : limiter aux courses
    # des 45 prochains jours (rafraîchi chaque semaine).
    {'id': 'fil-bleu-tours', 'network': 'Fil Bleu (Tours Métropole)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/198b7602-5e74-4d88-b6bc-483af85a2430',
     'bounds': [47.34, 0.62, 47.46, 0.76], 'horizon_days': 45, 'slim': True, 'compact_ids': 'tfb', 'download_limit': 60 * 1024 * 1024},
    # 20/11/2026 — 5 grandes métropoles encore absentes (demande : couvrir toute la France). Chacune a un métro/tram
    # (gros volumes de courses) → horizon_days + slim dès le départ, même traitement préventif que RTM/Fil Bleu
    # (évite de reproduire le bug du 19-20/11 où une emprise seule ne suffit pas à repasser sous 128 Mo décompressés).
    # 20/11/2026 : horizon réduit 45->28j — l'archive filtrée restait sous MAX_OUT (12 Mo) mais une fois
    # décompressée par le moteur (transport-gtfs-loader.js), stop_times.txt dépassait maxFileBytes (64 Mo) :
    # « Expanded GTFS exceeds size limit », diagnostic réel sur l'archive réelle (69,2 Mo à 45j, ~1,47 Mo/j).
    {'id': 'cts-strasbourg', 'network': 'CTS (Strasbourg Eurométropole)',
     'url': 'https://transport.data.gouv.fr/resources/79220/download',
     'bounds': [48.48, 7.60, 48.68, 7.82], 'horizon_days': 28, 'slim': True, 'download_limit': 60 * 1024 * 1024},
    {'id': 'ilevia-lille', 'network': 'ilévia (Métropole Européenne de Lille)',
     'url': 'https://transport.data.gouv.fr/resources/81995/download',
     'bounds': [50.55, 2.85, 50.75, 3.20], 'horizon_days': 45, 'slim': True, 'download_limit': 60 * 1024 * 1024},
    # STAR Rennes : lien stable documenté par Keolis Rennes (« toujours le GTFS en cours », rafraîchi chaque nuit),
    # préféré au resource id transport.data.gouv.fr qui change à chaque rupture d'offre.
    # 20/11/2026 : horizon réduit 45->16j puis 16->7j — à 16j l'archive réelle décompressait encore à
    # 89,8 Mo (~5,6 Mo/j, le ratio n'était pas linéaire avec l'estimation à 45j). À 7j (build du cron du
    # 20/11 au soir), stop_times.txt mesure en réel 67,1 Mo — toujours au-delà des 64 Mo maxFileBytes du
    # moteur (ratio réel ~9,6 Mo/j, lui-même non linéaire avec l'estimation faite à 16j). Horizon réduit
    # à 5j pour viser ~48 Mo, avec marge plus large cette fois.
    {'id': 'star-rennes', 'network': 'STAR (Rennes Métropole)',
     'url': 'https://eu.ftp.opendatasoft.com/star/gtfs/GTFS_STAR_BUS_METRO_EN_COURS.zip',
     'bounds': [47.98, -1.85, 48.22, -1.55], 'horizon_days': 5, 'slim': True, 'download_limit': 60 * 1024 * 1024},
    # Naolib/TAN Nantes : resource 8055 est devenue un lien mort (404) ; resource 84101
    # (jeu "tan-arrets-horaires-et-circuits", fichier gtfs_lumidata_id.zip, mis à jour 20/11/2026) le remplace.
    # Horizon réduit à 14 jours (au lieu des 45 habituels) : réseau dense, l'extrait bbox dépassait
    # le plafond MAX_OUT même à 21 jours (12,74 Mo pour 12,58 Mo autorisés) ; 14 jours passe sous la limite
    # côté build (compressé). Mais stop_times.txt décompressé pèse ~178 Mo à 14j (~12,7 Mo/j), très
    # au-dessus du plafond runtime maxFileBytes=64 Mo (jamais câblé dans localNetworks jusqu'ici, voir
    # transport-coverage.js). 21/11/2026 : essai à 5j (~63,5 Mo estimés, même méthode qu'IDFM Paris la veille)
    # pour tenter un premier câblage, même à très court horizon.
    {'id': 'naolib-nantes', 'network': 'Naolib (Nantes Métropole)',
     'url': 'https://transport.data.gouv.fr/resources/84101/download',
     'bounds': [47.13, -1.70, 47.33, -1.40], 'horizon_days': 7, 'slim': True, 'compact_ids': 'nao',
     # 30/11/2026 : 71,6 Mo décompressés (refusé par l'application) → repli sur un horizon plus court si besoin.
     'horizon_steps': [7, 6, 5], 'download_limit': 60 * 1024 * 1024},
    # 20/11/2026 : horizon réduit 45->15j puis 15->6j — à 15j l'archive réelle décompressait encore à
    # 89,4 Mo (~5,96 Mo/j, ratio non linéaire avec l'estimation à 45j), toujours au-delà des 64 Mo
    # maxFileBytes du moteur. 6j vise ~36 Mo, avec marge.
    {'id': 'tbm-bordeaux', 'network': 'TBM (Bordeaux Métropole)',
     'url': 'https://transport.data.gouv.fr/resources/83024/download',
     'bounds': [44.75, -0.70, 44.95, -0.45], 'horizon_days': 6, 'slim': True, 'compact_ids': 'tbm',
     # 30/11/2026 : 83,3 Mo décompressés (refusé par l'application) → identifiants courts et repli d'horizon.
     'horizon_steps': [6, 5, 4], 'download_limit': 60 * 1024 * 1024},
    # Irigo Angers : lien stable data.gouv.fr (toujours le GTFS en vigueur, même adresse à chaque republication).
    # Le réseau comprend un tramway (lignes A/B/C) → même traitement préventif horizon_days/slim que les autres métros.
    {'id': 'irigo-angers', 'network': 'Irigo (Angers Loire Métropole)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/32f30b64-33f7-43bb-9b6f-34c21c2f83a3',
     'bounds': [47.35, -0.70, 47.55, -0.40], 'horizon_days': 45, 'slim': True, 'download_limit': 60 * 1024 * 1024},
    # TAO Orléans Métropole : réseau urbain avec tramway (lignes A/B) → même traitement préventif.
    # 20/11/2026 : horizon réduit 45->15j — l'archive réelle à 45j décompresse stop_times.txt à 100,7 Mo
    # (~2,24 Mo/j en apparence linéaire), au-delà des 64 Mo maxFileBytes du moteur. Par prudence (le ratio
    # Mo/j s'est révélé non linéaire sur Rennes à chaque réduction), 15j vise une marge confortable (~34 Mo
    # en linéaire, encore sous 64 Mo même avec un écart de +70 % comme constaté sur Rennes).
    {'id': 'tao-orleans', 'network': 'TAO (Orléans Métropole)',
     'url': 'https://transport.data.gouv.fr/resources/83751/download',
     'bounds': [47.80, 1.78, 47.95, 2.05], 'horizon_days': 15, 'slim': True, 'compact_ids': 'tao', 'download_limit': 60 * 1024 * 1024},
    # Ametis Amiens : ressource « pour GTFS-RT » (lignes régulières uniquement, sans TAD/scolaire qui alourdiraient
    # sans utilité pour un convoyage).
    {'id': 'ametis-amiens', 'network': 'Ametis (Amiens Métropole)',
     'url': 'https://transport.data.gouv.fr/resources/80705/download',
     'bounds': [49.80, 2.20, 49.95, 2.40], 'horizon_days': 45, 'slim': True, 'download_limit': 30 * 1024 * 1024},
    # Vitalis Grand Poitiers : lien stable data.gouv.fr (Producer URL référencé par MobilityData).
    {'id': 'vitalis-poitiers', 'network': 'Vitalis (Grand Poitiers)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/82146378-f019-4048-aa16-7328081b0369',
     'bounds': [46.50, 0.20, 46.70, 0.45], 'horizon_days': 45, 'slim': True, 'download_limit': 30 * 1024 * 1024},
    # Filibus Chartres : lien stable data.gouv.fr (Producer URL référencé par MobilityData).
    {'id': 'filibus-chartres', 'network': 'Filibus (Chartres Métropole)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/8d4c3e5c-1702-4649-b47a-b16c6016dcc6',
     'bounds': [48.30, 1.25, 48.60, 1.65], 'horizon_days': 45, 'slim': True, 'download_limit': 30 * 1024 * 1024},
    # Agglobus Bourges : ressource courante (identifiant susceptible de changer à chaque republication,
    # comme pour Naolib avant son renouvellement — à surveiller si le téléchargement échoue).
    {'id': 'agglobus-bourges', 'network': 'Agglobus (Bourges)',
     'url': 'https://transport.data.gouv.fr/resources/83519/download',
     'bounds': [47.00, 2.30, 47.15, 2.50], 'horizon_days': 45, 'slim': True, 'download_limit': 30 * 1024 * 1024},
    # Artis Arras et Evéole Douai : liens stables data.gouv.fr (Producer URL référencés par MobilityData).
    {'id': 'artis-arras', 'network': 'Artis (CU d\'Arras)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/4ded8fb3-a38d-45c5-b4a7-a2f6ac17ba4f',
     'bounds': [50.25, 2.70, 50.35, 2.85], 'horizon_days': 45, 'slim': True, 'download_limit': 30 * 1024 * 1024},
    {'id': 'eveole-douai', 'network': 'Evéole (Douaisis)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/99cf5e2f-87c2-4ff1-bc0d-32f04cc213ab',
     'bounds': [50.25, 2.90, 50.50, 3.20], 'horizon_days': 45, 'slim': True, 'download_limit': 30 * 1024 * 1024},
    # 20/11/2026 : Île-de-France Mobilités (RATP + bus/tram/métro, dataset « Réseaux urbains et
    # interurbains d'IDFM »), demandé par Laurent — seule la région Île-de-France n'avait encore aucune
    # couverture locale, alors que c'est la plus grosse agglomération française (~12 M d'habitants).
    # Flux officiel disproportionné par rapport à tout ce qui a été câblé jusqu'ici : 130 Mo compressés,
    # 1 970 lignes, 35 484 arrêts (transport.data.gouv.fr/resources/80921). Première tentative volontairement
    # prudente (leçon de Rennes/Bordeaux/Orléans : le ratio Mo/jour n'est jamais linéaire sur un gros réseau) :
    # bbox resserrée à Paris intra-muros (boulevard périphérique) et horizon réduit à 5 jours dès le départ,
    # au lieu de partir de 45 jours puis de réduire après un premier échec. download_limit relevé à 150 Mo
    # pour laisser passer le fichier brut avant filtrage (le plafond de sortie MAX_OUT=12 Mo s'applique
    # après filtrage, comme pour les autres réseaux). À resserrer encore (zone plus petite, ex. cœur +
    # grandes gares seulement) ou agrandir (petite couronne) selon la taille réelle mesurée après le premier
    # build réel ; La Défense/Roissy/Orly sont hors de cette première emprise.
    {'id': 'idfm-paris', 'network': 'Île-de-France Mobilités (Paris intra-muros)',
     'url': 'https://transport.data.gouv.fr/resources/80921/download',
     # 21/11/2026 : horizon réduit 5->2j (24,47 Mo -> 11,96 Mo compressés, sous MAX_OUT=12Mo), puis
     # encore 2->1j : à 2j, stop_times.txt décompressé pesait 106,54 Mo, au-dessus du plafond runtime
     # maxFileBytes=64 Mo (même si le zip compressé, lui, passait sous les deux plafonds). Paris
     # intra-muros reste très dense (métro+bus+RER) malgré la bbox déjà resserrée.
     # Le 12/12/2026, le PAN annonce 163,43 Mo. Seul le téléchargement du fichier
     # source sur le serveur change. L'extrait embarqué garde son plafond.
     'bounds': [48.81, 2.22, 48.91, 2.43], 'horizon_days': 1, 'slim': True, 'compact_ids': 'idf', 'download_limit': 200 * 1024 * 1024},
    # SNCF Transilien (RER/Transilien/TER opérés par la SNCF en Île-de-France) : dataset distinct d'IDFM,
    # lien stable publié par SNCF Open Data (« toujours le GTFS en vigueur », comme STAR Rennes). Beaucoup
    # plus léger qu'IDFM (11,56 Mo compressés, 38 lignes, 3 204 arrêts selon la fiche transport.data.gouv.fr)
    # malgré une couverture qui dépasse l'Île-de-France (TER inclus) : bbox large sur toute la région pour
    # ne pas filtrer à tort les correspondances de gares de bordure (Creil, Provins, Chartres...), horizon
    # par défaut (pas de réduction a priori vu la taille modeste, à revoir si le build réel dépasse le plafond).
    {'id': 'transilien-idf', 'network': 'SNCF Transilien / RER (Île-de-France)',
     'url': 'https://eu.ftp.opendatasoft.com/sncf/gtfs/transilien-gtfs.zip',
     # 21/11/2026 : premier essai réel sans horizon_days -> 9,4 Mo compressés (sous les 20 Mo
     # maxArchiveBytes) mais stop_times.txt décompressé à 66,53 Mo, au-dessus du plafond runtime
     # maxFileBytes=64 Mo (par fichier décompressé) ; horizon ajouté pour passer sous ce plafond.
     'bounds': [48.05, 1.35, 49.25, 3.60], 'horizon_days': 21, 'slim': True, 'download_limit': 30 * 1024 * 1024},
    # 28/11/2026 (demande Laurent : le « B » en trop dans « Bus B 82 »/« Bus B M » venait de ce que TPG
    # n'a jamais eu de flux horaires câblé — seul transport.opendata.ch en direct, sans bouton « Tous les
    # horaires » possible). Horaire officiel suisse (opentransportdata.swiss, tout le pays) filtré à la
    # seule agence TPG via 'pattern' (comme les extraits de l'agrégat Oùra) : 'resolve' retrouve l'adresse
    # réelle du jour (le nom de fichier change à chaque publication), 'url' n'est qu'un repli/référence.
    # 29/11/2026 (Laurent : ligne 272 Alpbus Fournier Annecy↔Genève absente malgré sa présence dans l'horaire
    # suisse) : l'agence GTFS de cette ligne transfrontalière est « Alpbus Fournier » (commercialisée « en
    # partenariat avec tpg », cf. docs/sources-tarifs/tpg-272-alpbus.txt), pas « TPG » elle-même.
    # 12/12/2026 (Laurent, urgent : le flux combiné faisait 5,93 Mo — de loin le plus gros flux pertinent
    # pour les trajets Haute-Savoie/Suisse — et la recherche de correspondances (transport-mission-hub.js,
    # local_correspondances) expirait régulièrement sur ce seul flux alors qu'une seule ligne, Alpbus 272,
    # suffit pour la plupart des correspondances transfrontalières ; le reste — tout le réseau urbain TPG
    # zone 10, ~730 000 lignes de stop_times (cf. sibra-planner.js, 05/12/2026) — n'est presque jamais
    # nécessaire pour ces trajets-là) : séparé en deux flux distincts, chacun sa propre agence, afin qu'une
    # correspondance Alpbus seule n'ait plus à charger tout TPG. Les deux partagent le même flux source
    # (même 'resolve' = mobilitydata_swiss_gtfs_url) : la boucle FILTERED_MIRROR de main() regroupe
    # désormais les specs qui partagent 'resolve'/'url' pour ne télécharger ce flux (290 Mo brut, cf.
    # commentaire du 29/11/2026 sur les annulations CI) qu'UNE SEULE fois, pas une par flux de sortie.
    # Emprise Genève + communes françaises limitrophes desservies par TPG (Archamps, Annemasse, Saint-Julien,
    # Versoix…) et, pour la 272, jusqu'à Annecy — documentaire ici (extract() ne filtre que par agence) ;
    # sert à LOCAL_GTFS_NETWORKS côté app.
    {'id': 'tpg-geneve', 'network': 'TPG (Genève, zone 10)',
     'url': 'https://data.opentransportdata.swiss/dataset/timetable-2027-gtfs2020',
     'resolve': mobilitydata_swiss_gtfs_url, 'pattern': r'\btpg\b|transports publics genevois',
     'bounds': [45.85, 5.90, 46.35, 6.30], 'download_limit': 1_500_000_000,
     # Horizon raccourci tant que le fichier dépasse les plafonds (rafraîchi chaque semaine).
     'horizon_steps': [21, 14, 10]},
    {'id': 'alpbus-fournier-272', 'network': 'Alpbus Fournier (ligne 272 Annecy↔Genève)',
     'url': 'https://data.opentransportdata.swiss/dataset/timetable-2027-gtfs2020',
     'resolve': mobilitydata_swiss_gtfs_url, 'pattern': r'alpbus',
     'bounds': [45.85, 5.90, 46.35, 6.30], 'download_limit': 1_500_000_000,
     # Une seule ligne : beaucoup plus petit que TPG, horizon complet probablement suffisant d'emblée,
     # mais on garde le même repli au cas où.
     'horizon_steps': [21, 14, 10]},
    # 21/12/2026 (Laurent : retour Échirolles→Epagny Metz-Tessy, marche de 5,3 km jamais remplacée par un
    # bus local M Réso — la recopie brute pesait 6,1 Mo, avec shapes.txt (9,6 Mo décompressé, jamais lu par
    # le chargeur) et stop_times.txt (18,5 Mo) parmi les plus gros flux locaux de l'appli) : seul miroir M
    # Réso réellement volumineux (Grésivaudan et Voironnais pèsent quelques centaines de Ko, inchangés) —
    # basculé en flux filtré par emprise (même traitement que les réseaux urbains comparables ci-dessus) :
    # shapes.txt n'est jamais recopié par filter_by_bounds(), et 'slim' retire les colonnes facultatives
    # inutilisées (dont shape_dist_traveled, jamais lue par le moteur). Pas de 'horizon_days' : ce flux
    # mono-opérateur n'agrège pas plusieurs années de calendrier comme un extrait national.
    {'id': 'mreso-grenoble', 'network': 'M Réso — Métropole grenobloise',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/b6ec7ba4-09bc-46df-b9a1-79a2c2668cf2',
     'bounds': [45.0, 5.5, 45.45, 6.0], 'slim': True},
    # 25/12/2026 (Laurent, « allège les gros fichiers au maximum ») : recopiés tels quels jusqu'ici (MIRROR),
    # donc bbox/slim/horizon jamais appliqués : 38 Mo et 42 Mo, au-delà de la limite d'archive du chargeur.
    # Désormais réduits à la construction, reconstruite chaque jour. Cannes garde ses identifiants
    # de courses d'origine, qui servent à raccorder le temps réel (GTFS-RT).
    {'id': 'amp-referentiel', 'network': "Métropole Aix-Marseille-Provence (référentiel complet)",
     'url': 'https://app.mecatran.com/utw/ws/gtfsfeed/static/mamp?apiKey=60327e505a214c77303f52206f11483069257343',
     'bounds': [43.15, 4.85, 43.75, 5.75], 'horizon_steps': [30, 21, 14], 'slim': True, 'keep_transfers': True,
     # stop_times.txt est lu en flux par le chargeur (plafond 144 Mo) ; archive bien sous ses 20 Mo.
     'max_out': 18 * 1024 * 1024, 'max_file': 140 * 1024 * 1024,
     # Aucun temps réel branché sur ce flux : numéros de courses courts, sans effet sur les horaires.
     'compact_ids': 'amp',
     'drop_trip_columns': ('ext_', 'import_id', 'shape_id', 'block_id'), 'download_limit': 250 * 1024 * 1024},
    {'id': 'palmbus-cannes', 'network': 'Palmbus (Cannes Pays de Lérins)', 'dataset': 'horaires-theoriques-et-temps-reel-gtfs-gtfs-rt-du-reseau-palmbus-cannes-pays-de-lerins',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/47bc8088-6c72-43ad-a959-a5bbdd1aa14f', 'bounds': [43.45, 6.85, 43.7, 7.15],
     'horizon_steps': [45, 30, 21], 'slim': True, 'drop_trip_columns': ('shape_id',), 'download_limit': 60 * 1024 * 1024},
]
# Flux propres recopiés tels quels (après validation).
MIRROR = [
    {'id': 'zou-transdev-rail', 'network': 'ZOU ! Transdev Rail Sud Intermétropole',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/764d6d5b-d04e-4aa7-94b7-f8b2274d2964', 'bounds': [43.08,5.35,43.76,7.31]},
    # Flux urbain officiel Sillages (PAN 79822), distinct du GTFS scolaire du même jeu.
    {'id': 'sillages-grasse-urbain', 'network': 'Sillages Grasse — réseau urbain (15 lignes)',
     'url': 'https://transport.data.gouv.fr/resources/79822/download', 'bounds': [43.53, 6.70, 43.80, 6.98]},
    # Sillages Grasse : flux urbain uniquement (15 lignes, 542 arrêts) ; le scolaire est publié dans une ressource distincte et volontairement exclu.
    {'id': 'sillages-grasse', 'network': 'Sillages (Pays de Grasse, urbain)',
     'url': 'https://transport.data.gouv.fr/resources/79822/download',
     'bounds': [43.50, 6.35, 43.92, 7.08]},
    {'id': 'eau-dolle-express', 'network': "Eau d’Olle Express Allemond – Oz", 'dataset': 'telecabine-eau-dolle-express-allemond-oz',
     'url': 'https://static.data.gouv.fr/resources/telecabine-eau-dolle-express-allemond-oz/20261118-085259/gtfs-telecabine-eau-dolle-express-hiver-2026-avril-2027-b.zip', 'bounds': [45.10,5.99,45.17,6.11]},
    {'id': 'grenoble-bastille', 'network': 'Téléphérique de la Bastille Grenoble', 'dataset': 'horaires-theoriques-du-telepherique-de-la-bastille',
     'url': 'https://data.mobilites-m.fr/api/gtfs/BUL', 'bounds': [45.18,5.71,45.21,5.74]},
    # Première couronne AURA : candidats PAN, validation avant publication.
    {'id': 'plm-paray', 'network': 'PLM Paray-le-Monial', 'dataset': 'bus-plm',
     'url': 'https://transport.data.gouv.fr/resources/84245/download', 'bounds': [46.38,4.03,46.50,4.18]},
    {'id': 'monten-bus-monteux', 'network': "Mont'en Bus Monteux", 'dataset': 'reseau-de-transport-monten-bus',
     'url': 'https://transport.data.gouv.fr/resources/84186/download', 'bounds': [43.98,4.91,44.10,5.04]},
    {'id': 'sorgen-bus-sorgues', 'network': "Sorg'en Bus Sorgues", 'dataset': 'reseau-de-transport-sorgen-bus',
     'url': 'https://transport.data.gouv.fr/resources/84187/download', 'bounds': [43.97,4.79,44.08,4.98]},
    {'id': 'uggo-gard-rhodanien', 'network': 'UGGO Gard rhodanien', 'dataset': 'donnees-transport-2024',
     'url': 'https://transport.data.gouv.fr/resources/83042/download', 'bounds': [43.91,4.29,44.40,4.84]},
    {'id': 'figeac-le-bus', 'network': 'Figeac – Le Bus', 'url': 'https://zenbus.net/gtfs/static/download.zip?dataset=figeac', 'bounds': [44.551,1.955,44.648,2.065]},
    {'id': 'sarlat-bus', 'network': 'Sarlat Bus', 'url': 'https://zenbus.net/gtfs/static/download.zip?dataset=Sarlat', 'bounds': [44.838,1.186,44.941,1.258]},
    {'id': 'lisatis-lavaur', 'network': 'LISATIS (Lavaur)', 
     'url': 'https://zenbus.net/gtfs/static/download.zip?dataset=lavaur', 'bounds': [43.662,1.776,43.733,1.849]},
    {'id': 'lislenbus', 'network': 'Lislenbus (Lisle-sur-Tarn)', 'dataset': 'reseau-urbain-lislenbus-commune-de-lisle-sur-tarn', 
     'url': 'https://static.data.gouv.fr/resources/reseau-urbain-lislenbus-commune-de-lisle-sur-tarn/20260924-144426/gtfs-lisle2.zip', 'bounds': [43.819,1.77,43.883,1.843]},
    {'id': 'saint-sulpice-tarn', 'network': 'Saint-Sulpice-la-Pointe', 
     'url': 'https://zenbus.net/gtfs/static/download.zip?dataset=saint-sulpice-la-pointe', 'bounds': [43.737,1.641,43.798,1.723]},
    {'id': 'navette-gaillac', 'network': 'La Navette Gaillac', 'dataset': 'reseau-urbain-la-navette-commune-de-gaillac', 
     'url': 'https://static.data.gouv.fr/resources/reseau-urbain-la-navette-commune-de-gaillac/20260831-123430/gtfs-gaillac.zip', 'bounds': [43.863,1.851,43.94,1.938]},
    {'id': 'navette-graulhet', 'network': 'La Navette Graulhet', 'dataset': 'reseau-urbain-la-navette-commune-de-graulhet', 
     'url': 'https://static.data.gouv.fr/resources/reseau-urbain-la-navette-commune-de-graulhet/20260831-123536/gtfs-graulhet.zip', 'bounds': [43.735,1.941,43.792,2.042]},
    # Source propre ARCHE Agglo : règles de montée/descente officielles (pas l'agrégat Oùra).
    {'id': 'lebus-tain-tournon', 'network': 'Le Bus Tain-Tournon',
     'dataset': 'arche-agglo-le-bus-horaires-du-reseau-de-lagglomeration-de-tain-tournon-07',
     'url': 'https://transport.data.gouv.fr/resources/84226/download', 'bounds': [44.99, 4.52, 45.16, 5.07]},
    {'id': 'navettes-loire-forez', 'network': 'Navettes Loire Forez', 'dataset': 'navettes-de-loire-forez-agglomeration',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/4536fa0a-b880-47ba-9f94-42a6303e584b', 'bounds': [45.48,4.04,45.62,4.27]},
    {'id': 'navettes-bourg-saint-maurice', 'network': 'Navettes Bourg-Saint-Maurice – Les Arcs', 'dataset': 'navettes-bourg-saint-maurice',
     'url': 'https://transport.data.gouv.fr/resources/83626/download', 'bounds': [45.56,6.72,45.63,6.85]},
    {'id': 'navettes-tignes', 'network': 'Navettes Tignes', 'dataset': 'navettes-tignes',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/9f5669e6-202f-4166-99e4-0e15586e1473', 'bounds': [45.45,6.89,45.52,6.98]},
    {'id': 'navettes-val-disere', 'network': 'Navettes Val-d’Isère', 'dataset': 'navettes-val-disere',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/d6c3eae8-fab6-4ff2-adc2-32bb2d213dd7', 'bounds': [45.43,6.92,45.5,7.02]},
    {'id': 'courchevel-cable', 'network': 'Courchevel transport par câble', 'dataset': 'transport-urbain-par-cable-courchevel-hiver-2026-2027',
     'url': 'https://transport.data.gouv.fr/resources/84308/download', 'bounds': [45.39,6.52,45.49,6.68]},
    {'id': 'skibus-courchevel', 'network': 'Skibus Courchevel', 'dataset': 'skibus-courchevel-hiver',
     'url': 'https://transport.data.gouv.fr/resources/84102/download', 'bounds': [45.39,6.52,45.49,6.68]},
    {'id': 'alpe-huez-navettes', 'network': "Navettes Alpe d’Huez", 'dataset': 'horaires-theoriques-et-temps-reel-des-navettes-hivernales-de-lalpe-dhuez-gtfs-gtfs-rt',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/c3fa69f0-f8b1-4324-be67-be72baf80ceb', 'bounds': [45.02,6.00,45.14,6.15]},
    {'id': 'valmobus-valmorel', 'network': 'Valmobus Valmorel', 'dataset': 'horaires-theoriques-et-temps-reel-de-la-station-de-ski-valmorel-gtfs-gtfs-rt',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/300108a3-f8c1-4bc8-873e-f1243d49716b', 'bounds': [45.42,6.38,45.55,6.52]},
    {'id': 'skibus-belleville', 'network': 'Skibus Vallée des Belleville', 'dataset': 'skibus-vallee-des-belleville',
     'url': 'https://transport.data.gouv.fr/resources/83787/download', 'bounds': [45.28,6.45,45.42,6.63]},
    {'id': 'colette-saisies', 'network': "Col’ette – Les Saisies", 'dataset': 'navette-colette-savoie-les-saisies',
     'url': 'https://transport.data.gouv.fr/resources/84203/download', 'bounds': [45.70,6.45,45.83,6.67]},
    {'id': 'meribus-tarentaise', 'network': 'Méribus',
     'url': 'https://transport.data.gouv.fr/resources/82682/download', 'bounds': [45.36,6.54,45.45,6.59],
     'dataset': 'meribus-ete'},
    {'id': 'funiculaire-des-arcs', 'network': 'Funiculaire des Arcs',
     'url': 'https://transport.data.gouv.fr/resources/83848/download', 'bounds': [45.59,6.77,45.62,6.8],
     'dataset': 'funiculaire-des-arcs'},
    # 04/12/2026 : bus urbains du Pays de Gex (Ain), absents de l'agrégat Oùra ; jeu officiel de la CA (audit PAN).
    {'id': 'pays-de-gex', 'network': 'Pays de Gex (bus urbains)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/95c73b12-d117-4faf-bb6f-abfe3c95eee1', 'bounds': [46.08, 5.80, 46.45, 6.20]},
    {'id': 'navespace-montmelian', 'network': "Nav'espace Montmélian", 'dataset': 'navespace',
     'url': 'https://transport.data.gouv.fr/resources/84277/download', 'bounds': [45.47, 6.02, 45.51, 6.06]},
    {'id': 'tac-annemasse', 'network': 'TAC Annemasse', 'url': 'https://s3.eu-west-1.amazonaws.com/files.orchestra.ratpdev.com/networks/tp2a/exports/medias.zip', 'bounds': [46.1, 5.98, 46.27, 6.42]},
    {'id': 'synchro-chambery', 'network': 'Synchro Bus Chambéry', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/a81cdf4b-5a70-43c9-8803-cef0430ed170', 'bounds': [45.45, 5.75, 45.75, 6.15]},
    {'id': 'ondea-grand-lac', 'network': 'Ondéa Aix-les-Bains', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/b4e8d98c-e17a-4fb0-857f-8cb618039b2a', 'bounds': [45.6, 5.75, 45.85, 6.05]},
    # SIBRA (Grand Annecy) : la ressource change d'adresse à chaque publication (l'archive épinglée du 01/10/2026 a
    # disparu le 11/11/2026) ; 'dataset' fait résoudre l'archive GTFS courante du jeu officiel via l'API data.gouv.fr.
    {'id': 'sibra-annecy', 'network': 'Sibra', 'dataset': 'offre-de-transports-sibra-a-annecy-gtfs',
     'url': 'https://transport.data.gouv.fr/resources/80100/download', 'bounds': [45.7, 5.9, 46.1, 6.5]},
    {'id': 'mreso-gresivaudan', 'network': 'M Réso — Grésivaudan', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/c1067233-c35e-4c53-93b3-050f707bf6a2', 'bounds': [45.15, 5.7, 45.5, 6.15]},
    {'id': 'mreso-voironnais', 'network': 'M Réso — Pays Voironnais',
     'url': 'https://data.mobilites-m.fr/api/gtfs/TPV', 'download_limit': 12 * 1024 * 1024,
     'bounds': [45.22, 5.44, 45.57, 5.75], 'license': 'ODbL 1.0 + conditions particulières PAN',
     'publisher': 'Syndicat Mixte des Mobilités de l’Aire Grenobloise'},
    # TréMA (Mâcon) : réseau urbain voisin de l'Ain ; la ressource change à chaque publication → résolution par jeu.
    # 21/11/2026 : repli précédent (92b18bc7...) devenu un 404 permanent (ressource supprimée côté data.gouv.fr),
    # ce qui a fait échouer le build du 20/11 quand la résolution dynamique par jeu a transitoirement échoué dans
    # le run CI et qu'il est retombé sur ce repli mort. Repli mis à jour vers la ressource actuellement publiée
    # (vérifiée le 21/11/2026, HTTP 200) ; la résolution dynamique reste prioritaire à chaque build.
    {'id': 'trema-macon', 'network': 'TréMA (Mâcon)', 'dataset': 'offre-de-transport-du-reseau-trema-gtfs',
     'url': 'https://static.data.gouv.fr/resources/offre-de-transport-du-reseau-trema-gtfs/20260821-115049/trema-gtfs-2026-08-21.zip', 'bounds': [46.2, 4.7, 46.5, 5.0]},
    {'id': 'divia-dijon', 'network': 'Divia Mobilités (Dijon)', 'dataset': 'gtfs-diviamobilites-1',
     'url': 'https://www.data.gouv.fr/fr/datasets/r/e0dbd217-15cd-4e28-9459-211a27511a34', 'bounds': [47.2, 4.95, 47.45, 5.2]},
    {'id': 'ginko-besancon', 'network': 'Ginko (Besançon)', 'dataset': 'gtfs-et-siri-du-reseau-ginko-besancon-lignes-urbaines-et-periurbaines',
     'url': 'https://transport.data.gouv.fr/datasets/gtfs-et-siri-du-reseau-ginko-besancon-lignes-urbaines-et-periurbaines', 'bounds': [47.15, 5.9, 47.35, 6.2]},
    {'id': 'zoom-chalon', 'network': 'Zoom (Chalon-sur-Saône)', 'dataset': 'horaires-theoriques-du-reseau-zoom-le-grand-chalon',
     'url': 'https://transport.data.gouv.fr/datasets/horaires-theoriques-du-reseau-zoom-le-grand-chalon', 'bounds': [46.7, 4.75, 46.85, 5.0]},
    {'id': 'grandole-dole', 'network': 'Grandole Mobilités (Dole)', 'dataset': 'reseau-de-transport-du-grand-dole',
     'url': 'https://transport.data.gouv.fr/datasets/reseau-de-transport-du-grand-dole', 'bounds': [47.0, 5.4, 47.2, 5.65]},
    {'id': 'evolity-montbeliard', 'network': 'évolitY (Montbéliard)', 'dataset': 'evolity-horaires-theoriques-de-transport-public',
     'url': 'https://transport.data.gouv.fr/datasets/evolity-horaires-theoriques-de-transport-public', 'bounds': [47.4, 6.65, 47.6, 6.95]},
    # 21/11/2026 : complément Bourgogne-Franche-Comté (méthode escargot — terminer toutes les petites lignes
    # urbaines de la région voisine d'AURA avant d'élargir plus loin), réseaux urbains trouvés sur
    # transport.data.gouv.fr/datasets/region/1 absents jusqu'ici.
    {'id': 'leo-auxerre', 'network': 'Léo (CA de l’Auxerrois)',
     'url': 'https://static.data.gouv.fr/resources/reseau-de-transports-en-commun-de-la-communaute-dagglomeration-de-lauxerrois/20260706-062350/gtfs-mdma.zip', 'bounds': [47.70, 3.42, 47.88, 3.70]},
    {'id': 'intercom-sens', 'network': 'Intercom (CA du Grand Sénonais, Sens)',
     'url': 'https://static.data.gouv.fr/resources/horaires-du-reseau-de-bus-intercom-3/20260916-151944/gtfs-20260916-171451-open-data.zip', 'bounds': [48.12, 3.18, 48.28, 3.42]},
    {'id': 'tea-autun', 'network': "Ça roule / TEA (Autun, CC Grand Autunois Morvan)",
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/b587f007-9b23-4b2a-a609-9368a4c2c490', 'bounds': [46.88, 4.20, 47.02, 4.42]},
    {'id': 'tallis-lons', 'network': "Tallis (CA ECLA, Lons-le-Saunier)",
     # 27/11/2026 : l'ancienne archive (07/2024) était périmée ; ressource officielle courante du jeu
     # « ecla-lons-agglo-mobilites » (calendrier jusqu'au 31/07/2029).
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/ec61df69-830c-4ca7-9d78-9a81c515e9de', 'bounds': [46.58, 5.42, 46.78, 5.68]},
    {'id': 'moova-vesoul', 'network': "Moova (CA de Vesoul)",
     'url': 'https://static.data.gouv.fr/resources/horaires-theoriques-du-reseau-moova-communaute-dagglomeration-de-vesoul-gtfs/20260827-074354/gtfs-moova.zip', 'bounds': [47.55, 6.05, 47.70, 6.28]},
    {'id': 'optymo-belfort', 'network': "Optymo (Territoire de Belfort)",
     'dataset': 'arrets-circuits-et-horaires-du-reseau-optymo-de-belfort',
     'url': 'https://static.data.gouv.fr/resources/arrets-circuits-et-horaires-du-reseau-optymo-de-belfort/20261022-093716/gtfs.zip', 'bounds': [47.445,6.771,47.821,7.118]},
    {'id': 'monrezo-creusot', 'network': "monRéZO (CUCM Le Creusot – Montceau-les-Mines)",
     'url': 'https://static.data.gouv.fr/resources/arrets-horaires-et-parcours-theoriques-du-reseau-monrezo-cucm-gtfs-1/20261002-133801/gtfs-20260928-101048-open-data-cmt.zip', 'bounds': [46.60, 4.25, 46.90, 4.55]},
    {'id': 'cotebus-beaune', 'network': "Côte&Bus (CA Beaune Côte et Sud)",
     'url': 'https://static.data.gouv.fr/resources/offre-de-transport-de-la-c-a-beaune-cote-sud-gtfs/20251230-134445/gtfs-30-12-2025-04-15.zip', 'bounds': [46.92, 4.70, 47.12, 4.95]},
    {'id': 'taneo-nevers', 'network': "Tanéo (Nevers Agglomération)",
     'url': 'https://static.data.gouv.fr/resources/versions-des-horaires-theoriques-des-lignes-du-reseau-de-bus-au-format-gtfs/20260907-053329/gtfs-2026-09-v2.zip', 'bounds': [46.92, 3.05, 47.08, 3.28]},
    # 28/11/2026 : voisin de la Drôme. Jeu officiel « Réseau urbain TCVO » (transport.data.gouv.fr, ressource 82715,
    # ODbL + conditions particulières), calendrier du 01/09/2026 au 31/08/2027.
    {'id': 'tcvo-orange', 'network': 'TCVO (Orange)', 'dataset': 'transport-en-commun-de-la-ville-dorange-ccpop-1',
     'url': 'https://transport-data-gouv-fr-resource-history-prod.cellar-c2.services.clever-cloud.com/82715/82715.20260912.061615.294798.zip', 'bounds': [44.05, 4.70, 44.22, 4.92]},
    {'id': 'transcove-carpentras', 'network': "Trans’CoVe (Carpentras)", 'dataset': 'reseau-de-transport-transcove-de-la-communaute-dagglomeration-ventoux-comtat-venaissin', 'url': 'https://transport.data.gouv.fr/resources/84237/download', 'bounds': [43.94, 4.85, 44.25, 5.35]},
    {'id': 'cmonbus-cavaillon', 'network': 'Cmonbus (Luberon Monts de Vaucluse)', 'dataset': 'gtfs-reseau-cmonbus', 'url': 'https://transport.data.gouv.fr/resources/83394/download', 'bounds': [43.76, 4.99, 43.94, 5.22]},
    {'id': 'transagglo-manosque', 'network': "Trans'Agglo (Manosque – DLVA)", 'dataset': 'reseau-de-transport-en-commun-trans-agglo-de-dlva', 'url': 'https://transport.data.gouv.fr/resources/83789/download', 'bounds': [43.60, 5.65, 44.02, 6.25]},
    {'id': 'tud-digne', 'network': 'TUD (Digne-les-Bains)', 'dataset': 'reseau-de-transport-urbains-dignois', 'url': 'https://transport.data.gouv.fr/resources/83915/download', 'bounds': [44.04, 6.10, 44.16, 6.31]},
    {'id': 'orizo-avignon', 'network': 'Orizo (Grand Avignon)', 'dataset': 'gtfs-et-gtfs-rt-reseau-orizo-grand-avignon',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/40b26c33-9be2-47ea-a46c-8bda9f63273e', 'bounds': [43.85, 4.7, 44.05, 4.95]},
    {'id': 'agglo-bus-gap', 'network': "L'Agglo en Bus (Gap)", 'dataset': 'horaires-theoriques-et-temps-reels-du-reseau-de-transports-lagglo-en-bus-communaute-dagglomeration-gap-tallard-durance',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/78b7910e-1e31-4f47-b0a8-949647205ffa', 'bounds': [44.4, 5.95, 44.75, 6.25]},
    {'id': 'altigo-briancon', 'network': 'Altigo (Briançonnais)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/3ee23301-f454-4175-ba53-4734c30d5245', 'bounds': [44.8, 6.4, 45.15, 6.8]},
    # 18/11/2026 : couronne Sud (Occitanie, PACA) — villes desservies depuis la vallée du Rhône.
    # 30/11/2026 : ancienne adresse datée en erreur 404 ; adresse stable data.gouv.fr de la ressource 82911.
    {'id': 'tango-nimes', 'network': 'Tango (Nîmes Métropole)',
     'url': 'https://www.data.gouv.fr/api/1/datasets/r/15aeb8a5-1cca-4bb9-ae5f-b6e67e4ff2ab', 'bounds': [43.7, 4.15, 44.0, 4.55]},
    {'id': 'alesy-ales', 'network': "Ales'y (Alès)", 'dataset': 'horaires-theoriques-des-lignes-urbaines-et-interurbaines-sur-le-reseau-alesy-gtfs',
     'url': 'https://static.data.gouv.fr/resources/horaires-theoriques-des-lignes-urbaines-et-interurbaines-sur-le-reseau-alesy-gtfs/20261102-092556/gtfs-is-20261102.zip', 'bounds': [43.95, 3.9, 44.35, 4.4]},
    {'id': 'sankeo-perpignan', 'network': 'Sankéo (Perpignan)', 'dataset': 'gtfs-sankeo',
     'url': 'https://static.data.gouv.fr/resources/gtfs-sankeo/20261026-132315/gtfssankeo.zip', 'bounds': [42.6, 2.8, 42.8, 3.0]},
    {'id': 'beemob-beziers', 'network': 'beeMob (Béziers Méditerranée)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/c1581a3a-0b78-4944-905c-a8530206648a', 'bounds': [43.25, 3.1, 43.45, 3.35]},
    {'id': 'citibus-narbonne', 'network': 'Citibus (Narbonne)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/21ca2b77-505b-4c4c-9154-a044e61b8560', 'bounds': [43.1, 2.9, 43.25, 3.1]},
    {'id': 'rtca-carcassonne', 'network': 'RTCA (Carcassonne Agglo)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/941123b0-004e-4f48-81e7-8c62fb4f07aa', 'bounds': [43.0, 2.1, 43.45, 2.75]},
    {'id': 'sam-sete', 'network': 'Sète Agglopôle Mobilité', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/9402f130-ac11-4615-8494-a5c84fcdb78c', 'bounds': [43.25, 3.45, 43.57, 3.87]},
    {'id': 'lebus-frejus', 'network': "Le Bus (Estérel Côte d'Azur : Fréjus, Saint-Raphaël)", 'url': 'https://www.data.gouv.fr/api/1/datasets/r/11e73e58-edb0-4fab-a220-61a659cf6423', 'bounds': [43.3, 6.6, 43.57, 6.97]},
    {'id': 'envia-arles', 'network': 'Envia (Arles, Tarascon)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/52216d2f-072e-4b7d-af0c-15d8d4e98b09', 'bounds': [43.33, 4.35, 43.89, 4.84]},
    {'id': 'zest-menton', 'network': 'Zest (Menton, Riviera Française)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/72609821-2459-47fb-a63b-3dbbc0d96c92', 'bounds': [43.71, 7.38, 44.14, 7.69]},
    {'id': 'libebus-salon', 'network': 'Libébus (Salon-de-Provence)', 'url': 'https://transport.data.gouv.fr/resources/39592/download', 'bounds': [43.41, 4.93, 43.77, 5.37]},
    {'id': 'agglobus-aubagne', 'network': "Lignes de l'Agglo (Aubagne)", 'url': 'https://transport.data.gouv.fr/resources/39598/download', 'bounds': [43.25, 5.48, 43.45, 5.75]},
    {'id': 'ulysse-istres', 'network': 'Ulysse (Istres, Fos, Miramas)', 'url': 'https://transport.data.gouv.fr/resources/39591/download', 'bounds': [43.31, 4.77, 43.72, 5.46]},
    # 14/12/2026 : Évidence (Grand Cahors). Les lignes régulières 1 à 4 et les navettes A/B codent 3
    # (« faire signe au conducteur ») : ce n'est pas une réservation. Les lignes LAD restent à la demande.
    {'id': 'evidence-cahors', 'network': 'Évidence (Grand Cahors)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/a92df49e-1865-4c50-b05c-de4229c02b00', 'bounds': [44.38, 1.33, 44.53, 1.55], 'flag_stop_routes': ('1', '2', '3', '4', 'NA', 'NB')},
    {'id': 'tedbus-draguignan', 'network': 'TEDbus (Draguignan, Dracénie)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/a1d56fb0-e264-45f2-8822-c08746847a97', 'bounds': [43.3, 6.2, 43.7, 6.7]},
    {'id': 'libellus-castres', 'network': 'Libellus (Castres)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/b2fd45db-63be-4eb1-a6dd-9f104611594b', 'bounds': [43.46, 2.17, 43.65, 2.43]},
    {'id': 'alliance-auch', 'network': 'Alliance bus (Auch)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/b7522c9d-5e8c-4630-aa50-5d9095e994a8', 'bounds': [43.59, 0.54, 43.73, 0.65]},
    {'id': 'tlp-tarbes-lourdes', 'network': 'TLP Mobilités (Tarbes, Lourdes)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/84f7501c-de7b-46d9-8e0c-14c30d9fa58b', 'bounds': [43.06, -0.1, 43.31, 0.14]},
    {'id': 'tempo-agen', 'network': 'Tempo Bus (Agen)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/c1415ff3-7457-4b51-aead-aacbf03a474e', 'bounds': [44.04, 0.46, 44.33, 0.91]},
    {'id': 'agglobus-foix', 'network': "L'agglo-Bus (Foix, Varilhes)", 'url': 'https://www.data.gouv.fr/api/1/datasets/r/8c9dd4f7-f6a2-4760-915e-89e8f9666c5b', 'bounds': [42.9, 1.54, 43.1, 1.67]},
    {'id': 'idelis-pau', 'network': 'Idelis (Pau Béarn Pyrénées)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/4fcb3d29-b37c-431b-924d-c52ead2dc2d1', 'bounds': [43.2, -0.5, 43.43, -0.22]},
    {'id': 'libeo-brive', 'network': 'Libéo (Brive)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/87a0b98b-8a5a-4ba7-ad93-5a1fb9924844', 'bounds': [45.07, 1.39, 45.22, 1.61]},
    {'id': 'tulle-agglo', 'network': 'Tulle Agglo (bus urbains)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/79ab3997-524a-48a3-baec-9f40f37f7bd1', 'bounds': [45.22, 1.72, 45.31, 1.8]},
    {'id': 'na-val-de-garonne', 'network': 'CA Val de Garonne (Marmande, bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/4ea5fb1f-3b42-4bc4-a255-303250fca10d', 'bounds': [44.37, 0.08, 44.55, 0.34]},
    {'id': 'na-bergeracoise', 'network': 'CA Bergeracoise (Bergerac, bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/f5437c89-50b3-4d35-8d38-be8b9417f7a0', 'bounds': [44.81, 0.36, 44.89, 0.56]},
    {'id': 'na-saintes', 'network': 'CA Saintes (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/33f62e9d-5495-413e-ae74-070e52ab51f7', 'bounds': [45.7, -0.7, 45.78, -0.58]},
    {'id': 'na-limoges', 'network': 'Limoges Métropole (bus, trolleybus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/99e0887d-4855-47f7-a03b-a8235dfc86b7', 'bounds': [45.73, 1.06, 45.99, 1.44]},
    {'id': 'na-rochefort', 'network': 'CA Rochefort Océan (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/0346e2ae-a004-40be-8ded-ffff9046d29d', 'bounds': [45.77, -1.14, 46.06, -0.75]},
    {'id': 'na-perigueux', 'network': 'Grand Périgueux (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/907e15b8-9a0c-4b00-b1b3-325ab1ac7d4c', 'bounds': [44.93, 0.52, 45.61, 0.96]},
    {'id': 'na-pays-basque', 'network': 'CA Pays Basque (Bayonne, Biarritz, bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/b73f66c4-9aad-4a7f-807c-cdda002eae18', 'bounds': [43.05, -1.68, 43.54, -0.84]},
    {'id': 'na-grand-dax', 'network': 'Grand Dax (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/1984dfab-a5e2-4a3a-8eda-96afa73c6fa0', 'bounds': [43.65, -1.13, 43.8, -0.97]},
    {'id': 'na-libournais', 'network': 'CA du Libournais (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/c521df03-4d5c-4b38-afee-ef6c0f43a491', 'bounds': [44.8, -0.41, 45.08, 0.05]},
    {'id': 'biscabus-biscarrosse', 'network': 'Biscabus Biscarrosse (saisonnier)', 'dataset': 'biscabus', 'url': 'https://transport.data.gouv.fr/resources/83203/download', 'bounds': [44.30, -1.32, 44.52, -1.05]},
    {'id': 'sud-gironde-mobilites', 'network': 'Sud Gironde Mobilités', 'dataset': 'offre-de-transport-cc-sud-gironde', 'url': 'https://transport.data.gouv.fr/resources/83853/download', 'bounds': [44.25, -0.75, 44.75, 0.11]},
    {'id': 'na-grand-cognac', 'network': 'Grand Cognac (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/7a0c4ec1-628d-4b72-b180-f0c2e750112f', 'bounds': [45.5, -0.44, 45.82, 0.03]},
    {'id': 'na-grand-angouleme', 'network': 'Grand Angoulême (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/5c268fe2-3912-475b-9191-f3a6fe06a525', 'bounds': [45.49, -0.04, 45.8, 0.41]},
    {'id': 'na-la-rochelle', 'network': 'La Rochelle (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/030b9c31-4237-4355-a4d5-842861d225be', 'bounds': [46.0, -1.24, 46.27, -0.9]},
    {'id': 'na-chatellerault', 'network': 'Grand Châtellerault (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/bf4d1b15-0837-4004-bdc1-2a0b3d9984e5', 'bounds': [46.63, 0.31, 47.02, 0.83]},
    {'id': 'na-niortais', 'network': 'CA du Niortais (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/d724a6df-7dc4-4b2d-be15-fc8b1d52c8ea', 'bounds': [46.13, -0.73, 46.41, -0.34]},
    {'id': 'na-marsan', 'network': 'CA du Marsan (Mont-de-Marsan, bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/03ebd538-f9be-4eb5-ab22-2b72a0ea338c', 'bounds': [43.84, -0.55, 43.95, -0.42]},
    {'id': 'na-royan', 'network': 'Royan Atlantique (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/3af621da-a600-4da9-92c4-dfd994b22c31', 'bounds': [45.43, -1.2, 45.87, -0.7]},
    {'id': 'na-bressuirais', 'network': 'CA du Bocage Bressuirais (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/414c049b-323a-4a5c-b484-e3917a62f485', 'bounds': [46.61, -0.92, 47.1, -0.27]},
    {'id': 'ge-le-fil', 'network': 'Le Fil (Syndicat Mixte des transports du Pays du Bassin de Briey)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/3dbac712-11da-4661-b10e-fd8fab435700', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-pays-du-sel-vermois', 'network': 'CC des Pays du Sel et du Vermois (bus)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/ac0e614d-900e-4a68-9af4-e00bc5c92a61', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-le-sit', 'network': 'Le SIT (CC du Bassin de Pompey)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/c9107337-b07c-45cf-8d99-179783c02c4b', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-bus-pont-a-mousson', 'network': 'Le Bus (Pont-à-Mousson)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/f6135ec3-0969-4ba1-bf35-69dfd75799cf', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-sub', 'network': 'SUB (SMT Suburbains de Nancy)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/81deae28-2805-4d89-89e3-458c98eb6c5d', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-linggo-en-ville', 'network': 'Linggo En Ville (PETR du pays de Langres)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/56a0a326-549a-4d50-bfa0-11138946e064', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-riv-connect', 'network': "Riv'Connect (CC Rives de Moselle)", 'url': 'https://www.data.gouv.fr/api/1/datasets/r/2b621a71-38f5-4550-b7c2-0a1a6d8f0b45', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-lulu-en-bus', 'network': 'Lulu en bus (PETR du Pays du Lunevillois)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/ecf92b66-8120-4338-8903-6d2f157afa43', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-forbus', 'network': 'Forbus (Agglomération de Forbach)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/6dd5ba5d-370e-4320-a7b7-8c5bb388d135', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-ritmo', 'network': 'Ritmo (CA de Haguenau)', 'url': 'https://zenbus.net/gtfs/static/download.zip?dataset=haguenau', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-tum', 'network': 'TUM (Commune de Sainte-Ménéhould)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/40c9e092-7447-430b-8dc0-8e646af8a999', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-stan', 'network': 'STAN (Métropole du Grand Nancy)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/6fa33c41-dc16-4328-a010-8ce2fcac10f0', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-cmonbus', 'network': 'Cmonbus (CA de Chaumont)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/930b3420-d1b4-437c-8e93-58865b750d18', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-rezo', 'network': 'REZO (CA du Grand Verdun)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/121181fc-e848-420a-8fda-50ba3201e9fa', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-colibri', 'network': 'Colibri (CC Terres Touloises)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/8cd2d76d-5db3-4b80-8bed-614af4ef3c50', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-sitac', 'network': 'SITAC (CA de Châlons-en-Champagne)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/6c872029-400d-4946-a92c-01a8a13e4dda', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-t-mm', 'network': "T'MM (CC Moselle et Madon)", 'url': 'https://www.data.gouv.fr/api/1/datasets/r/b7c8040c-9018-4323-a87d-d7539d68bd5e', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-isibus', 'network': 'Isibus (CC Sarrebourg Moselle Sud)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/4b966be4-6da0-4920-a55c-5341ec8876e9', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-temo-b', 'network': "Temo'b (SMT Urbains Thionville-Fensch)", 'url': 'https://www.data.gouv.fr/api/1/datasets/r/f30a3b64-a902-4e7e-981c-d1f6caad933a', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-grand-reims-mobilites', 'network': 'Grand Reims Mobilités (CU du Grand Reims)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/2b928243-523d-42c5-8cf3-77176c0247f6', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-mouveo', 'network': 'Mouvéo (CA Epernay Coteaux et Plaine de Champagne)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/92ec059b-baf8-4afe-97fb-7c6ddccb9e86', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-ticea', 'network': 'TICEA (CA de St Dizier, Der et Blaise)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/473e63bc-ff9b-44f7-95c0-e18f1935622c', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-trace', 'network': 'TRACE (Colmar Agglomération)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/6a0c9cc9-d65e-49fc-a3a9-41f3d2e343b5', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-pass-o', 'network': "Pass'O (Ville d'Obernai)", 'url': 'https://www.data.gouv.fr/api/1/datasets/r/16793463-96f4-43d4-86b8-1db036e97cdc', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-imagine', 'network': "Imagine (CA d'Epinal)", 'url': 'https://www.data.gouv.fr/api/1/datasets/r/eef26fe9-7ebd-4ea9-8b16-dcb59b90766e', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-elsa', 'network': 'ELSA (PETR Sélestat Alsace Centrale)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/e8c2e6a9-d7f3-4c42-82c9-f7366dd79023', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-tac', 'network': 'TAC (CA Ardenne Métropole)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/cd55107e-671d-43f9-92bd-2e5360405e30', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-cabus', 'network': 'CABUS (CA Sarreguemines Confluences)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/5ddec6c5-51b5-40ab-8805-9ca2dc5c98ec', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-le-met', 'network': 'Le MET (CA Metz Métropole)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/5ffccf72-4a0e-4330-8155-5b74ae382219', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-transavold', 'network': 'Transavold (CA Saint-Avold Synergie)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/48cab21c-c6a5-4186-a4b5-53d61f03a2b8', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-solea', 'network': 'Soléa (CA Mulhouse Alsace Agglomération)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/4527e0e2-0e5b-4a1b-b250-d5269e0d5819', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-distribus', 'network': 'Distribus (CA Saint-Louis Agglomération)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/e90de03b-0247-444e-8d4d-ca557770b60f', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-tcat', 'network': 'TCAT (CA Troyes Champagne Métropole)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/db6708ac-bfb4-45cf-8c79-a88c3b805bc0', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-sylvia', 'network': 'SYLVIA (CA Saint Dié des Vosges)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/f7a3c744-c717-4ae9-a5f7-b48873a9e82a', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    {'id': 'ge-tub', 'network': 'TUB (CA Bar-le-Duc Sud Meuse)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/46055750-4ab2-46f1-b4cf-83900bc071b8', 'bounds': [47.4, 3.5, 50.2, 8.3]},
    # 24/12/2026 (Laurent : zéro échec non justifié) : l'ancienne adresse pointait vers un jeu de données archivé
    # sur data.gouv.fr depuis le 10/04/2025 (« tables manquantes » à chaque tentative, remonté via
    # carte-transports.html « à surveiller »). Jeu de données actif reconfirmé : « Caen La Mer - Réseau Twisto -
    # GTFS & SIRI » (ressource transport.data.gouv.fr/resources/84255) ; adresse de téléchargement direct ci-dessous.
    {'id': 'twisto-caen', 'network': 'Twisto (Caen la mer)', 'url': 'https://twisto-caen.opendatasoft.com/api/v2/catalog/datasets/fichier-gtfs-du-reseau-twisto/alternative_exports/gtfs_twisto_zip', 'bounds': [46.0, -2.0, 49.5, 2.5]},
    {'id': 'setram-lemans', 'network': 'SETRAM (Le Mans Métropole)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/dee9adc5-044c-4f68-9cd3-eefbdf7a6abd', 'bounds': [46.0, -2.0, 49.5, 2.5]},
    {'id': 'transurbain-evreux', 'network': 'Transurbain (Évreux Portes de Normandie)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/ec78df83-2e60-4284-acc3-86a0baa76bf0', 'bounds': [48.94, 1.04, 49.1, 1.21]},
    {'id': 'choletbus', 'network': 'Choletbus (Cholet Agglomération)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/71e8ee8e-0b55-40a1-a297-21ef89aba4dc', 'bounds': [46.98, -1.05, 47.22, -0.35]},
    {'id': 'dkbus-dunkerque', 'network': 'DK\'Bus (Dunkerque)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/f51fabfb-9d7a-44b7-bd03-d1032337fb80', 'bounds': [50.92, 2.08, 51.1, 2.62]},
    {'id': 'simouv-valenciennes', 'network': 'Transvilles / SIMOUV (Valenciennes)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/982e0826-4118-42d9-9b73-c3d3b455cd4f', 'bounds': [50.22, 3.23, 50.53, 3.71]},
    {'id': 'pastel-saint-quentin', 'network': 'Pastel (Saint-Quentin)', 'dataset': 'bus-pastel-saint-quentin', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/42e3ea9d-251e-47c1-988d-f7227f0e2d0f', 'bounds': [49.8, 3.23, 49.89, 3.35]},
    {'id': 'bibus-brest', 'network': 'Bibus (Brest Métropole)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/583d1419-058b-481b-b378-449cab744c82', 'bounds': [43.0, -5.0, 50.5, 3.5]},
    {'id': 'astuce-rouen', 'network': 'Astuce (Métropole Rouen Normandie)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/c0ebcf01-954a-4d24-b2d8-a00333ffe937', 'bounds': [43.0, -5.0, 50.5, 3.5]},
    {'id': 'izilo-lorient', 'network': 'Izilo (Lorient Agglomération)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/c32dc40b-3538-4796-a6c6-fd239d6c1364', 'bounds': [43.0, -5.0, 50.5, 3.5]},
    {'id': 'tul-laval', 'network': 'TUL (Laval Agglomération)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/bd780aef-b3c5-405a-8450-8365a7a0c315', 'bounds': [43.0, -5.0, 50.5, 3.5]},
    {'id': 'sitac-calais', 'network': 'Sitac (Calais)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/326e6585-9319-4022-88bf-930dd18af464', 'bounds': [43.0, -5.0, 50.5, 3.5]},
    {'id': 'tic-compiegne', 'network': 'TIC (Compiègne)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/3a98dcdb-ca6e-40fc-8da9-09ab7f5661c9', 'bounds': [43.0, -5.0, 50.5, 3.5]},
    {'id': 'mistral-toulon', 'network': 'Réseau Mistral (Toulon)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/b0789d9e-5077-4124-b6b2-773353ada8cf', 'bounds': [43.0, 5.75, 43.25, 6.15]},
    {'id': 'aixenbus-aix', 'network': 'Aix en Bus', 'url': 'https://transport.data.gouv.fr/resources/39603/download', 'bounds': [43.45, 5.35, 43.65, 5.55]},
    {'id': 'tam-montpellier', 'network': 'TaM (Montpellier, urbain et suburbain)', 'url': 'https://gtfsproxy.e-tam.fr/COMMON/GTFS.zip', 'bounds': [43.45, 3.5, 43.95, 4.15]},
    {'id': 'start-thonon', 'network': "Star't Thonon", 'url': 'https://www.data.gouv.fr/api/1/datasets/r/7cbb883b-d0cb-4bc7-b2e0-7537afdbc86e', 'bounds': [46.25, 6.3, 46.45, 6.65]},
    {'id': 'kiceo-vannes', 'network': 'KICEO (Vannes)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/565533c0-64ae-44d6-9dfa-169be5b805c6', 'bounds': [47.49, -2.95, 47.83, -2.53]},
    {'id': 'axeo-saint-brieuc', 'network': "Axéo (Baie d'Armor, Saint-Brieuc)", 'url': 'https://www.data.gouv.fr/api/1/datasets/r/9bccfc79-5d35-4fc3-8296-526b791fc950', 'bounds': [48.31, -3.04, 48.67, -2.63]},
    {'id': 'lia-le-havre', 'network': 'LiA (Le Havre Seine Métropole)', 'url': 'https://www.data.gouv.fr/api/1/datasets/r/2178bfa8-9fe0-4633-8223-8c151728ef28', 'bounds': [49.35, 0.0, 49.7, 0.5]},
    # 24/12/2026 : méthode escargot élargie (AURA et BFC vérifiés complets via recoupement avec le catalogue
    # Mobility Database) — sondage Nouvelle-Aquitaine/PACA. Réseau urbain Cara'bus (Royan Atlantique) : absent
    # jusqu'ici, ressource PAN 82361 valide 24/08/2026->06/07/2027, 100 % de disponibilité constatée.
    {'id': 'carabus-royan', 'network': "Cara'bus (Royan Atlantique)", 'url': 'https://transport.data.gouv.fr/resources/82361/download',
     'bounds': [45.55, -1.15, 45.72, -0.85]},

]
REQUIRED = ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']


def norm(text):
    return unicodedata.normalize('NFKD', text or '').encode('ascii', 'ignore').decode().lower()


def download(url, limit=400 * 1024 * 1024, headers=None):
    # Les serveurs des réseaux coupent parfois la connexion : 3 essais avant d'abandonner.
    last = None
    for attempt in range(3):
        try:
            return _download_once(url, limit, headers)
        except SystemExit:
            raise
        except Exception as exc:
            last = exc
            time.sleep(5 * (attempt + 1))
    raise last


def download_mirror(spec, origin):
    limit = spec.get('download_limit', MAX_OUT)
    try:
        return download(origin, limit, headers=spec.get('headers')), origin
    except OSError:
        if not spec.get('archive_url') or datetime.date.today().strftime('%Y%m%d') > spec['archive_until']:
            raise
        archive = spec['archive_url']
        log('Source indisponible pour %s, copie de validation PAN : %s' % (spec['id'], archive))
        return download(archive, limit), archive


def _download_once(url, limit=400 * 1024 * 1024, headers=None):
    req = urllib.request.Request(url, headers=headers or UA)
    with urllib.request.urlopen(req, timeout=120) as r, tempfile.NamedTemporaryFile(delete=False, suffix='.zip') as tmp:
        # 24/12/2026 : amp-referentiel dépasse la limite (250 Mo) alors que son catalogue PAN annonce ~24,5 Mo —
        # un vrai réseau ne grossit pas d'un facteur 10 du jour au lendemain ; plutôt qu'augmenter encore la
        # limite à l'aveugle (on ne devine jamais une taille), on consigne le Content-Length annoncé par le
        # serveur et le nombre d'octets réellement lus avant l'abandon, pour corriger en connaissance de cause.
        content_length = r.headers.get('Content-Length')
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            tmp.write(chunk)
            if tmp.tell() > limit:
                raise SystemExit('Archive trop volumineuse : %s (Content-Length annoncé : %s ; %d octets lus avant abandon, limite %d)' % (url, content_length, tmp.tell(), limit))
        return tmp.name


def current_dataset_zip(slug, fallback):
    """Adresse de l'archive GTFS la plus récente d'un jeu data.gouv.fr ; repli sur l'adresse stable fournie."""
    try:
        api = 'https://www.data.gouv.fr/api/1/datasets/%s/' % slug
        with urllib.request.urlopen(urllib.request.Request(api, headers=UA), timeout=90) as r:
            meta = json.load(r)
        def gtfs_priority(x):
            fmt = str(x.get('format') or '').strip().lower()
            label = ' '.join(str(x.get(k) or '') for k in ('title', 'url')).lower()
            if 'netex' in label or 'netex' in fmt or fmt in ('gtfs-rt', 'gtfsrt'):
                return 0
            if fmt == 'gtfs':
                return 2
            if fmt in ('zip', '') and 'gtfs' in label and 'gtfs-rt' not in label and 'gtfsrt' not in label:
                return 1
            return 0

        res = [x for x in meta.get('resources', []) if gtfs_priority(x) and x.get('url')]
        res.sort(key=lambda x: (gtfs_priority(x), str(x.get('last_modified') or '')), reverse=True)
        if res and res[0].get('url'):
            return res[0]['url']
    except Exception:
        pass
    return fallback


def find_oura_aggregate():
    api = 'https://www.data.gouv.fr/api/1/datasets/agregat-oura/'
    with urllib.request.urlopen(urllib.request.Request(api, headers=UA), timeout=40) as r:
        data = json.load(r)
    res = [x for x in data.get('resources', []) if 'gtfs' in (x.get('format') or '').lower() and (x.get('url') or '').startswith('https://')]
    if not res:
        raise SystemExit('Aucune ressource GTFS dans l’agrégat Oùra')
    best = max(res, key=lambda x: x.get('last_modified') or '')
    return best['url'], best.get('last_modified')


def read_table(z, name):
    if name not in z.namelist():
        return None, []
    with z.open(name) as s:
        reader = csv.DictReader(io.TextIOWrapper(s, encoding='utf-8-sig', newline=''))
        return reader.fieldnames, list(reader)


def read_table_filtered(z, name, garder):
    """Comme read_table, mais ne garde en mémoire que les lignes qui passent garder(ligne) : la liste
    complète du fichier n'est jamais matérialisée. Utile pour stop_times.txt d'un flux national
    volumineux (ex. l'horaire suisse entier pour n'en extraire que TPG) : sans ça, tout le fichier
    (des dizaines de millions de lignes en objets Python) peut dépasser la RAM du runner CI et faire
    annuler l'étape ("operation was canceled", constaté le 29/11/2026 sur tpg-geneve, 290 Mo compressés)."""
    if name not in z.namelist():
        return None, []
    with z.open(name) as s:
        reader = csv.DictReader(io.TextIOWrapper(s, encoding='utf-8-sig', newline=''))
        return reader.fieldnames, [r for r in reader if garder(r)]


def write_table(out, name, fields, rows):
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=fields, lineterminator='\n', extrasaction='ignore')
    w.writeheader()
    w.writerows(rows)
    out.writestr(name, buf.getvalue())


def count_rows(z, name):
    """Nombre de lignes d'une table, lue en flux. validate() s'applique aussi à l'archive source complète :
    charger tout stop_times.txt de l'horaire suisse saturait la mémoire du runner CI (29/11/2026)."""
    with z.open(name) as s:
        reader = csv.reader(io.TextIOWrapper(s, encoding='utf-8-sig', newline=''))
        next(reader, None)
        return sum(1 for row in reader if row)


def courchevel_calendar(z):
    """Borne le GTFS de l'hiver 2026–2027 aux dates par ligne publiées par la mairie."""
    # https://www.mairie-courchevel.com/fr/services-et-infos-pratiques/transports-stationnement/transport-urbain-par-cable.html
    season = {
        'RM1': ('20261204', '20270411'),  # Le Praz
        'RM2': ('20261205', '20270411'),  # Les Grangettes
        'RM3': ('20261212', '20270404'),  # Jardin Alpin
    }
    trip_fields, trips = read_table(z, 'trips.txt')
    calendar_fields, calendars = read_table(z, 'calendar.txt')
    exception_fields, exceptions = read_table(z, 'calendar_dates.txt')
    by_service = {row['service_id']: row for row in calendars}
    corrected, copied_exceptions = {}, []
    for trip in trips:
        source_id = trip['service_id']
        route_id = trip['route_id']
        source = by_service.get(source_id)
        if route_id not in season or not source:
            continue
        start, end = season[route_id]
        if source['start_date'] > end or source['end_date'] < start:
            continue
        service_id = f'{source_id}-{route_id}-hiver-2026'
        if service_id not in corrected:
            corrected[service_id] = dict(source, service_id=service_id,
                                         start_date=max(start, source['start_date']),
                                         end_date=min(end, source['end_date']))
            copied_exceptions.extend(dict(row, service_id=service_id) for row in exceptions
                                     if row['service_id'] == source_id and start <= row['date'] <= end)
        trip['service_id'] = service_id
    if not corrected:
        return None
    used = {trip['service_id'] for trip in trips}
    output = io.BytesIO()
    replacements = {'trips.txt': (trip_fields, trips),
                    'calendar.txt': (calendar_fields, [row for row in calendars if row['service_id'] in used]
                                     + list(corrected.values()))}
    if exception_fields:
        replacements['calendar_dates.txt'] = (exception_fields,
            [row for row in exceptions if row['service_id'] in used] + copied_exceptions)
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for entry in z.infolist():
            name = entry.filename
            if name in replacements:
                write_table(archive, copy(entry), *replacements[name])
            else:
                archive.writestr(copy(entry), z.read(entry))
    return output.getvalue()


def validate(z):
    names = set(z.namelist())
    missing = [t for t in REQUIRED if t not in names]
    if missing:
        raise ValueError('tables manquantes : ' + ', '.join(missing))
    if not ({'calendar.txt', 'calendar_dates.txt'} & names):
        raise ValueError('calendrier absent')
    trips = count_rows(z, 'trips.txt')
    times = count_rows(z, 'stop_times.txt')
    if not trips or not times:
        raise ValueError('aucune course')
    return trips, times


def valmobus_source(path, origin):
    """Use the verified partial winter timetable only for an empty Zenbus feed."""
    if datetime.date.today() > datetime.date(2027, 4, 10):
        return origin
    with zipfile.ZipFile(path) as archive:
        if 'trips.txt' not in archive.namelist() or count_rows(archive, 'trips.txt'):
            return origin
    from runpy import run_path
    winter = run_path(os.path.join(os.path.dirname(__file__), 'valmobus_hiver.py'))
    data = winter['build']()
    with zipfile.ZipFile(io.BytesIO(data)) as check:
        validate(check)
    with open(path, 'wb') as target:
        target.write(data)
    log('Valmobus : Zenbus vide, extrait partiel de la grille hiver 2026–2027')
    return winter['SOURCE']


def agencies_report(z):
    _, agencies = read_table(z, 'agency.txt')
    _, routes = read_table(z, 'routes.txt')
    count = {}
    for r in routes:
        count[r.get('agency_id') or ''] = count.get(r.get('agency_id') or '', 0) + 1
    return [{'agency_id': a.get('agency_id'), 'agency_name': a.get('agency_name'), 'routes': count.get(a.get('agency_id') or '', 0)} for a in agencies]


def active_services(z, service_ids, days):
    """Services parmi service_ids qui circulent entre hier (courses de nuit) et les `days` prochains jours.
    Les deux calendriers sont filtrés en flux : celui d'un flux national ne tient pas en mémoire."""
    today = datetime.date.today()
    window = {(today + datetime.timedelta(d)).strftime('%Y%m%d'): (today + datetime.timedelta(d)).strftime('%A').lower()
              for d in range(-1, days)}
    _, exceptions = read_table_filtered(z, 'calendar_dates.txt',
                                        lambda r: r['service_id'] in service_ids and r['date'] in window)
    active = {r['service_id'] for r in exceptions if r['exception_type'] == '1'}
    removed = {(r['service_id'], r['date']) for r in exceptions if r['exception_type'] == '2'}
    _, calendar = read_table_filtered(z, 'calendar.txt', lambda r: r['service_id'] in service_ids)
    for c in calendar:
        if any(c['start_date'] <= d <= c['end_date'] and c.get(day) == '1' and (c['service_id'], d) not in removed
               for d, day in window.items()):
            active.add(c['service_id'])
    return active


def flag_stops_as_regular(z, route_names):
    """Sur les lignes nommées, remplace le code 3 (signe au conducteur) par 0 ; le reste est recopié."""
    route_ids = {r['route_id'] for r in read_table(z, 'routes.txt')[1] if r.get('route_short_name') in route_names}
    trip_ids = {t['trip_id'] for t in read_table(z, 'trips.txt')[1] if t['route_id'] in route_ids}
    fields, times = read_table(z, 'stop_times.txt')
    for row in times:
        if row['trip_id'] in trip_ids:
            for key in ('pickup_type', 'drop_off_type'):
                if row.get(key) == '3':
                    row[key] = '0'
    text = io.StringIO()
    writer = csv.DictWriter(text, fields, lineterminator='\n')
    writer.writeheader()
    writer.writerows(times)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as out:
        for name in z.namelist():
            out.writestr(name, text.getvalue() if name == 'stop_times.txt' else z.read(name))
    return buf.getvalue()


def extract_fitting(z, spec):
    """extract() ou filter_by_bounds(), en raccourcissant l'horizon (horizon_steps) tant que le résultat est
    trop volumineux."""
    reduce = extract if spec.get('pattern') else filter_by_bounds
    result = (None, 'aucun horizon à essayer')
    for days in spec.get('horizon_steps') or [spec.get('horizon_days')]:
        result = reduce(z, {**spec, 'horizon_days': days})
        if result[0] is not None:
            if days:
                result[1]['horizon_days'] = days
            return result
        if 'trop volumineux' not in result[1]:
            break
    return result


FERIES_FIXES = ('0101', '0501', '0508', '0714', '0815', '1101', '1111', '1225')


def jour_reconduit(jour):
    """Jour de l'année précédente qui sert de modèle : même jour de semaine (52 semaines avant) ; un jour
    férié fixe reprend le même férié, et un jour ordinaire n'imite jamais un férié."""
    if jour.strftime('%m%d') in FERIES_FIXES:
        return jour.replace(year=jour.year - 1)
    modele = jour - datetime.timedelta(days=364)
    return modele - datetime.timedelta(days=7) if modele.strftime('%m%d') in FERIES_FIXES else modele


def reconduire(data, jours, aujourd_hui=None, semaine_type=None):
    """Complète un flux dont le calendrier s'arrête bientôt : courses copiées et marquées « (horaires AAAA) »,
    uniquement pour les dates que le producteur n'a pas encore publiées."""
    aujourd_hui = aujourd_hui or datetime.date.today()
    lire_date = lambda t: datetime.datetime.strptime(t, '%Y%m%d').date()
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        actifs = {}
        _, semaines = read_table(z, 'calendar.txt')
        for r in semaines:
            jour, fin = lire_date(r['start_date']), lire_date(r['end_date'])
            while jour <= fin:
                if r[('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')[jour.weekday()]] == '1':
                    actifs.setdefault(jour, set()).add(r['service_id'])
                jour += datetime.timedelta(days=1)
        cf, exceptions = read_table(z, 'calendar_dates.txt')
        for r in exceptions:
            s = actifs.setdefault(lire_date(r['date']), set())
            s.add(r['service_id']) if r['exception_type'] == '1' else s.discard(r['service_id'])
        publies = [d for d, s in actifs.items() if s]
        if not publies:
            return data
        dernier, ajouts = max(publies), {}
        jour = max(dernier + datetime.timedelta(days=1), aujourd_hui)
        while jour <= aujourd_hui + datetime.timedelta(days=jours):
            modele = jour_reconduit(jour)
            # 30/12/2026 : flux qui ne remonte pas jusqu'au même jour de l'année passée (Annonay, Montluçon) :
            # même jour d'une semaine ordinaire récente, jamais pour un jour férié (1er janvier, lundi de Pâques).
            if (semaine_type and modele < min(publies) and jour.strftime('%m%d') not in FERIES_FIXES
                    and jour.strftime('%Y%m%d') != '20270329'):
                modele = lire_date(semaine_type) + datetime.timedelta(days=jour.weekday())
            if actifs.get(modele):
                ajouts[jour] = (modele.year, actifs[modele])
            jour += datetime.timedelta(days=1)
        if not ajouts:
            return data
        tf, trips = read_table(z, 'trips.txt')
        sf, times = read_table(z, 'stop_times.txt')
        utiles = {(an, s) for an, services in ajouts.values() for s in services}
        nouveaux = {}
        for an, service in sorted(utiles):
            for t in trips:
                if t['service_id'] == service:
                    nouveaux.setdefault(t['trip_id'], []).append(('R%d_' % an, an, t))
        tf = list(tf) + [c for c in ('trip_headsign',) if c not in tf]
        copies = [{**t, 'trip_id': p + t['trip_id'], 'service_id': p + t['service_id'],
                   'trip_headsign': ('%s (horaires %d)' % (t.get('trip_headsign') or '', an)).strip()}
                  for liste in nouveaux.values() for p, an, t in liste]
        passages = [{**r, 'trip_id': p + r['trip_id']} for r in times for p, _, _ in nouveaux.get(r['trip_id'], [])]
        dates = [{'service_id': 'R%d_%s' % (an, s), 'date': jour.strftime('%Y%m%d'), 'exception_type': '1'}
                 for jour, (an, services) in sorted(ajouts.items()) for s in sorted(services)]
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as out:
            for nom in z.namelist():
                if nom not in ('trips.txt', 'stop_times.txt', 'calendar_dates.txt'):
                    out.writestr(nom, z.read(nom))
            write_table(out, 'trips.txt', tf, trips + copies)
            write_table(out, 'stop_times.txt', sf, times + passages)
            write_table(out, 'calendar_dates.txt', cf or ['service_id', 'date', 'exception_type'], exceptions + dates)
    return buf.getvalue()


def extraire_reseau(agregat, spec, hors_ligne=False):
    """Flux propre du réseau quand il en a un (année entière), sinon l'agrégat régional."""
    if spec.get('source_url') and not hors_ligne:
        try:
            chemin = download(spec['source_url'], MAX_FILE)
            try:
                with zipfile.ZipFile(chemin) as z:
                    data, info = extract(z, {**spec, 'pattern': '.'})
            finally:
                os.remove(chemin)
            if data is not None:
                return (reconduire(data, spec['reconduire'], semaine_type=spec.get('semaine_type')) if spec.get('reconduire') else data), info
            log('flux propre %s inutilisable : %s' % (spec['id'], info))
        except Exception as e:
            log('flux propre %s indisponible : %s' % (spec['id'], e))
    return extract(agregat, spec)


def extract(z, spec):
    pat = re.compile(spec['pattern'])
    afields, agencies = read_table(z, 'agency.txt')
    keep_ag = [a for a in agencies if pat.search(norm(a.get('agency_name'))) or pat.search(norm(a.get('agency_id')))]
    if not keep_ag:
        # 24/12/2026 : diagnostic pour "aucune agence correspondante" (ex. cars-region-express dans l'agrégat
        # Oùra) — on ne devine jamais le nouveau nom d'agence, mais on le consigne dans le journal de build pour
        # pouvoir corriger le motif en connaissance de cause au lieu de supposer.
        noms = ', '.join(sorted({(a.get('agency_name') or '?') for a in agencies})) or '(agency.txt vide ou absent)'
        return None, 'aucune agence correspondante (motif %r ; agences présentes : %s)' % (spec['pattern'], noms[:500])
    ag_ids = {a.get('agency_id') or '' for a in keep_ag}
    single = len(agencies) == 1
    rfields, routes = read_table_filtered(z, 'routes.txt', lambda r: (r.get('agency_id') or '') in ag_ids or (single and not r.get('agency_id')))
    if spec.get('route_ids'):
        routes = [r for r in routes if r['route_id'] in spec['route_ids']]
    route_ids = {r['route_id'] for r in routes}
    tfields, trips = read_table_filtered(z, 'trips.txt', lambda t: t['route_id'] in route_ids)
    if spec.get('trip_short_names'):
        trips = [t for t in trips if t.get('trip_short_name') in spec['trip_short_names']]
    if spec.get('horizon_days'):
        actifs = active_services(z, {t['service_id'] for t in trips}, int(spec['horizon_days']))
        trips = [t for t in trips if t['service_id'] in actifs]
    trip_ids = {t['trip_id'] for t in trips}
    service_ids = {t['service_id'] for t in trips}
    # stop_times.txt : de loin la plus grosse table d'un flux national (une ligne par passage à un
    # arrêt) — filtrage en flux indispensable ici, voir read_table_filtered().
    stfields, times = read_table_filtered(z, 'stop_times.txt', lambda t: t['trip_id'] in trip_ids)
    if spec.get('stop_access'):
        direction_by_trip = {t['trip_id']: t['direction_id'] for t in trips}
        for row in times:
            quay = row['stop_id'].rsplit(':', 1)[-1]
            access = spec['stop_access'].get(direction_by_trip[row['trip_id']], {})
            excluded = quay.startswith(spec.get('excluded_stops', ()))
            if excluded or quay.startswith(access.get('no_pickup', ())):
                row['pickup_type'] = '1'
            if excluded or quay.startswith(access.get('no_drop_off', ())):
                row['drop_off_type'] = '1'
    if spec.get('booking_required'):
        stfields = list(stfields) + [c for c in ('pickup_type',) if c not in stfields]
        for row in times:
            if (row.get('pickup_type') or '0') == '0':
                row['pickup_type'] = '2'
    stop_ids = {t['stop_id'] for t in times}
    sfields, stops = read_table(z, 'stops.txt')
    parents = {s.get('parent_station') for s in stops if s['stop_id'] in stop_ids and s.get('parent_station')}
    stops = [s for s in stops if s['stop_id'] in stop_ids or s['stop_id'] in parents]
    if not trips or not times:
        return None, 'agence trouvée mais aucune course'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as out:
        write_table(out, 'agency.txt', afields, keep_ag)
        write_table(out, 'routes.txt', rfields, routes)
        write_table(out, 'trips.txt', tfields, trips)
        write_table(out, 'stop_times.txt', stfields, times)
        write_table(out, 'stops.txt', sfields, stops)
        # calendar_dates.txt peut être, lui aussi, une des plus grosses tables d'un flux national (une
        # ligne par exception de service x jour, pour TOUTES les agences du pays) : filtrage en flux
        # indispensable ici, pour la même raison que stop_times.txt ci-dessus (constaté le 29/11/2026 sur
        # tpg-geneve : l'étape était encore annulée après le premier correctif, qui ne couvrait pas
        # calendar_dates.txt — deuxième table bien plus grosse que prévu sur ce flux-ci).
        for cal in ('calendar.txt', 'calendar_dates.txt'):
            f, rows = read_table_filtered(z, cal, lambda r: r['service_id'] in service_ids)
            if cal == 'calendar_dates.txt' and spec.get('excluded_service_periods'):
                excluded = set()
                for first, last in spec['excluded_service_periods']:
                    day = datetime.date.fromisoformat(first)
                    end = datetime.date.fromisoformat(last)
                    while day <= end:
                        excluded.add(day.strftime('%Y%m%d'))
                        day += datetime.timedelta(days=1)
                f = f or ['service_id', 'date', 'exception_type']
                rows = [row for row in rows if row['date'] not in excluded]
                rows.extend({'service_id': service, 'date': day, 'exception_type': '2'}
                            for service in sorted(service_ids) for day in sorted(excluded))
            if f:
                write_table(out, cal, f, rows)
        f, rows = read_table(z, 'feed_info.txt')
        if f:
            write_table(out, 'feed_info.txt', f, rows)
        # Tarifs officiels du producteur, limités aux lignes/agences extraites.
        ff, fares = read_table(z, 'fare_attributes.txt')
        rf, rules = read_table(z, 'fare_rules.txt')
        if ff:
            if rf:
                rules = [r for r in rules if not r.get('route_id') or r['route_id'] in route_ids]
                fare_ids = {r['fare_id'] for r in rules}
                fares = [x for x in fares if x['fare_id'] in fare_ids or (x.get('agency_id') or '') in ag_ids]
                write_table(out, 'fare_rules.txt', rf, rules)
            else:
                fares = [x for x in fares if (x.get('agency_id') or '') in ag_ids or len(fares) == 1]
            write_table(out, 'fare_attributes.txt', ff, fares)
    data = buf.getvalue()
    if len(data) > spec.get('max_out', MAX_OUT):
        return None, 'extrait trop volumineux (%d octets)' % len(data)
    with zipfile.ZipFile(io.BytesIO(data)) as result:
        largest = max(i.file_size for i in result.infolist())
    if spec.get('horizon_steps') and largest > MAX_FILE:
        return None, 'extrait trop volumineux une fois décompressé (%d octets)' % largest
    return data, {'agencies': [a.get('agency_name') for a in keep_ag], 'routes': len(routes), 'trips': len(trips), 'stops': len(stops), 'fares': bool(ff)}


def trips_active_within(z, days):
    """Identifiants des courses dont le service circule au moins un jour dans les `days` prochains jours."""
    today = datetime.date.today()
    window = {(today + datetime.timedelta(d)).strftime('%Y%m%d') for d in range(days)}
    weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    active = set()
    _, cal = read_table(z, 'calendar.txt')
    for c in cal:
        for d in window:
            if c['start_date'] <= d <= c['end_date']:
                dt = datetime.datetime.strptime(d, '%Y%m%d')
                if c.get(weekdays[dt.weekday()]) == '1':
                    active.add(c['service_id'])
                    break
    _, cd = read_table(z, 'calendar_dates.txt')
    removed = {}
    for r in cd:
        if r['date'] in window:
            if r['exception_type'] == '1':
                active.add(r['service_id'])
    _, trips = read_table(z, 'trips.txt')
    return {t['trip_id'] for t in trips if t['service_id'] in active}


def filter_by_bounds(z, spec):
    """Réduit un flux GTFS mono-opérateur à une zone géographique (bbox sur les arrêts), pour les flux
    trop volumineux pour être recopiés tels quels (ex. TCL). Contrairement à extract(), le filtre
    sélectionne d'abord les arrêts dans la bbox, puis ne garde que les courses passant par au moins deux
    d'entre eux (un seul arrêt dans la zone ne permet aucun trajet local). Les arrêts hors zone de ces
    courses sont retirés : le flux produit ne couvre que des trajets internes à la bbox, jamais un
    trajet qui en sortirait silencieusement sans l'indiquer. L'option keep_complete_trips conserve
    la séquence entière des courses sélectionnées pour un extrait interrégional."""
    lat_min, lon_min, lat_max, lon_max = spec['bounds']
    sfields, stops = read_table(z, 'stops.txt')
    if not stops:
        return None, 'aucun arrêt dans le flux source'

    def in_bounds(s):
        try:
            lat, lon = float(s.get('stop_lat') or 'nan'), float(s.get('stop_lon') or 'nan')
        except ValueError:
            return False
        return lat_min <= lat <= lat_max and lon_min <= lon <= lon_max
    in_zone = {s['stop_id'] for s in stops if in_bounds(s)}
    if not in_zone:
        return None, 'aucun arrêt dans la zone géographique'
    active_trips = trips_active_within(z, int(spec['horizon_days'])) if spec.get('horizon_days') else None
    keep_complete_trips = spec.get('keep_complete_trips')
    stfields, times = read_table_filtered(z, 'stop_times.txt', lambda row:
        (active_trips is None or row['trip_id'] in active_trips)
        and (keep_complete_trips or row['stop_id'] in in_zone))
    by_trip = {}
    for t in times:
        by_trip.setdefault(t['trip_id'], []).append(t)
    kept_trip_ids, times = set(), []
    for trip_id, rows in by_trip.items():
        local = [r for r in rows if r['stop_id'] in in_zone]
        if len(local) < 2:
            continue
        kept_trip_ids.add(trip_id)
        times.extend(rows if spec.get('keep_complete_trips') else local)
    if not kept_trip_ids:
        return None, 'aucune course avec au moins deux arrêts dans la zone'
    stop_ids = {t['stop_id'] for t in times}
    parents = {s.get('parent_station') for s in stops if s['stop_id'] in stop_ids and s.get('parent_station')}
    stops = [s for s in stops if s['stop_id'] in stop_ids or s['stop_id'] in parents]
    tfields, trips = read_table(z, 'trips.txt')
    trips = [t for t in trips if t['trip_id'] in kept_trip_ids]
    if spec.get('keep_complete_trips') and 'shape_id' in tfields:
        trips = [{**t, 'shape_id': ''} for t in trips]
    route_ids = {t['route_id'] for t in trips}
    service_ids = {t['service_id'] for t in trips}
    rfields, routes = read_table(z, 'routes.txt')
    routes = [r for r in routes if r['route_id'] in route_ids]
    ag_ids = {r.get('agency_id') or '' for r in routes}
    afields, agencies = read_table(z, 'agency.txt')
    keep_ag = [a for a in agencies if (a.get('agency_id') or '') in ag_ids or len(agencies) == 1]
    trip_names = {t['trip_id']: t['trip_id'] for t in trips}
    if spec.get('compact_ids'):
        # Identifiants de courses très longs (jusqu'à la moitié de stop_times.txt) : numéros courts préfixés,
        # mêmes courses et mêmes horaires, pour rester sous les 64 Mo décompressés acceptés par le chargeur.
        trip_names = {t['trip_id']: '%s%d' % (spec['compact_ids'], i) for i, t in enumerate(trips, 1)}
        trips = [{**t, 'trip_id': trip_names[t['trip_id']]} for t in trips]
        times = [r for r in times if r['trip_id'] in trip_names]
        for r in times:
            r['trip_id'] = trip_names[r['trip_id']]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as out:
        write_table(out, 'agency.txt', afields, keep_ag)
        write_table(out, 'routes.txt', rfields, routes)
        dropped = tuple(spec.get('drop_trip_columns') or ())  # colonnes jamais lues par les moteurs
        write_table(out, 'trips.txt', [c for c in tfields if not (dropped and c.startswith(dropped))], trips)
        if spec.get('slim'):
            # Colonnes facultatives vides ou à leur valeur par défaut : retirées pour alléger le flux.
            defaults = {'pickup_type': {'', '0'}, 'drop_off_type': {'', '0'}, 'timepoint': {'', '1'},
                        'stop_headsign': {''}}
            drop = {c for c, ok in defaults.items() if c in stfields and all((r.get(c) or '') in ok for r in times)}
            drop.add('shape_dist_traveled')  # jamais lue par les moteurs, souvent la colonne la plus lourde
            stfields = [c for c in stfields if c not in drop]
        write_table(out, 'stop_times.txt', stfields, times)
        write_table(out, 'stops.txt', sfields, stops)
        for cal in ('calendar.txt', 'calendar_dates.txt'):
            f, rows = read_table(z, cal)
            if f:
                write_table(out, cal, f, [r for r in rows if r['service_id'] in service_ids])
        f, rows = read_table(z, 'feed_info.txt')
        if f:
            write_table(out, 'feed_info.txt', f, rows)
        if spec.get('keep_transfers'):
            f, rows = read_table(z, 'transfers.txt')
            if f:
                kept_stops = {s['stop_id'] for s in stops}
                kept = []
                for r in rows:
                    if r.get('from_stop_id') not in kept_stops or r.get('to_stop_id') not in kept_stops:
                        continue
                    if any(r.get(k) and r[k] not in route_ids for k in ('from_route_id', 'to_route_id')):
                        continue
                    if any(r.get(k) and r[k] not in trip_names for k in ('from_trip_id', 'to_trip_id')):
                        continue
                    kept.append({**r, **{k: trip_names[r[k]] for k in ('from_trip_id', 'to_trip_id') if r.get(k)}})
                write_table(out, 'transfers.txt', f, kept)
        # Tarifs officiels du producteur, limités aux lignes retenues dans la zone. Contrairement à
        # extract() (filtrage par agence, où un repli par agency_id est sûr), ici une ligne écartée par la
        # bbox peut partager son agence avec une ligne gardée : pas de repli par agence, seul fare_rules
        # (par route_id) ou, à défaut, la cardinalité 1 décide — pour ne jamais faire fuiter un tarif
        # d'une ligne hors zone.
        ff, fares = read_table(z, 'fare_attributes.txt')
        rf, rules = read_table(z, 'fare_rules.txt')
        if ff:
            if rf:
                rules = [r for r in rules if not r.get('route_id') or r['route_id'] in route_ids]
                fare_ids = {r['fare_id'] for r in rules}
                fares = [x for x in fares if x['fare_id'] in fare_ids]
                write_table(out, 'fare_rules.txt', rf, rules)
            else:
                fares = fares if len(fares) == 1 else []
            write_table(out, 'fare_attributes.txt', ff, fares)
    data = buf.getvalue()
    if len(data) > spec.get('max_out', MAX_OUT):
        return None, 'extrait géographique trop volumineux (%d octets) : réduire la bbox' % len(data)
    if spec.get('horizon_steps'):
        with zipfile.ZipFile(io.BytesIO(data)) as result:
            largest = max(i.file_size for i in result.infolist())
        if largest > spec.get('max_file', MAX_FILE):
            return None, 'extrait trop volumineux une fois décompressé (%d octets)' % largest
    return data, {'routes': len(routes), 'trips': len(trips), 'stops': len(stops), 'fares': bool(ff), 'bounds': spec['bounds']}


# 29/11/2026 : plusieurs runs CI ont été annulés ("operation was canceled" / "runner has received a
# shutdown signal") sans qu'aucune sortie du script n'apparaisse dans les logs — impossible de savoir
# sur quelle étape ça coinçait. Le script ne faisait qu'un seul print(), tout à la fin. On journalise
# maintenant chaque étape (avec flush=True : stdout n'est pas un terminal en CI, donc bufferisé par
# défaut) pour voir la prochaine fois où ça bloque, le cas échéant.
def log(msg):
    print('[%s] %s' % (datetime.datetime.now(datetime.timezone.utc).strftime('%H:%M:%S'), msg), flush=True)


def keep_external_entries(out, manifest):
    """Garde dans le manifeste les archives présentes dans `out` mais construites ailleurs (réseaux nationaux
    ajoutés depuis une autre branche) : sans cela la carte et l'application perdraient leur nom et leur taille.
    Une entrée dont le fichier n'existe pas, ou gérée par ce script, n'est pas reprise."""
    path = os.path.join(out, 'manifest.json')
    if not os.path.exists(path):
        return
    with open(path, encoding='utf-8') as f:
        previous = json.load(f).get('networks', {})
    managed = {spec['id'] for specs in (EXTRACT, MIRROR, FILTERED_MIRROR) for spec in specs}
    files = {n['file'] for n in manifest['networks'].values()}
    for key, entry in previous.items():
        name = entry.get('file') or ''
        target = os.path.join(out, os.path.basename(name))
        if key in managed or key in manifest['networks'] or name in files or not name or not os.path.isfile(target):
            continue
        with open(target, 'rb') as f:
            data = f.read()
        manifest['networks'][key] = {**entry, 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}


def refresh_atoumod(out, manifest):
    """Actualise les réseaux Atoumod existants depuis un téléchargement partagé."""
    path = os.path.join(out, 'manifest.json')
    if not os.path.isfile(path):
        return
    with open(path, encoding='utf-8') as f:
        previous = json.load(f).get('networks', {})
    entries = [(key, entry) for key, entry in previous.items()
               if key.startswith('atoumod-') and entry.get('agencies') and entry.get('origin')]
    if not entries:
        return
    p = None
    try:
        origin = current_dataset_zip('base-de-donnees-multimodale-des-reseaux-de-transport-public-normands',
                                     entries[0][1]['origin'])
        p = download(origin, 400 * 1024 * 1024)
        with zipfile.ZipFile(p) as z:
            validate(z)
            for key, entry in entries:
                try:
                    pattern = '^(?:' + '|'.join(re.escape(norm(a)) for a in entry['agencies']) + ')$'
                    spec = {'id': key, 'pattern': pattern, 'bounds': entry['bounds'],
                            'horizon_steps': [None, 60, 45, 30, 21, 14, 7]}
                    data, info = extract_fitting(z, spec)
                    if data is None:
                        raise ValueError(info)
                    with zipfile.ZipFile(io.BytesIO(data)) as check:
                        validate(check)
                        _, trips = read_table(check, 'trips.txt')
                        if not active_services(check, {t['service_id'] for t in trips}, 30):
                            raise ValueError('aucune course active dans les 30 prochains jours')
                    name = key + '.zip'
                    target = os.path.join(out, name)
                    with tempfile.NamedTemporaryFile(dir=out, delete=False) as tmp:
                        tmp.write(data)
                        tmp_path = tmp.name
                    try:
                        os.replace(tmp_path, target)
                    finally:
                        if os.path.exists(tmp_path):
                            os.remove(tmp_path)
                    manifest['networks'][key] = {**entry, **info, 'file': name, 'origin': origin,
                                                  'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
                except Exception as exc:
                    manifest['errors'][key] = 'Atoumod : %s' % exc
                finally:
                    gc.collect()
    except Exception as exc:
        for key, _ in entries:
            manifest['errors'][key] = 'Atoumod : %s' % exc
    finally:
        if p and os.path.exists(p):
            os.remove(p)


def available_mirror_specs():
    """All independently refreshable official GTFS mirrors, including filtered feeds."""
    return MIRROR + FILTERED_MIRROR


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--aggregate', help='archive Oùra déjà téléchargée (tests)')
    ap.add_argument('--out', default='data/gtfs')
    ap.add_argument('--offline', action='store_true', help='ne pas télécharger les flux propres (tests)')
    ap.add_argument('--courchevel-only', action='store_true', help='actualiser uniquement le GTFS câble Courchevel')
    mirror_ids = sorted(s['id'] for s in available_mirror_specs())
    ap.add_argument('--network', choices=mirror_ids, help='actualiser un seul miroir GTFS officiel, simple ou filtré')
    ap.add_argument('--networks', nargs='+', choices=mirror_ids, help='actualiser un lot de miroirs GTFS officiels, simples ou filtrés')
    args = ap.parse_args()
    if args.networks:
        if args.network or args.courchevel_only or args.offline or args.aggregate:
            ap.error('--networks incompatible avec les autres modes de sélection')
        import subprocess
        failures = []
        for network in dict.fromkeys(args.networks):
            log('actualisation ciblée : ' + network)
            result = subprocess.run([sys.executable, os.path.abspath(__file__), '--out', args.out, '--network', network], check=False)
            if result.returncode:
                failures.append(network)
        if failures:
            raise SystemExit('Échecs du lot : ' + ', '.join(failures))
        return
    if args.network and (args.courchevel_only or args.offline or args.aggregate):
        ap.error('--network incompatible avec --courchevel-only, --offline et --aggregate')
    os.makedirs(args.out, exist_ok=True)
    if args.courchevel_only or args.network:
        network = 'courchevel-cable' if args.courchevel_only else args.network
        spec = next(s for s in available_mirror_specs() if s['id'] == network)
        filtered_mirror = any(s['id'] == network for s in FILTERED_MIRROR)
        manifest_path = os.path.join(args.out, 'manifest.json')
        with open(manifest_path, encoding='utf-8') as f:
            manifest = json.load(f)
        origin = current_dataset_zip(spec['dataset'], spec['url']) if spec.get('dataset') else spec['url']
        p, origin = download_mirror(spec, origin) if spec.get("archive_url") else (download(origin, spec.get('download_limit', MAX_OUT)), origin)
        try:
            data = None
            if network == 'valmobus-valmorel':
                origin = valmobus_source(p, origin)
            with zipfile.ZipFile(p) as z:
                if filtered_mirror:
                    data, info = extract_fitting(z, spec)
                    if data is None:
                        raise ValueError('aucun trajet conservé par le filtre officiel : ' + str(info))
                    with zipfile.ZipFile(io.BytesIO(data)) as filtered:
                        trips, times = validate(filtered)
                        _, stops = read_table(filtered, 'stops.txt')
                else:
                    trips, times = validate(z)
                    if network == 'courchevel-cable' and ('frequencies.txt' not in z.namelist() or not count_rows(z, 'frequencies.txt')):
                        raise ValueError('fréquences Courchevel absentes')
                    _, stops = read_table(z, 'stops.txt')
                south, west, north, east = spec['bounds']
                for stop in stops:
                    if not (south <= float(stop['stop_lat']) <= north and west <= float(stop['stop_lon']) <= east):
                        raise ValueError('arrêt hors périmètre : %s (%s,%s) — emprise %s' % (stop['stop_id'], stop['stop_lat'], stop['stop_lon'], spec['bounds']))
                if network == 'courchevel-cable':
                    data = courchevel_calendar(z)
            if data is None:
                with open(p, 'rb') as f:
                    data = f.read()
            data = vers_heure_paris(data)
            name = spec['id'] + '.zip'
            with open(os.path.join(args.out, name + '.tmp'), 'wb') as f:
                f.write(data)
            os.replace(os.path.join(args.out, name + '.tmp'), os.path.join(args.out, name))
            manifest['networks'][spec['id']] = {'network': spec['network'], 'file': name,
                'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data),
                'bounds': spec['bounds'], 'origin': origin, 'trips': trips,
                'updatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), **(info if filtered_mirror else {})}
            manifest.setdefault('errors', {}).pop(spec['id'], None)
            with open(manifest_path + '.tmp', 'w', encoding='utf-8') as f:
                json.dump(manifest, f, ensure_ascii=False, indent=1)
            os.replace(manifest_path + '.tmp', manifest_path)
        finally:
            os.remove(p)
        return
    manifest = {'schemaVersion': 1, 'generatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                'scope': 'GTFS officiels réduits ou recopiés ; aucun horaire ni tarif créé', 'networks': {}, 'errors': {}}
    if args.aggregate:
        path, version, src = args.aggregate, 'fichier local', 'local'
    else:
        log('agrégat Oùra : recherche de la dernière archive…')
        src, version = find_oura_aggregate()
        log('agrégat Oùra : téléchargement de %s' % src)
        path = download(src)
        log('agrégat Oùra : téléchargé (%d octets)' % os.path.getsize(path))
    with zipfile.ZipFile(path) as z:
        manifest['oura'] = {'source': src, 'version': version}
        with open(os.path.join(args.out, 'oura-agencies.json'), 'w', encoding='utf-8') as f:
            json.dump(agencies_report(z), f, ensure_ascii=False, indent=1)
        for spec in EXTRACT:
            log('extraction (agrégat Oùra) : %s' % spec['id'])
            try:
                data, info = extraire_reseau(z, spec, args.offline or bool(args.aggregate))
            except Exception as e:  # une erreur sur un réseau n'arrête pas les autres
                data, info = None, 'erreur : %s' % e
            if data is None:
                manifest['errors'][spec['id']] = info
                continue
            with zipfile.ZipFile(io.BytesIO(data)) as check:
                validate(check)
            name = spec['id'] + '.zip'
            with open(os.path.join(args.out, name), 'wb') as f:
                f.write(data)
            manifest['networks'][spec['id']] = {'network': spec['network'], 'file': name, 'sha256': hashlib.sha256(data).hexdigest(),
                                                'bytes': len(data), 'bounds': spec['bounds'], 'origin': 'agrégat Oùra', **info}
    if not args.offline:
        for spec in MIRROR:
            log('téléchargement (miroir) : %s' % spec['id'])
            p = None
            try:
                origin = current_dataset_zip(spec['dataset'], spec['url']) if spec.get('dataset') else spec['url']
                origins = list(dict.fromkeys([origin, spec['url']]))
                failures = []
                for candidate in origins:
                    try:
                        origin = candidate
                        # 24/12/2026 : download_limit du spec ignoré ici (toujours MAX_OUT=12 Mo), alors que
                        # download_mirror() plus haut le respecte déjà — c'est la cause confirmée (logs CI,
                        # Content-Length annoncé non lu) de l'échec persistant d'amp-referentiel et
                        # palmbus-cannes malgré leur download_limit relevé à 250 Mo / 60 Mo.
                        p = download(origin, spec.get('download_limit', MAX_OUT))
                        if spec['id'] == 'valmobus-valmorel' and candidate == origins[-1]:
                            origin = valmobus_source(p, origin)
                        data = None
                        with zipfile.ZipFile(p) as z:
                            trips, times = validate(z)
                            if spec['id'] == 'courchevel-cable':
                                if 'frequencies.txt' not in z.namelist() or not count_rows(z, 'frequencies.txt'):
                                    raise ValueError('fréquences Courchevel absentes')
                                fields, stops = read_table(z, 'stops.txt')
                                south, west, north, east = spec['bounds']
                                for stop in stops:
                                    lat, lon = float(stop['stop_lat']), float(stop['stop_lon'])
                                    if not (south <= lat <= north and west <= lon <= east):
                                        raise ValueError('arrêt Courchevel hors périmètre : ' + stop['stop_id'])
                                data = courchevel_calendar(z)
                            if spec.get('flag_stop_routes'):
                                data = flag_stops_as_regular(z, spec['flag_stop_routes'])
                        break
                    except (Exception, SystemExit) as e:
                        failures.append('%s : %s' % (candidate, e))
                        if p and os.path.exists(p):
                            os.remove(p)
                        p = None
                else:
                    raise ValueError(' ; '.join(failures))
                if data is None:
                    with open(p, 'rb') as f:
                        data = f.read()
                name = spec['id'] + '.zip'
                with open(os.path.join(args.out, name), 'wb') as f:
                    f.write(data)
                manifest['networks'][spec['id']] = {'network': spec['network'], 'file': name, 'sha256': hashlib.sha256(data).hexdigest(),
                                                    'bytes': len(data), 'bounds': spec['bounds'], 'origin': origin, 'trips': trips}
            except BaseException as e:
                manifest['errors'][spec['id']] = 'erreur : %s' % e
            finally:
                # 29/11/2026 : le fichier temporaire téléchargé (delete=False dans _download_once) n'était
                # jamais effacé ni la mémoire explicitement libérée entre réseaux, dans une boucle qui en
                # traite une quarantaine à la suite dans le même process — dont idfm-paris (145 Mo) et
                # tpg-geneve (290 Mo) l'un juste après l'autre. Contributeur possible (en plus du filtrage en
                # flux déjà fait dans extract()) aux annulations répétées du runner CI à ce stade.
                if p and os.path.exists(p):
                    os.remove(p)
                gc.collect()
        # 12/12/2026 : regroupement par source partagée (même 'resolve', ex. tpg-geneve et
        # alpbus-fournier-272 lisent toutes les deux l'horaire officiel suisse via
        # mobilitydata_swiss_gtfs_url) pour ne télécharger chaque flux source qu'UNE SEULE fois même
        # quand plusieurs specs de sortie en sont extraites — sinon on redouble le coût (290 Mo bruts pour
        # l'horaire suisse) à chaque flux supplémentaire dérivé de la même source, ce qui avait déjà
        # contribué aux annulations CI du 29/11/2026. Les specs sans source partagée (l'immense majorité)
        # se retrouvent seules dans leur groupe et suivent exactement le même chemin qu'avant.
        groups = {}
        for spec in FILTERED_MIRROR:
            groups.setdefault(spec.get('resolve') or spec['url'], []).append(spec)
        for group in groups.values():
            lead = group[0]
            ids = ', '.join(s['id'] for s in group)
            log('miroir filtré : %s — résolution de l\'adresse…' % ids)
            p = None
            try:
                # Certaines sources (ex. l'horaire officiel suisse) republient sous un nom de fichier daté à
                # chaque mise à jour : 'resolve' interroge le catalogue au moment du build plutôt que de figer
                # une adresse qui deviendrait un lien mort ; 'url' reste le repli/la page de référence.
                origin = (lead['resolve']() if lead.get('resolve') else
                          current_dataset_zip(lead['dataset'], lead['url']) if lead.get('dataset') else lead['url'])
                log('miroir filtré : %s — téléchargement de %s' % (ids, origin))
                p, origin = download_mirror(lead, origin)
                log('miroir filtré : %s — téléchargé (%d octets), extraction pour %d flux…' % (ids, os.path.getsize(p), len(group)))
                with zipfile.ZipFile(p) as z:
                    validate(z)
                    for spec in group:
                        try:
                            data, info = extract_fitting(z, spec)
                            if data is None:
                                manifest['errors'][spec['id']] = info
                                continue
                            with zipfile.ZipFile(io.BytesIO(data)) as check:
                                validate(check)
                            name = spec['id'] + '.zip'
                            with open(os.path.join(args.out, name), 'wb') as f:
                                f.write(data)
                            manifest['networks'][spec['id']] = {'network': spec['network'], 'file': name, 'sha256': hashlib.sha256(data).hexdigest(),
                                                                'bytes': len(data), 'origin': origin, 'bounds': spec['bounds'], **info}
                        except BaseException as e:
                            manifest['errors'][spec['id']] = 'erreur : %s' % e
            except BaseException as e:
                for spec in group:
                    manifest['errors'][spec['id']] = 'erreur : %s' % e
            finally:
                if p and os.path.exists(p):
                    os.remove(p)
                gc.collect()
    if not args.offline:
        refresh_atoumod(args.out, manifest)
    keep_external_entries(args.out, manifest)
    with open(os.path.join(args.out, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    print(json.dumps({'networks': list(manifest['networks']), 'errors': manifest['errors']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
