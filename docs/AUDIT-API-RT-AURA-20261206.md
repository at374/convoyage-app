# Audit prioritaire des API temps réel AURA — 6 décembre 2026

## Objet

Poursuivre la priorité demandée : raccorder les API officielles avant d'ajouter de nouvelles archives horaires. Cet audit distingue la présence d'un endpoint, sa disponibilité annoncée, l'existence d'un GTFS statique correspondant et la validation réelle des identifiants. Aucun flux n'est activé par ce document.

## État constaté dans le dépôt

La carte publiée sur `main` à 22:37 le 6 décembre 2026 contient 850 fichiers horaires valides, dont 705 marqués comme branchés au moteur et 145 non branchés. Les quatre réseaux ci-dessous disposent déjà d'une archive statique sur la carte : le travail prioritaire n'est donc pas de rajouter un ZIP en doublon, mais de contrôler la fraîcheur et de faire correspondre les API temps réel aux identifiants GTFS.

| Réseau | Archive actuellement présente sur la carte | État moteur | Fin de calendrier vue sur la carte |
|---|---|---:|---:|
| Cars Région Isère | `cars-region-isere.zip` | branché | 31/08/2027 |
| TAC Annemasse | `tac-annemasse.zip` | branché | 31/12/2027 |
| Ruban Bourgoin-Jallieu | `ruban-bourgoin.zip` | branché | 28/08/2027 |
| Chamonix | `chamonix-bus.zip` et `reseau-urbain-chamonix.zip` (deux entrées à dédoublonner) | branché | 18/12/2026 |

## API officielles repérées

### 1. Cars Région Isère (priorité AURA)

- GTFS statique récent : période annoncée du 26/11/2026 au 31/08/2027, dernière mise à jour annoncée le 02/12/2026.
- GTFS-RT TripUpdates : `https://api.oura3.cityway.fr/dataflow/horaire-tr/download?dataFormat=GTFS-RT&dataProfil=OPENDATA&provider=ISERE`
- GTFS-RT Service Alerts : `https://api.oura3.cityway.fr/dataflow/info-transport/download?dataFormat=GTFS-RT&dataProfil=OPENDATA&provider=ISERE`
- L'audit PAN du 06/12 avait décodé 17 TripUpdates sans appariement exact au GTFS alors utilisé. Il faut impérativement rejouer l'appariement sur l'archive statique republiée le 02/12, puis vérifier `trip_id`, `route_id`, `stop_id`, séquences et dates. Ne pas supposer que le nouvel horaire résout automatiquement le décalage d'identifiants.

Source : https://transport.data.gouv.fr/datasets/reseau-interurbain-cars-region-isere-38-1

### 2. TAC Mobilité — Annemasse

- GTFS statique : publication du 03/11/2026, calendrier annoncé jusqu'au 31/12/2027.
- GTFS-RT Service Alerts : `https://proxy.transport.data.gouv.fr/resource/annemasse-tp2a-gtfs-rt-alerts`
- GTFS-RT TripUpdates : `https://proxy.transport.data.gouv.fr/resource/tac-annemasse-gtfs-rt-trip-update`
- La page PAN indique une forte disponibilité et une conformité globale de 100 %. L'audit interne précédent n'avait cependant relevé que 9 TripUpdates sans correspondance exacte au GTFS comparé. Refaire le test sur `tac-annemasse.zip` avant tout branchement temps réel.

Source : https://transport.data.gouv.fr/datasets/offre-de-transports-reseau-tac-annemasse-agglo

### 3. Ruban — CAPI / Bourgoin-Jallieu

- GTFS statique présent dans le dépôt et déjà branché ; calendrier sur la carte jusqu'au 28/08/2027.
- GTFS-RT TripUpdates + VehiclePositions : `https://app.pysae.com/api/v2/groups/keolis-9cc4/gtfs-rt`
- Le producteur annonce une actualisation temps réel toutes les deux minutes. Le flux a fourni 10 TripUpdates sur 26 entités dans le précédent échantillon, mais aucun appariement exact n'a été démontré.
- Le portail signale une disponibilité dégradée / ressource statique temporairement non disponible sur la vue consultée. Vérifier le téléchargement courant du GTFS et identifier précisément le jeu statique correspondant avant de conclure.

Source : https://transport.data.gouv.fr/datasets/reseau-ruban

### 4. Chamonix Mobilité

