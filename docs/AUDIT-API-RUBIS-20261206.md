# Audit des API GTFS-RT Rubis — Bourg-en-Bresse — 6 décembre 2026

## Périmètres statiques à ne pas confondre

Le catalogue officiel regroupe des offres Rubis sur les 74 communes de Grand Bourg Agglomération (urbain, périurbain, scolaire, TAD et autres services). Il publie notamment deux GTFS statiques :

| Fichier PAN | Période | Lignes | Arrêts | Contrôle |
|---|---|---:|---:|---|
| RUBIS GTFS théorique (ressource 84244) | 25/08/2026–31/12/2027 | 17 | 445 | 1 004 avertissements affichés |
| GTFS SAEIV 21102026.zip (ressource 84267) | 05/10/2026–31/12/2027 | 120 | 1 216 | 4 erreurs affichées |

Le moteur de Convoyage Ultra conserve son flux urbain dédié `rubis-bourg.zip` (10 lignes/435 arrêts sur la carte actuelle). Ne pas le remplacer automatiquement par le GTFS SAEIV élargi : ce dernier inclut le périmètre urbain, périurbain et scolaire, et le rapprochement des lignes/courses doit être démontré avant d'en faire la source du moteur de convoyage.

Sources :
- https://transport.data.gouv.fr/resources/80147
- https://transport.data.gouv.fr/resources/84244
- https://transport.data.gouv.fr/resources/84267
- https://transport.data.gouv.fr/datasets/rubis-grand-bourg-mobilites-offre-de-transport-theorique-et-temps-reel

## API temps réel officielles

| Flux | Endpoint | Ressource PAN | Utilité |
|---|---|---|---|
| Positions véhicules SAEIV | https://proxy.transport.data.gouv.fr/resource/rubis-bourg-en-bresse-gtfs-rt-vehicle-position | https://transport.data.gouv.fr/resources/83843 | Position, arrêt courant, course et véhicule |
| Avance/retard SAEIV (TripUpdates) | https://proxy.transport.data.gouv.fr/resource/rubis-bourg-en-bresse-gtfs-rt-trip-update | https://transport.data.gouv.fr/resources/83844 | Retards et mises à jour de courses |

Aucun flux ServiceAlerts distinct n'a été relevé dans ce jeu lors de l'audit.

## État observé au 6 décembre

- Le portail indique 100 % de disponibilité quotidienne récente pour les deux ressources temps réel.
- Pour les deux ressources, le portail indique qu'aucune validation GTFS-RT n'est disponible car il ne peut pas déterminer quel GTFS statique est pertinent pour valider les identifiants.
- La ressource positions véhicule a présenté 31 positions dans un échantillon du 08/10/2026 à 11:43 Europe/Paris ; l'échantillon contenait des `trip_id` et `stop_id`, mais l'absence de GTFS de référence empêche de conclure à leur concordance.
- La ressource TripUpdates était vide à l'instantané du 06/12/2026 à 22:59 (0 entité à cet instant), mais des TripUpdates ont été observés au cours des sept jours précédents.

La disponibilité du proxy mesure la possibilité de télécharger le flux ; elle ne prouve ni la fraîcheur utile, ni la présence d'entités durant chaque instantané, ni l'appariement avec le GTFS réellement utilisé par le moteur.

## Vérifications préalables à l'activation

1. Télécharger l'urbain théorique `RUBIS GTFS théorique` et le GTFS SAEIV 21102026 ; comparer leurs `route_id`, `trip_id`, `stop_id`, séquences, calendriers et périmètres.
2. Prendre un échantillon des deux endpoints pendant les heures de service (et un autre hors service) ; enregistrer l'heure de capture et le timestamp protobuf.
3. Déterminer si les identifiants TripUpdates correspondent au GTFS urbain déjà branché ou seulement au GTFS SAEIV élargi.
4. Si les identifiants ne concordent qu'avec le SAEIV élargi, ne pas appliquer ces retards aux trajets calculés par le GTFS urbain ; construire d'abord une correspondance fiable ou sélectionner un GTFS moteur testé sur ce périmètre.
5. Pour les positions, valider aussi le `trip_id`, `stop_id` et la cohérence géographique avec les arrêts/tracés ; ne pas afficher une position orpheline comme position d'une ligne connue.

## Décision actuelle

**API candidates, temps réel non activé.** Les endpoints sont identifiés et leur disponibilité est encourageante, mais le portail ne sait pas associer ces flux à un GTFS statique de référence. Aucun retard ni position ne doit être injecté dans l'application tant que l'appariement exact au périmètre urbain du moteur n'est pas prouvé.

Ce document est un audit uniquement : il n'ajoute pas de fournisseur, ne modifie aucun horaire, n'active aucun flux et ne lance aucun déploiement.
