# Audit GTFS-RT Citéa — Valence Romans — 6 décembre 2026

## Référence statique utilisée par Convoyage Ultra

Le moteur a déjà un fournisseur Citéa branché sur `citea-valence.zip`.

État du manifeste de l'application (généré le 06/12/2026 à 19:45 UTC) :
- origine : `https://www.data.gouv.fr/api/1/datasets/r/46bf6b5c-68c1-4198-a982-caeee88540a3`
- 293 lignes, 30 101 courses, 2 205 arrêts
- période observée sur la carte : premier service le 26/11/2026, fin de calendrier le 27/06/2027
- fournisseur du hub : `citea`, bounds `[44.85, 4.80, 45.10, 5.15]`

Le portail officiel expose une nouvelle ressource statique `gtfs-nov26-juin27-ncv.zip`, publiée le 30/11/2026, valide du 26/11/2026 au 27/06/2027. Elle est cohérente en période avec le flux actuellement servi par l'application.

Source : https://transport.data.gouv.fr/datasets/ce-jeu-de-donnees-contient-la-liste-des-arrets-des-horaires-et-des-parcours-theoriques-du-reseau-de-transport-urbain-et-interurbain-de-vrm

## Trois ressources GTFS-RT officielles

| Type | Endpoint |
|---|---|
| TripUpdates | https://proxy.transport.data.gouv.fr/resource/citea-valence-gtfs-rt-trip-update |
| VehiclePositions | https://proxy.transport.data.gouv.fr/resource/citea-valence-gtfs-rt-vehicle-position |
| ServiceAlerts | https://proxy.transport.data.gouv.fr/resource/citea-valence-gtfs-rt-service-alert |

## Indicateurs du portail au 06/12/2026

- GTFS statique : disponibilité 98,7 %, dernière modification du contenu 30/11, 192 informations de validation.
- TripUpdates : disponibilité 99,9 %, 8 erreurs de validation affichées sur la page française.
- VehiclePositions : disponibilité 100 %, aucune erreur détectée sur la page.
- ServiceAlerts : disponibilité 100 %, aucune erreur détectée sur la page.
- Le portail a adressé une notification de qualité concernant Trip Update / Vehicle Position le 27/11/2026 à 08:15 Europe/Paris.

La disponibilité mesure la récupération du flux. Elle ne prouve pas qu'un `trip_id`, `route_id` ou `stop_id` de l'instantané s'associe au GTFS du moteur.

## Appariement encore à réaliser

Un téléchargement direct des instantanés binaires GTFS-RT n'a pas pu être obtenu pendant ce contrôle. Il n'y a donc pas encore de preuve d'appariement en direct avec `citea-valence.zip`.

Ordre de validation conseillé pendant les heures de service :
1. Capturer simultanément le GTFS statique courant et les trois messages GTFS-RT, conserver le timestamp d'en-tête protobuf.
2. Pour TripUpdates, vérifier `trip_id`, `route_id`, `start_date`, `start_time`, puis les `stop_id` et leurs séquences ; ne retenir que les courses présentes dans le GTFS et dont la date de service est active.
3. Pour VehiclePositions, contrôler le lien vers la course, l'arrêt courant et la position par rapport au tracé/aux arrêts.
4. Pour ServiceAlerts, vérifier les références aux lignes et arrêts ; une alerte peut être utile même si aucune TripUpdate n'est disponible, mais ne doit pas créer un retard horaire.
5. Refaire l'échantillonnage à plusieurs moments d'une journée, y compris pendant une période de pointe, et relever la fraîcheur, les entités non appariées et les erreurs de validation.

## Décision actuelle

**Bon candidat à l'activation, mais temps réel non activé.** Le GTFS statique est déjà intégré et son calendrier est cohérent avec la publication officielle récente. Les endpoints RT sont clairement publiés et affichent une disponibilité élevée. Il manque encore un échantillon décodé pendant le service démontrant une correspondance exacte des identifiants avec `citea-valence.zip`.

Aucun fournisseur, secret, horaire statique ou déploiement n'est modifié par cet audit.
