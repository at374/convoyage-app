# Collecte nationale depuis Auvergne-Rhône-Alpes

Relevé du 12 décembre 2026 · [Catalogue du Point d’accès national](https://transport.data.gouv.fr/api/datasets) · [Inventaire exploitable](../data/gtfs/inventaire-escargot.json) · [Suivi des vérifications](REPRISE-TRANSPORTS.csv)

Le point médian des arrêts permet de situer les fichiers GTFS en métropole. Les départements contigus à AURA passent en premier après AURA, puis chaque couronne avance d’un département. La Corse figure séparément. Les API d’un jeu localisé dans un seul département héritent de sa priorité. À défaut, le nom et le territoire donnent une priorité indicative. Les agrégats peuvent couvrir plusieurs départements. [Contours départementaux](https://github.com/gregoiredavid/france-geojson) issus des données IGN, diffusés sous Licence Ouverte. Un même réseau peut fournir plusieurs ressources. Les sources sans localisation reconnue restent dans la collecte.

| Priorité indicative | GTFS | Temps réel | Autres formats | Total |
|---|---:|---:|---:|---:|
| AURA | 96 | 56 | 20 | 172 |
| Départements voisins | 52 | 31 | 7 | 90 |
| Couronne 2 | 93 | 100 | 22 | 215 |
| Couronne 3 | 63 | 53 | 44 | 160 |
| Couronne 4 | 117 | 132 | 57 | 306 |
| Couronne 5 | 60 | 73 | 14 | 147 |
| Couronne 6 | 21 | 23 | 3 | 47 |
| Couronne 7 | 8 | 10 | 4 | 22 |
| Corse | 7 | 1 | 0 | 8 |
| À localiser | 37 | 22 | 8 | 67 |

## Horaires

Sur 1234 ressources retenues, 321 références GTFS correspondent par URL à un extrait local contrôlé et 202 archives ont été récupérées séparément. Le contrôle initial recherche les tables essentielles et une première ligne de données. Le champ `premierService` indique le premier jour comportant au moins une course au calendrier du 12 décembre 2026 au 9 février 2027, exceptions comprises. 481 références passent ce contrôle, dont 161 dans le lot récupéré. Les trajets par sens, les arrêts exacts et les doublons restent à vérifier avant toute activation. Les extraits locaux peuvent couvrir une partie du réseau.

Le lot continue si un prix manque, si un accès est requis ou si une archive dépasse 24 Mio. Les fichiers de tarifs repérés ne garantissent pas le prix d’un trajet. Les sources sans prix restent à vérifier auprès des opérateurs.

## Essais avec le moteur de l’application

Parmi les 161 archives récupérées présentant des services dans les 60 jours, le moteur a retrouvé une course directe dans 141 fichiers, dont 31 en AURA et 12 dans les départements voisins. Les 20 autres fichiers restent à contrôler. Les causes rencontrées comprennent le format ZIP64, la taille, les lignes maritimes à écarter et les trajets directs non retrouvés dans les dix premières courses examinées.

Les exemples par ressource figurent dans le champ `exemple` de l’inventaire. Ce contrôle ne valide ni une mission porte à porte ni un tarif. Les archives de la [collecte](https://github.com/at374/convoyage-app/actions/runs/48956994088) restent disponibles sept jours. Les liens sources et les résultats sont conservés dans le dépôt.

## Temps réel

Le [contrôle national](https://github.com/at374/convoyage-app/actions/runs/48955431125) a décodé 378 des 382 réponses GTFS-RT tentées. Sur 106 sources SIRI interrogées, 4 ont fourni un échantillon de service. Les 59 flux GTFS-RT rapprochés des horaires correspondent à 62 couples réseau et flux. Le registre conserve les API en mode candidat. Une réponse ponctuelle ne garantit ni disponibilité continue ni validité des horaires.

### Associations supplémentaires par rapport au relevé du 9 décembre

| Réseau | Événements rapprochés |
|---|---:|
| Cars Région Isère | 214 |
| Navette de la CC Sel et Vermois | 49 |
| Réseau urbain Lib'Bus | 22 |
| Réseau urbain Solea | 3441 |
| Réseau urbain et TAD zonal Libellule | 23 |
| Réseau urbain STAS | 1019 |

Les cinq anciennes associations à recontrôler sont conservées dans le suivi. La liste de reprise détaille les questions de prix, de calendrier, d’accès et de correspondance avec les horaires.
