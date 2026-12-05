# Sambre-Avesnois — audit 2026-12-05

Suite de e040666 (Cambrai/Caudrésis). Aucun raccordement activé.

## STIBUS
- Producteur : https://transport.data.gouv.fr/datasets/lot-gtfs-stibus ; période annoncée 01/09/2026–02/07/2027.
- Ressource https://transport.data.gouv.fr/resources/84240 : 2,14 Mo, 115 routes, 2019 courses avec headsign et shapes, validité calculée jusqu'au 31/08/2027. Rapport PAN du 01/10/2026 : stops.txt ligne 796, place_1HAMS (1ER HAMEAU), erreur de désérialisation CSV (fin de ligne prématurée), compteurs arrêts à zéro non interprétables comme absence réelle. Aucun fichier transfers ni fares déclaré. Inspecter le ZIP courant avant toute correction, vérifier largeur des lignes et intégrité des références stop_id, parent_station, stop_times. Ne pas supprimer aveuglément les arrêts ni inventer de coordonnées.
- Horaires officiels : https://www.stibus.fr/fiches-horaires/ (rentrée 2026). Tarifs : https://www.sncf-connect.com/catalogue/description/reseau-stibus (unité 1,30 EUR, VDUO 2 EUR) ; https://www.stibus.fr/la-citadine/ (navette 0,50 EUR). TAD Filobus sur réservation : https://www.stibus.fr/ ; ne jamais confirmer sans réservation.
- Perturbations : https://www.stibus.fr/informations-passagers/ ; vérifier au jour du trajet.

## Avesnois
Inventaire régional : https://transport.data.gouv.fr/datasets/departement/59?format=GTFS&locale=fr&type=public-transit ; distinguer réseau interurbain Nord et STIBUS, éviter doublons et appliquer les tarifs selon périmètre. Ligne 952 à vérifier sur horaires officiels courants (ne pas réutiliser la grille 952E expirée au 31/08/2026). Tester Maubeuge gare–Hautmont, Jeumont, Aulnoye-Aymeries, puis Avesnes et Fourmies avec calendriers semaine/samedi/dimanche et marches exactes.

## État
Recherche GitHub stibus : seulement correspondances partielles Bastibus dans les résultats consultés, absence de raccordement exact à confirmer par lecture du manifeste complet. Rapport PAN consulté, ZIP non inspecté, tests moteur non exécutés. Aucun changement de carte, aucun déploiement. Bloquer activation jusqu'à validation des arrêts et calendriers.
