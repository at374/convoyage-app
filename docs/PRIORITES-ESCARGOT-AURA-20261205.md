# Priorités escargot AURA — 12/12/2026

Recentrage demandé : AURA d'abord, puis départements directement limitrophes, puis couronnes successives. Suspendre les audits Nord non prioritaires.

Audit réseau antérieur : docs/VERIFICATION-RESEAUX.md a été généré le 10/12/2026. Ses totaux sont historiques et ne décrivent pas les horaires publiés depuis le 11/12.

## 1. Proxim'iTi (74) — lignes 460/461 intégrées

- PR #853 fusionnée le 12/12/2026. Les horaires officiels des lignes 460/461 à compter du 14/12 et leur calendrier saisonnier de 193 jours (jusqu'au 10/07/2027) sont chargés par le moteur.
- Contrôle réel : BusCheckIn affichait à Bonneville Gare les départs 07:35 et 08:10 le lundi 14/12, vers La Clusaz Gare routière. Le moteur produit les arrivées officielles 09:00 et 09:35.
- Contrôle du routeur piéton réel sur les coordonnées publiées : 123 m / 87 s à l'approche et 74 m / 54 s en sortie, 197 m cumulés. La faisabilité d'une mission reste calculée à partir de ses propres adresses et des réservations requises.
- Le flux GTFS historique ne remplace pas les horaires 360/380 dont la grille expire le 12/12. Ne pas annoncer l'ensemble du réseau Proxim'iTi comme couvert.

## 2. Bourg-Saint-Maurice (73) — sources d'hiver à rapprocher

- L'archive navettes-bourg-saint-maurice.zip expire le 04/12/2026. Elle ne doit pas servir de référence pour les courses d'hiver.
- La carte intègre déjà des flux d'hiver séparés vérifiés pour le Funiculaire, Bourg–Landry, Bourg–Séez et plusieurs liaisons Cars Région (S80/S81). L'ancien flux communal reste donc affiché comme expiré.
- La page officielle des navettes Les Arcs publie maintenant les nouvelles grilles La Ronde A/B du 12/12/2026 au 24/04/2027, tous les jours : https://www.lesarcs.com/fr/guide-pratique-les-arcs/se-deplacer-et-se-stationner/navettes-bourg-saint-maurice
- Suite : rapprocher les arrêts A/B des identifiants et coordonnées existants, puis contrôler dates, sens, premiers/derniers départs et exceptions sur la page officielle. Ne pas prolonger le calendrier de l'ancienne archive.

## 3. Valmobus (73) — nouvelle grille officielle publiée, intégration restante

- La page officielle de Valmorel affiche les horaires hiver 2026–2027 : https://www.valmorel.com/guide-et-infos-pratiques/navettes/
- Le plan horaire Valmobus mis à jour en décembre 2026 détaille les lignes 1 et 2 du 19/12/2026 au 10/04/2027, la ligne 2 bis jusqu'au 07/03, et la ligne 3 du 20/12 au 09/04. Pour la ligne 3, les colonnes surlignées ne circulent que du 20/12 au 03/01 et cette ligne ne circule pas le samedi. Source : https://www.valmorel.com/wp-content/uploads/2026/12/Plan-valmo-bus-web.pdf
- Le plan d'hiver territorial décrit aussi Vallée’BUS (ligne 5, payante), la ligne des Cimes et les navettes de Nâves : https://www.valmorel.com/wp-content/uploads/2026/12/Plan-A3-navettes-hiver-2026-2027-VF.pdf
- État réel dans le dépôt : le flux Zenbus est en erreur (« aucune course ») et le fichier data/gtfs/valmobus-valmorel.zip manque. Aucune de ces grilles papier ne doit être déclarée raccordée tant que les arrêts, horaires, périodes, sens et marches vers les quais n'ont pas été vérifiés.

## 4. Colette Saisies (73)

Le calendrier connu expirait le 28/08/2026. Rechercher une source hiver 2026/2027 et vérifier les PR existantes avant d'en créer une autre.

## Journal de vérification — 12/12/2026

- Proxim’iTi : PR #853 fusionnée ; workflows de tests de code, transport, GPS, marche IGN et carte validés. La page BusCheckIn réelle confirme les 07:35 et 08:10 du 14/12 à Bonneville Gare. Le routeur Valhalla réel a retourné 123 m + 74 m pour les coordonnées de contrôle.
- Valmorel : la page officielle et le PDF d’hiver 2026–2027 ont été relus le 12/12. Le build GTFS courant indique toujours « aucune course » et l’archive `data/gtfs/valmobus-valmorel.zip` est absente ; l’intégration reste à faire.
- Bourg-Saint-Maurice : la page officielle montre les nouvelles grilles A/B d’hiver à partir du 12/12. L’archive GTFS existante s’arrête au 04/12 ; les flux hiver distincts déjà publiés ne justifient pas de prolonger ce fichier.
- Cette mise à jour corrige la carte et la feuille de route avec ces états vérifiés. Elle ne modifie aucun horaire de transport ni aucun moteur.
