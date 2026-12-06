# Audit GTFS-RT ZOU Proximité — Région Sud — 6 décembre 2026

## État de la source statique officielle

Le jeu public « Réseau interurbain bus Proximité ZOU ! » décrit les lignes routières régionales numérotées de 400 à 989. Le producteur indique que les horaires GTFS sont mis à jour quotidiennement vers 05:00.

Au relevé du 06/12/2026 :
- GTFS statique `ZOU_Réseau Proximité GTFS.Zip` : dernière modification du contenu le 06/12/2026 ; période de validité annoncée du 02/12/2026 au 02/06/2027 ; disponibilité 100 % ; 142 avertissements de validation.
- NeTEx `ZOU_Réseau Proximite NeTEx.Zip` : dernière modification le 06/12/2026 ; période du 03/12/2026 au 02/06/2027 ; 4 053 erreurs de validation. NeTEx n'est pas utilisé comme source de secours pour les horaires de l'application.
- Le moteur Convoyage Ultra utilise plusieurs extraits locaux de ZOU Proximité (Sophia, Nice–Menton, Paillon, vallées niçoises et Forcalquier). Un seul flux RT régional ne doit pas être raccordé à l'ensemble avant d'avoir établi les correspondances exactes avec chacun de ces extraits et leurs identifiants.

Source officielle : https://transport.data.gouv.fr/datasets/lignes-des-reseaux-transport-zou-provence-alpes-cote-d-azur-proximite-3-3

## Endpoints temps réel officiels

| Type | Endpoint |
|---|---|
| TripUpdates | https://proxy-data.zou.maregionsud.fr/GTFS-RT/GTFS-RT_trips_ZOU_proximite.pb |
| ServiceAlerts | https://proxy-data.zou.maregionsud.fr/GTFS-RT/GTFS-RT_SA_ZOU_proximite.pb |

Le producteur publie ces flux sous le jeu de données ZOU Proximité. Le portail indique 100 % de disponibilité quotidienne récente pour les deux ressources. Le flux ServiceAlerts présente un avertissement de validation.

Une ressource communautaire distincte « Flux GTFS RT - Vehicle Positions », publiée par My Bus Finder, annonce une actualisation toutes les quatre secondes :
https://mybusfinder.fr/gtfsrt/zou-prox/vehicle_positions.pb

Cette ressource de tiers n'est pas assimilée à un endpoint officiel de la Région Sud ; elle ne doit pas être raccordée sans contrôle de provenance, de disponibilité, de stabilité et de licence d'usage.

## État détaillé de TripUpdates au 06/12/2026

Instantané du portail à 09:52 Europe/Paris :
- 1 085 entités `trip_updates`
- 0 `vehicle_positions` et 0 `service_alerts` dans cette ressource TripUpdates
- disponibilité affichée : 100 %
- rapport du validateur GTFS-RT MobilityData (08:04 Europe/Paris) : 4 749 erreurs et 3 513 avertissements

Principales erreurs :
- **E022 — 4 738 erreurs** : les heures de passage d'arrêts successifs ne sont pas strictement croissantes ; plusieurs heures d'arrivée/départ sont égales ou décroissantes.
- **E009 — 8 erreurs** : certains trajets visitent plusieurs fois le même `stop_id` sans fournir le `stop_sequence` requis.
- **E037 — 3 erreurs** : identifiants d'arrêts consécutifs identiques dans des mises à jour.
- Historique sur les 30 jours : E022 apparaît dans 30/30 validations ; E009 dans 30/30 ; E037 dans 25/30. E011 (stop_id absent du GTFS) et E003 (trip_id absent du GTFS) ont aussi été relevées ponctuellement.

Principaux avertissements :
- **W001 — 1 171** : timestamp d'entité absent.
- **W002 — 1 171** : `vehicle_id` absent.
- **W009 — 1 171** : `schedule_relationship` absent.

La disponibilité élevée du téléchargement ne doit donc pas être confondue avec une qualité exploitable des horaires temps réel.

## Rapprochement avec les GTFS actuellement utilisés

L'audit national du 06/12 avait déjà décodé 656 TripUpdates ZOU Proximité sans trouver de correspondance exacte avec les horaires statiques alors utilisés. Le GTFS statique régional ayant été actualisé le 06/12, il faut rejouer le rapprochement après mise à jour des extraits de production.

Ordre obligatoire :
1. Réactualiser les cinq extraits ZOU utilisés par le moteur depuis la publication statique régionale du 06/12, sans élargir leur emprise ni ajouter de doublon.
2. Comparer `trip_id`, `route_id`, `stop_id`, `start_date`, `start_time` et les séquences d'arrêt entre l'instantané RT et chaque extrait local.
3. Rejeter toute mise à jour dont les heures ne sont pas strictement cohérentes, dont les identifiants ne sont pas connus ou dont la fraîcheur ne peut pas être vérifiée.
4. Cartographier séparément les ServiceAlerts et leurs références `route_id`/`stop_id` ; ne pas en déduire un retard horaire si aucun TripUpdate valable n'existe.
5. Conserver les horaires programmés lorsque les flux sont vides, indisponibles ou incohérents.

## Décision actuelle

**Flux TripUpdates non activable en l'état.** Le volume d'erreurs E022 est bloquant pour l'utilisation directe des heures estimées. ServiceAlerts reste un candidat distinct, à vérifier sur ses références. La ressource VehiclePositions de My Bus Finder est communautaire et doit faire l'objet d'un contrôle séparé.

Aucun endpoint n'est activé, aucun secret n'est créé, aucun GTFS de production n'est remplacé et aucun déploiement n'est lancé par ce document.
