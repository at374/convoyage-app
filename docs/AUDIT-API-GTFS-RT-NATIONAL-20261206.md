# Audit national des API GTFS-RT et SIRI — 6 décembre 2026

## Méthode et périmètre

Relevé issu du catalogue PAN national et de l'exécution du workflow `PAN GTFS gap batch` du 6 décembre 2026. Les réponses GTFS-RT ont été téléchargées en échantillons, décodées avec les bindings Protobuf officiels, puis comparées aux horaires publiés en exigeant une association par identifiant officiel de jeu de données. Le contrôle n'active aucun flux dans le moteur.

## Résultats globaux

| Contrôle | Résultat |
| --- | ---: |
| Jeux statiques du manifeste au moment de l'audit | 806 |
| Ressources temps réel dans le catalogue PAN | 499 |
| Endpoints GTFS-RT éligibles et interrogés | 379 |
| Échantillons GTFS-RT décodés | 373 |
| Échantillons en échec de décodage | 6 |
| Flux appariés à un horaire publié | 35 |
| Événements correspondants | 103 769 |
| Flux sans correspondance exacte trouvée | 53 parsés sans horaire correspondant + 112 non appariés |
| Ressources non-TripUpdate (alertes/positions/autres) | 173 |

Les 161 ressources non appariées issues du rapprochement catalogue/manifeste ne sont pas 161 réseaux manquants avérés : plusieurs sont des agrégats, des variantes de publication, des jeux saisonniers ou des alias. Elles nécessitent une comparaison par `datasetId`, producteur, calendrier, arrêts et courses avant toute nouvelle intégration.

## Appariements temps réel confirmés sur horaires publiés

| Réseau / source | Entités TripUpdate reçues | Événements appariés | Statut |
| --- | ---: | ---: | --- |
| T2C Clermont | 113 | 7 230 | Appariement confirmé |
| Synchro Bus Chambéry | 25 | 1 384 | Appariement confirmé |
| Alesy | 6 | 56 | Appariement confirmé |
| Transaltitude Isère | 1 | 1 | Appariement confirmé, très petit échantillon |
| ZOU Transdev Rail Sud Intermétropole | 119 | 14 | Appariement confirmé, vérifier portée exacte des mises à jour |
| L'va | 2 | 56 | Appariement confirmé |

Autres appariements vérifiés dans ce run : Orizo (669 événements), TUB (17), Grand Reims Mobilités (3 187), SUB Nancy (207), Solea (1 443), Stan (3 491), Envia Arles (212), et d'autres réseaux listés dans `api-samples/realtime-pairing.json` de l'artefact du workflow.

**Politique actuelle :** ces flux restent des candidats de validation. Un appariement d'échantillon ne constitue ni une garantie de fraîcheur permanente, ni une validation des tarifs, de l'accès au service ou de toutes les courses. `runtimeEnabled` reste `false`.

## Flux AURA / Alpes encore à traiter

| Réseau | Résultat de l'échantillon | Travail restant |
| --- | --- | --- |
| Cars Région Isère (38) — TripUpdates | 17 TripUpdates décodés ; aucun horaire statique associé par `datasetId` | Relier la publication exacte à la partie Isère de l'agrégat OùRA, puis contrôler `trip_id`, `route_id`, `stop_id`, séquences et dates |
| Cars Région Isère (38) — Service Alerts | 385 alertes décodées ; pas de TripUpdate | Classer les références d'arrêt/ligne et confirmer le périmètre ; ne pas compter comme horaires |
| Ruban (CAPI) | 10 TripUpdates sur 26 entités ; aucun horaire associé | Vérifier le `datasetId` et le miroir statique CAPI, puis comparer les identifiants de courses |
| TAC Mobilité Annemasse | 9 TripUpdates ; aucun horaire associé dans cet audit | Relier le flux au bon GTFS TAC et contrôler les IDs, sans assimiler le flux d'alertes à des horaires |
| Val d'Isère | 8 TripUpdates et 6 positions ; aucun horaire exact apparié | Vérifier le GTFS hiver de même période et les identifiants des courses |
| Valmobus / Valmorel | Échantillon vide (0 entité) | Garder désactivé ; retenter lors d'un service effectif et vérifier le calendrier saisonnier |
| Chamonix Mobilité | 160 TripUpdates, 6 positions et 3 alertes ; aucun horaire exact apparié | Faire correspondre le flux automne 2026 au GTFS valide pour la date d'exploitation ; vérifier les changements de période hivernale |
| ZOU Express | 671 TripUpdates ; pas de correspondance exacte trouvée | Isoler les lignes et les identifiants du flux correspondant aux ZIP ZOU Express publiés |
| ZOU Proximité | 656 TripUpdates ; pas de correspondance exacte trouvée | Appariement à reprendre une fois les miroirs régionaux et lignes 629/651/655 actualisés |

## SIRI et SIRI Lite

105 endpoints non-GTFS ont été interrogés sur 109 ressources recensées :

| Résultat | Nombre |
| --- | ---: |
| Réponse SIRI exploitable en échantillon | 4 |
| Accès ou paramètres requis (HTTP 401/405) | 22 |
| Réponse non confirmée (XML/JSON inattendu, vide ou incomplet) | 68 |
| Échec, notamment limitation ou erreur HTTP | 11 |

Les quatre réponses exploitables sont :
- SNCF SIRI-Lite Situation Exchange (XML) : `https://proxy.transport.data.gouv.fr/resource/sncf-siri-lite-situation-exchange`.
- TBM SIRI-Lite General Message : `https://www.data.gouv.fr/api/1/datasets/r/b56df549-5b02-4c58-b7d1-449caefe2ff8`.
- TBM SIRI-Lite Estimated Timetable : `https://www.data.gouv.fr/api/1/datasets/r/06259851-246e-4f1e-ad30-644cd2cd29af`.
- TBM SIRI-Lite Stop Monitoring : `https://www.data.gouv.fr/api/1/datasets/r/1365146c-ffd0-4b3b-aa66-3cbef7440b7b`.

Une réponse HTTP 401/405 est traitée comme une exigence d'accès ou de requête, pas comme un flux immédiatement exploitable. Les quatre échantillons SIRI ne sont pas activés : il faut documenter les paramètres, authentifications, identifiants d'arrêt, cadence et contrat d'accès avant intégration.

## Décisions et prochaines actions

1. Prioriser les flux AURA/Alpes ci-dessus, en commençant par Isère, Ruban, TAC et les réseaux saisonniers actuellement en service.
2. Ne pas réimporter un réseau dont l'horaire est déjà présent via OùRA, JVMALIN ou un autre agrégat ; ne créer un miroir unitaire que si un manque réel de lignes/courses est prouvé.
3. Enregistrer pour chaque appariement le `datasetId`, l'origine du ZIP statique, les identifiants concordants, la fraîcheur de l'échantillon et les erreurs restantes.
4. Conserver les flux uniquement candidats (`runtimeEnabled: false`) tant que le test moteur et les conditions d'exploitation ne sont pas validés.
5. Rejouer l'audit sur les flux saisonniers au début de leur période de service et après chaque renouvellement de calendrier.

## Artefact source

Les rapports détaillés `gaps.json`, `api-samples/report.json`, `api-samples/realtime-pairing.json`, `siri-samples/report.json` et les échantillons Protobuf/XML/JSON sont conservés dans l'artefact GitHub Actions `national-gtfs-gap-candidates` du workflow `PAN GTFS gap batch` (run 72 du 6 décembre 2026).