# Audit GTFS-RT Côte&Bus — Beaune — 6 décembre 2026

## Couverture statique : déjà branchée, aucune nouvelle archive à ajouter

L'application utilise déjà `cotebus-beaune.zip` via le fournisseur `cotebus_beaune` du moteur Transports.
- ressource PAN : https://transport.data.gouv.fr/resources/82660
- archive officielle : `coteetbus-sae-30-12-2025.zip`, publiée le 30/12/2025 ;
- validité : 18/10/2025–31/12/2026 ;
- 18 lignes et 258 points d'arrêt ;
- carte et manifeste : 365 courses ; archive détectée sur la carte comme moteur branché.

La carte contient aussi `reseau-urbain-cote-bus.zip` (218 arrêts), une copie historique du même jeu, qui n'est pas branchée. Ne pas ajouter un deuxième moteur ou un troisième ZIP pour la même autorité organisatrice.

Le calendrier statique courant finit le 31/12/2026 : il faudra surveiller la prochaine republication officielle et vérifier son nouveau calendrier avant de déclarer la couverture 2027 pérenne.

## Endpoints temps réel officiels

| Flux | Ressource PAN | Endpoint |
|---|---|---|
| TripUpdates | 83140 | https://proxy.transport.data.gouv.fr/resource/beaune-cote-et-bus-gtfs-rt-trip-update |
| VehiclePositions | 83139 | https://proxy.transport.data.gouv.fr/resource/beaune-cote-et-bus-gtfs-rt-vehicle-position |

Aucune ressource ServiceAlerts distincte n'a été identifiée dans les ressources officielles consultées.

## État observé au 06/12/2026

### TripUpdates
- Téléchargement disponible 93,4 % le 06/12 ; 100 % les 01/12 au 05/12.
- Validation MobilityData du 06/12 à 08:01 : aucune erreur détectée.
- Historique 30 jours : 521 avertissements W002 (champ `vehicle_id` absent) au cours de 24 validations sur 30.
- Instantané du 06/12 à 23:19 : 0 entité à cet instant ; TripUpdates a cependant été observé au cours des 7 derniers jours.

### VehiclePositions
- Téléchargement disponible 93,6 % le 06/12 ; 100 % les 01/12 au 05/12.
- Validation MobilityData du 06/12 à 08:01 : aucune erreur détectée.
- Historique 30 jours : 206 avertissements W002 (`vehicle_id` absent) dans 24 validations sur 30 ; 36 erreurs E029 (position trop éloignée du tracé GTFS, hors déviation déclarée) dans 18 validations sur 30.
- Instantané du 06/12 à 23:19 : 0 entité à cet instant ; VehiclePositions a été observé au cours des 7 derniers jours.

Une lecture vide à 23:19 ne signifie pas que le service n'a pas d'API ; elle peut simplement être hors période d'exploitation. La disponibilité du téléchargement ne garantit pas non plus la qualité géographique de chaque position.

## Vérifications d'intégration avant activation

1. Capturer les deux flux pendant les heures de service, avec horodatage de l'en-tête protobuf et date de capture.
2. Pour TripUpdates, vérifier `trip_id`, `route_id`, `start_date`, `start_time`, `stop_id` et `stop_sequence` avec `cotebus-beaune.zip`. Les entités sans correspondance exacte doivent être rejetées.
3. Ne pas exiger `vehicle_id` comme condition absolue pour un retard de course si `trip_id` et la date de service identifient le voyage sans ambiguïté ; en revanche, ne pas afficher de suivi véhicule quand son identité manque.
4. Pour VehiclePositions, vérifier l'appariement vers un voyage et un véhicule connus, et comparer la position avec `shapes.txt`. Rejeter les points éloignés, sauf déviation/alerte officielle démontrée.
5. Conserver les horaires programmés lorsque les flux sont vides, indisponibles, anciens ou non appariés.

## Décision actuelle

**GTFS statique : déjà raccordé. Temps réel : candidat, non activé.** Les contrôles courants du 06/12 sont sans erreur, mais l'historique signale des identifiants de véhicule absents et des positions hors tracé. Aucun retard ou emplacement ne doit être injecté dans l'application tant qu'un échantillon pendant le service n'a pas passé les contrôles d'appariement.

Ce document est un audit uniquement : aucun fournisseur ni flux n'est ajouté au moteur, aucun horaire de production n'est modifié et aucun déploiement n'est lancé.
