# Audit GTFS-RT Palmbus — Cannes Pays de Lérins — 6 décembre 2026

## Couverture statique : déjà branchée

Le GTFS officiel Palmbus est déjà intégré dans le moteur via `palmbus-cannes.zip` :
- ressource PAN : https://transport.data.gouv.fr/resources/79420
- fichier source : `palmbus-cannes-fr.zip`, publié le 27/10/2026, période de service 12/10/2026–31/12/2026 ;
- 45 routes, 931 points d'arrêt et 28 323 courses annoncés par le portail ;
- l'archive contient également les horaires Palm à la demande, les fichiers de tarifs (`fare_attributes`, `fare_rules`, `fare_products`, `fare_media`) et les tracés ;
- disponibilité statique du 06/12 : 99,8 %, 11 informations de validation, notamment des paires d'arrêts proches à contrôler.

Le manifeste Convoyage Ultra référence déjà `palmbus-cannes.zip` (28 323 courses) comme miroir officiel du 27/10, et `transport-mission-hub.js` expose le fournisseur `palmbus_cannes`. La carte le marque déjà branché. Le fichier plus ancien `palmbus.zip` reste une autre copie historique et est marqué non branché : aucun second moteur ne doit être ajouté.

Le module TAD `palm-a-la-demande.zip` reste séparé dans le registre pour préserver les règles de réservation et la couverture ciblée.

## Endpoints temps réel officiels

| Type | Ressource PAN | Endpoint |
|---|---|---|
| ServiceAlerts | 80183 | https://proxy.transport.data.gouv.fr/resource/palmbus-cannes-gtfs-rt-service-alert |
| VehiclePositions | 80184 | https://proxy.transport.data.gouv.fr/resource/palmbus-cannes-gtfs-rt-vehicle-position |
| TripUpdates | 80185 | https://proxy.transport.data.gouv.fr/resource/palmbus-cannes-gtfs-rt-trip-update |

Le catalogue indique 100 % de disponibilité quotidienne récente pour ces trois ressources. La synthèse du jeu de données rapporte également une conformité et une fraîcheur à 100 % ; cela ne signifie pas que toutes les entités temps réel sont exemptes d'avertissements.

## État par flux

### TripUpdates

- Dernier rapport détaillé consulté : 30/11/2026 à 08:08 Europe/Paris.
- 110 avertissements W002 sur cet instantané : absence de `vehicle_id` dans les mises à jour de courses.
- Historique 30 jours : 2 893 W002 (présents dans 30/30 validations) et 114 erreurs E022 (séquences de temps entre arrêts non strictement croissantes, constatées dans 3/30 validations).
- Instantané du 30/11 à 09:43 : 183 entités TripUpdates.
- Exemple décodé : `trip_id=35673233712063`, `route_id=N20`, mises à jour de `stop_sequence` 22 à 54.

L'absence de `vehicle_id` n'empêche pas nécessairement l'utilisation d'un TripUpdate si le voyage est apparié sans ambiguïté au GTFS, mais elle empêche de l'associer à un véhicule précis. Les erreurs E022 imposent de rejeter les séquences horaires incohérentes.

### VehiclePositions

- Dernier rapport détaillé consulté : 05/12/2026 à 08:08 ; aucun problème détecté dans ce contrôle.
- Historique 30 jours : E029 (position trop éloignée du tracé GTFS) a été relevée 24 fois dans 18/30 validations ; un avertissement W004 de vitesse irréaliste est également apparu.
- Instantané du 05/12 à 13:15 : 66 positions véhicule, aucune TripUpdate ni alerte dans ce flux.

Les positions doivent être rapprochées d'un `trip_id`/véhicule connu et contrôlées par rapport au tracé. Les positions orphelines ou éloignées ne doivent pas apparaître comme localisation fiable d'un bus.

### ServiceAlerts

- Disponibilité annoncée : 100 %.
- Aucun problème de validation dans le contrôle détaillé affiché sur la page de ressource.
- La page détaillée consultée expose un instantané ancien (15/05/2026, vide) ; elle ne permet donc pas de conclure que le flux ne contient aucune alerte aujourd'hui.

Les alertes sont à traiter séparément des retards de courses, avec contrôle des références de lignes et d'arrêts et de leur période de validité.

## SIRI : ne pas ajouter pour l'instant

Le jeu mentionne aussi une ressource SIRI, mais le portail l'affiche indisponible avec 34,6 % de disponibilité et une interruption continue signalée de 462 heures au 06/12/2026 à 12:29. Le GTFS-RT est préférable ici ; aucun raccordement SIRI supplémentaire n'est justifié en l'état.

## Contrôles d'intégration recommandés

1. Capturer simultanément le GTFS statique `palmbus-cannes.zip` et les trois flux GTFS-RT pendant une période de service.
2. Comparer `trip_id`, `route_id`, `start_date`, `start_time`, `stop_id` et `stop_sequence` ; n'appliquer aucune mise à jour à un voyage non apparié.
3. Rejeter les horaires d'arrêt dont les temps sont égaux ou décroissants (E022).
4. Utiliser les `vehicle_positions` uniquement si la course et le véhicule sont identifiés, et écarter les positions trop éloignées du tracé (E029) ou à vitesse irréaliste.
5. Contrôler les alertes indépendamment : références, période de validité et fraîcheur.
6. Conserver les horaires programmés lorsque les flux sont vides, indisponibles, anciens ou incohérents.

## Décision actuelle

**Palmbus statique : déjà branché. Temps réel : candidat, non activé.** Les positions récentes sont présentes et le contrôle courant ne signale pas d'erreur, mais des écarts de tracé sont apparus dans l'historique. TripUpdates est utile mais présente des avertissements récurrents et quelques séquences horaires incorrectes. Il faut prouver l'appariement exact avec le GTFS avant de montrer une heure comme temps réel.

Ce document ne modifie aucun fichier d'horaires, aucun moteur, aucune clé et aucun déploiement.
