# Priorités escargot AURA — 12/12/2026

Recentrage demandé : AURA d'abord, puis départements directement limitrophes, puis couronnes successives. Suspendre les audits Nord non prioritaires.

Audit réseau antérieur : docs/VERIFICATION-RESEAUX.md a été généré le 10/12/2026. Ses totaux sont historiques et ne décrivent pas les horaires publiés depuis le 11/12.

## 1. Proxim'iTi (74) — défaut confirmé, intégration à faire

- La page officielle des horaires, mise à jour le 11/12/2026 à 17:20, publie la fiche complète 460/461 Bonneville–St-Pierre-en-Faucigny–Glières-Val-de-Borne–Grand-Bornand–La Clusaz, en vigueur dès le 14/12/2026 : https://www.proximiti.fr/vos-deplacements/horaires-a-telecharger/
- Fiche officielle et horaires par périodes : https://www.proximiti.fr/wp-content/uploads/2026/12/460-461-horaires20261214.pdf
- Calendrier officiel des périodes (déc. 2026–juil. 2027) : https://www.proximiti.fr/wp-content/uploads/2026/12/Pages-de-calendrier-122026-072027.pdf
- Lignes 460 et 461 : l'enregistrement est obligatoire aux arrêts sur demande et aux correspondances garanties sur demande. La fiche précise jusqu'à 2 h avant le départ pour la 460 et jusqu'à 5 min pour la 461. Ne pas afficher un arrêt réservé comme trajet garanti sans signaler cette condition.
- Vérification réelle complémentaire : BusCheckIn officiel, lundi 14/12/2026, Bonneville Gare, affichait la ligne 461 à 07:35 et 08:10 vers La Clusaz Gare routière. Aucun enregistrement n'a été soumis.
- État du code embarqué : le moteur Proxim'iTi spécial ne déclare que 360 et 380 (transport-mission-hub.js, P.proximiti360/P.proximiti380). Le GTFS data/gtfs/proximiti-bonneville.zip n'a pas de calendar.txt; calendar_dates.txt ne contient que deux exceptions positives, le 29/03/2027 et le 12/12/2027. Ses courses 460/461 ne couvrent que des segments incomplets et ne donnent pas les trajets de la nouvelle fiche dès le 14/12. Une activation par simple extension de calendrier serait erronée.
- Suite requise : intégrer les courses 460/461 depuis la fiche officielle et son calendrier, réutiliser les arrêts et coordonnées existants lorsqu'ils correspondent, traiter la gare routière de La Clusaz (absente du GTFS actuel) avec une source géographique vérifiée, représenter explicitement les réservations, puis vérifier en réel plusieurs dates/périodes et les correspondances avec les autres GTFS. Tant que cela n'est pas fait, la couverture Proxim'iTi 460/461 reste **non intégrée**.

## 2. Bourg-Saint-Maurice (73)

https://transport.data.gouv.fr/datasets/navettes-bourg-saint-maurice?locale=fr était expiré le 04/12/2026. La Ronde est annoncée gratuite du lundi au samedi jusqu'au 12/12/2026 : https://www.lesarcs.com/fr/guide-pratique-les-arcs/se-deplacer-et-se-stationner/navettes-bourg-saint-maurice. Relever des horaires actuellement valides avant toute intégration.

## 3. Valmobus (73)

L'archive manquait à l'audit et la ressource GTFS était en erreur de validation le 19/11 : https://transport.data.gouv.fr/datasets/horaires-theoriques-et-temps-reel-de-la-station-de-ski-valmorel-gtfs-gtfs-rt. Le site officiel annonce des navettes gratuites : https://www.valmorel.com/guide-et-infos-pratiques/navettes/. Vérifier les horaires hiver 2026/2027, sans réutiliser une grille ancienne.

## 4. Colette Saisies (73)

Le calendrier connu expirait le 28/08/2026. Rechercher une source hiver 2026/2027 et vérifier les PR existantes avant d'en créer une autre.

## Journal de vérification — 12/12/2026

Les horaires et dates ci-dessus ont été vérifiés auprès des pages et documents officiels cités. Le résultat réel dans BusCheckIn confirme les départs du 14/12, mais ne valide pas toute l'offre ni toutes les périodes. Aucune modification du GTFS ni aucun déploiement Proxim'iTi n'est contenu dans cette mise à jour documentaire. La carte GitHub est reconstruite automatiquement lors des changements du dépôt; sa reconstruction ne constitue pas, à elle seule, une validation des courses ou des marches.
