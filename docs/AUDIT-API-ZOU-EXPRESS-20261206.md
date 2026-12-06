# Audit GTFS-RT ZOU Express — Région Sud — 6 décembre 2026

## GTFS statique officiel : périmètre et fraîcheur

Le portail PAN publie `ZOU_Réseau Express GTFS.Zip`, ressource 82285 :
- contenu modifié le 06/12/2026 ;
- validité du 02/12/2026 au 02/06/2027 ;
- 64 routes et 765 points d'arrêt ;
- modes bus et rail ;
- disponibilité de téléchargement annoncée à 100 % et 5 avertissements.

Le fichier agrège trois sous-périmètres :
- ZOU ! Intermétropole : 02/12/2026–31/05/2027 ;
- ZOU ! TER : 03/12/2026–01/06/2027 ;
- ZOU ! Express Bus : 02/12/2026–02/06/2027.

Le validateur GTFS signale principalement des vitesses non crédibles entre certains arrêts lorsque la durée de passage est nulle. Ce point doit être traité comme une donnée manquante, pas comme un temps de parcours à estimer.

Source : https://transport.data.gouv.fr/resources/82285

## Ressources temps réel officielles

| Type | Ressource PAN | Endpoint |
|---|---|---|
| TripUpdates | 82180 | https://proxy-data.zou.maregionsud.fr/GTFS-RT/GTFS-RT_trips_ZOU_express.pb |
| ServiceAlerts | 84119 | https://proxy-data.zou.maregionsud.fr/GTFS-RT/GTFS-RT_SA_ZOU_express.pb |

La page du jeu de données consultée le 06/12 annonce 100 % de disponibilité pour les deux flux. Elle affiche 207 erreurs de validation pour TripUpdates et 1 avertissement pour ServiceAlerts.

Détail important : l'instantané du validateur de TripUpdates daté du 21/11/2026 affichait 223 erreurs et 3 429 avertissements :
- 15 erreurs E003 : `trip_id` GTFS-RT introuvable dans le GTFS de référence ;
- 5 erreurs E002 : `stop_time_updates` non strictement ordonnés par `stop_sequence`.

Il s'agit d'un état historique du 21/11, pas du même instant que le compteur 207 erreurs de la page actuelle du 06/12. Dans le flux ServiceAlerts, l'échantillon du 06/12 à 08:09 affichait un avertissement W008 : horodatage d'en-tête trop ancien (4 min 31 s). À 23:10, la page présentait 29 alertes de service, aucun VehiclePosition et aucun TripUpdate dans le flux ServiceAlerts.

La disponibilité du téléchargement ne doit donc pas être assimilée à la qualité des identifiants ou à la fraîcheur de toutes les entités.

## Positions des véhicules — source communautaire, distincte

Une ressource communautaire My Bus Finder annonce un flux VehiclePositions rafraîchi toutes les quatre secondes :
https://mybusfinder.fr/gtfsrt/zou-exp/vehicle_positions.pb

Cette ressource n'est pas publiée par la Région Sud. Sa provenance, ses conditions de réutilisation, son appariement et sa stabilité doivent être vérifiés séparément ; elle ne doit pas être présentée comme une API officielle.

## Écart avec le fragment actuellement utilisé par Convoyage Ultra

Le moteur contient une entrée `zou-express-paca`, fichier `zou-express-paca.zip`, dont le manifeste indique :
- source : ressource DataSud 3743 / 5153 ;
- 18 routes, 456 courses et 544 arrêts ;
- emprise de couverture limitée aux coordonnées `[43.12723, 4.80777, 45.19287, 7.28615]`.

Le GTFS officiel PAN 82285, lui, contient 64 routes et 765 arrêts et mélange Express Bus, Intermétropole et TER. Les identifiants ferroviaires SNC et CFP apparaissent également dans les exemples d'erreurs du flux TripUpdates. Il serait donc dangereux de brancher ce flux temps réel régional directement sur le seul fragment `zou-express-paca.zip`.

L'audit national du 06/12 avait déjà décodé 671 TripUpdates ZOU Express sans trouver de correspondance exacte avec les horaires statiques alors utilisés.

## Vérifications préalables à l'activation

1. Obtenir l'archive PAN 82285 et le fragment DataSud 5153 utilisés par l'application sur une même fenêtre de validité.
2. Comparer les routes, les modes et les identifiants GTFS statiques. Isoler les routes Express Bus des offres TER et Intermétropole ; ne pas créer de doublons ferroviaires avec `zou-ter.zip` ou `zou-transdev-rail.zip`.
3. Capturer TripUpdates à plusieurs moments de service, puis rapprocher `trip_id`, `route_id`, `start_date`, `start_time`, `stop_id` et `stop_sequence`.
4. Rejeter les entités dont le `trip_id` n'existe pas dans le GTFS de référence et les séquences d'arrêt décroissantes ; ne pas corriger ou deviner les identifiants.
5. Cartographier les ServiceAlerts séparément. Vérifier leurs références `route_id`/`stop_id` et leur fraîcheur avant affichage.
6. Si un flux véhicule communautaire est étudié, le valider indépendamment et conserver sa provenance visible.

## Décision actuelle

**TripUpdates non activable en l'état.** Les périmètres statiques ne sont pas encore alignés et les contrôles de validation font ressortir des identifiants orphelins et des séquences d'arrêts mal ordonnées. ServiceAlerts est un candidat indépendant (29 alertes dans l'instantané du 06/12 à 23:10), mais son avertissement d'horodatage impose un contrôle de fraîcheur à chaque lecture. VehiclePositions My Bus Finder reste une source communautaire distincte.

Aucun flux n'est activé, aucun fichier statique de production n'est remplacé, aucun moteur supplémentaire n'est ajouté et aucun déploiement n'est lancé par cet audit.