- GTFS statique de la saison automne : période du 07/08/2026 au 18/12/2026, 23 lignes et environ 258 arrêts.
- GTFS-RT TripUpdates + VehiclePositions + ServiceAlerts : `https://api.pysae.com/api/v4/groups/chamonix-bus/gtfs-rt`
- Le flux est annoncé disponible quotidiennement, mais le rapport de validation PAN du 06/12 présente des identifiants de courses qui ne correspondent pas au GTFS (dont 59 erreurs de `trip_id` dans le relevé détaillé consulté).
- Ne pas activer les mises à jour de courses tant que l'opérateur n'a pas réaligné les identifiants ou tant qu'une table de correspondance fiable n'a pas été démontrée. Vérifier aussi la bascule de calendrier après le 18/12/2026.
- La carte comporte deux entrées Chamonix ; confirmer si les deux archives sont des services distincts ou des doublons avant toute consolidation.

Sources :
- https://transport.data.gouv.fr/datasets/gtfs-reseau-chamonix-mobilite
- https://transport.data.gouv.fr/resources/84231

## 5. STAS — Saint-Étienne Métropole

- Le catalogue officiel affiche un GTFS mis à jour le 02/12/2026, valable du 02/12/2026 au 28/02/2027.
- Le flux GTFS-RT publie des `trip_updates`, avec une disponibilité affichée de 99,8 % et 222 avertissements de validation lors de la consultation.
- Endpoint officiel relevé : `https://bus-prod.saint-etienne-metropole.fr/Public/stas/api/horraires_tc/GTFS-RT.pb`
- Le ZIP direct `reseau-urbain-stas.zip` est déjà présent sur la carte mais était encore `moteur: false`. La PR nº 656 remplace l'ancien fichier référencé dans l'entrée moteur STAS par ce ZIP actualisé. Le contrôle doit confirmer que les identifiants de courses du flux RT correspondent à cette archive du 02/12.

Source : https://transport.data.gouv.fr/datasets/horaires-du-reseau-stas?locale=fr

## 6. T2C — Clermont Auvergne Métropole

- Le catalogue officiel affiche un GTFS mis à jour le 02/12/2026, valable du 09/11/2026 au 14/02/2027.
- Un flux GTFS-RT TripUpdates est publié via le proxy national : `https://proxy.transport.data.gouv.fr/resource/t2c-clermont-gtfs-rt-trip-update`
- Le flux affiche 100 % de disponibilité mais 388 erreurs de validation dans le catalogue consulté. Cette disponibilité ne prouve donc pas que chaque mise à jour est correctement associable à un voyage du GTFS.
- La PR nº 656 remplace l'ancien fichier référencé dans l'entrée moteur T2C par `reseau-urbain-t2c.zip`. Rejouer l'appariement trip/route/stop/date sur cette version du 02/12 avant de consommer les retards.

Source : https://transport.data.gouv.fr/datasets/syndicat-mixte-des-transports-en-commun-de-lagglomeration-clermontoise-smtc-ac-reseau-t2c-gtfs-gtfs-rt

## Ordre de travail recommandé

1. **Cars Région Isère** : télécharger le GTFS republié le 02/12, comparer l'ensemble des IDs avec le flux TripUpdates et ServiceAlerts. C'est le meilleur candidat pour une première intégration après appariement.
2. **TAC** : contrôler le flux TripUpdates et les alertes sur le GTFS TAC actuellement branché ; séparer les alertes (pouvant être utiles même sans TripUpdates) des retards par course.
3. **Ruban** : vérifier disponibilité réelle de l'archive statique et reconstruire l'appariement par fournisseur/jeu de données. Le flux temps réel annoncé toutes les deux minutes ne suffit pas à lui seul.
4. **Chamonix** : conserver le temps réel désactivé tant que les IDs de courses ne concordent pas ; préparer le contrôle de changement de saison.

## Garde-fous d'intégration

- Une réponse HTTP disponible ne signifie pas que les données sont exploitables.
- Ne pas mélanger GTFS-RT Alerts, TripUpdates et VehiclePositions : chacun a son propre usage.
- Une mise à jour ne s'applique à un trajet que si le lien par identifiants officiels est prouvé ; les rapprochements par simple nom de ligne sont insuffisants.
- Enregistrer la fraîcheur, le dernier succès, les erreurs de parsing et le taux d'appariement.
- Conserver les horaires programmés si le flux temps réel est indisponible ; ne jamais présenter une heure statique comme une heure temps réel.
- Aucun doublon de ZIP et aucun nouvel identifiant moteur ne doivent être ajoutés sans validation de courses à venir dans le moteur.

## Périmètre de ce changement

Documentation d'audit uniquement. Aucun endpoint n'est activé, aucun secret ajouté, aucun déploiement lancé et aucun horaire de production modifié.
