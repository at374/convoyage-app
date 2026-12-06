# Audit GTFS-RT J’y bus — Rumilly — 6 décembre 2026

## But

Documenter les trois ressources GTFS-RT officielles du réseau J’y bus et leurs limites avant toute activation dans les fiches mission. Le remplacement de l'archive statique du moteur est suivi séparément dans la PR nº 658.

## Sources officielles

Jeu de données : https://transport.data.gouv.fr/datasets/offre-de-transports-jybus-a-rumilly

Le catalogue décrit un réseau de deux lignes urbaines, une ligne de transport à la demande et deux lignes interurbaines. Le GTFS statique courant couvre le 06/08/2026 au 03/07/2027 (publication du 07/08/2026). La ressource détaillée fait état de cinq lignes et 138 points d'arrêt.

| Flux | Endpoint | Ressource PAN | Usage |
|---|---|---|---|
| TripUpdates | https://proxy.transport.data.gouv.fr/resource/jybus-rumilly-gtfs-rt-trip-update | https://transport.data.gouv.fr/resources/83890 | Retards et mises à jour des courses |
| VehiclePositions | https://proxy.transport.data.gouv.fr/resource/jybus-rumilly-gtfs-rt-vehicle-position | https://transport.data.gouv.fr/resources/83889 | Positions de véhicules |
| ServiceAlerts | https://proxy.transport.data.gouv.fr/resource/jybus-rumilly-gtfs-rt-service-alert | https://transport.data.gouv.fr/resources/83888 | Alertes de service |

## Résultats du contrôle PAN

Relevé des pages de ressources effectué le 06/12/2026 :

- Les trois ressources affichent une disponibilité récente de 100 % (les pages montrent une disponibilité quotidienne proche de 100 % sur la période observée).
- Validation du 06/12/2026 à 08:04 Europe/Paris : pas d'erreur détectée sur TripUpdates, VehiclePositions ni ServiceAlerts.
- Les instantanés consultés le 06/12/2026 à 22:57 étaient vides (0 entité à cet instant), ce qui peut correspondre à une période sans service en circulation. Les pages indiquent néanmoins la présence d'entités TripUpdates et/ou VehiclePositions dans les sept derniers jours.
- Historique TripUpdates : W002 (vehicle_id absent) a été relevé à plusieurs reprises ; E003 (trip_id absent du GTFS, sauf ADDED) et E004 (route_id absent du GTFS) sont chacun apparus une fois.
- Historique VehiclePositions : E003, E004 et E029 (position éloignée de la géométrie GTFS) sont chacun apparus une fois.
- ServiceAlerts : aucune erreur historique affichée dans le relevé consulté.

Les indicateurs de disponibilité mesurent le téléchargement, pas la concordance de chaque entité avec un trajet utilisable.

## Contrôles d'intégration à exécuter

1. Télécharger le GTFS statique officiel publié le 07/08/2026 et les trois flux GTFS-RT à plusieurs heures pendant la période de service.
2. Comparer les `trip_id`, `route_id`, `stop_id`, `start_date` et les séquences d'arrêt avec le GTFS statique utilisé par le moteur.
3. Vérifier la fraîcheur de l'en-tête protobuf, les retards, les annulations et les horaires de mise à jour ; rejeter une mise à jour dont les identifiants ne correspondent pas.
4. Traiter séparément les alertes et les positions de véhicules ; ne pas en déduire une heure de passage si aucun TripUpdate apparié n'existe.
5. Conserver les horaires programmés si le temps réel est vide, indisponible ou non apparié.

## Décision actuelle

**Candidat temps réel, non activé.** La disponibilité et la validation de schéma sont encourageantes, mais l'instantané du soir était vide et des erreurs d'identifiants ont été observées dans l'historique TripUpdates. Aucun retard ou horaire réel ne doit être injecté dans l'application avant une vérification d'appariement sur un échantillon reçu pendant le service.

Le moteur statique conserve un seul identifiant `jybus` ; ce document n'ajoute aucun fournisseur, secret, nouvelle ressource horaire ou déploiement.
