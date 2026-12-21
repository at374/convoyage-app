# OTP2 réel — graphe AURA–Suisse construit et interrogé

Généré automatiquement le 2026-12-21T13:47:46.505Z sur un serveur GitHub Actions (gratuit, aucun déploiement).
Jour testé : **2026-12-22**, départ à partir de 08:00 (heure de Paris). Horaires GTFS planifiés, pas de temps réel.

## Construction du graphe

- Image OTP2 : `docker.io/opentripplanner/opentripplanner:2.10.0`
- Durée de construction : 250 s
- Mémoire maximale observée : 12.05GiB
- Taille du graphe : 496 Mo
- Plus petit tas Java testé qui charge le graphe et répond : -Xmx3g (essais 3g, 4g, 6g, 8g)
- Mémoire du serveur après chargement : 2.391GiB ; après les recherches : 2.415GiB

## OpenStreetMap

- https://download.geofabrik.de/europe/france/rhone-alpes-latest.osm.pbf — 511 Mo, SHA-256 `0f84467e9f7690ce31b40285ccdfd5628dbd7605d97038bfd08ff08ef3aec616`, modifié Mon, 21 Dec 2026 00:40:38 GMT
- https://download.geofabrik.de/europe/switzerland-latest.osm.pbf — 528 Mo, SHA-256 `8d80996d13821f57132454e85ab79ffe133d90846c58ad285563b5e02b24118b`, modifié Mon, 21 Dec 2026 00:00:26 GMT
- Extrait utilisé : 97 Mo (rectangle 4.65,45.00,6.75,46.60, voies et quais seulement). Licence ODbL, © contributeurs OpenStreetMap.

## Flux GTFS

| Flux | État | Validité | Courses le jour testé | Tarifs dans le flux | SHA-256 de l’archive officielle |
|---|---|---|---|---|---|
| sibra-annecy | importé | 20261204 → 20270207 | 1676 | non | `49adaef2ddc21dfc…` |
| tac-annemasse | importé | 20261103 → 20271231 | 383 | non | `6d0d79006fabde01…` |
| tcl-lyon | importé | 20261218 → 20270828 | 18086 | oui | `b6f60402277b34a3…` |
| synchro-chambery | importé | 20261209 → 20270214 | 943 | non | `065c34cd6affcd60…` |
| ondea-grand-lac | importé | 20261017 → 20270331 | 306 | non | `0fe862ae28e21ab8…` |
| start-thonon | importé | 20261116 → 20270207 | 515 | non | `4ec8fa9c9ac88b2e…` |
| mreso-grenoble | importé | 20261217 → 20270418 | 4468 | oui | `63b83e39b688c706…` |
| flixbus | importé | 20261220 → 20270619 | 179 | non | `cc725c8e7ac154c0…` |
| blablacar-bus | importé | 20261221 → 20270106 | 101 | non | `876c1f14bbcba6b7…` |
| sncf | importé | 20261220 → 20270531 | 1446 | non | `243548ae6c32c6e0…` |
| oura-agregat | importé | 20261221 → 20280630 | 3899 | non | `d270c85472fbb23f…` |
| suisse-ski | importé | 20251214 → 20261217 | 0 | non | `c92ffbc8777ae7c5…` |

Adresses complètes, tailles et empreintes : `rapport-otp2-reel.json`.

## Axes testés

| Axe | Itinéraires OTP2 | Retenus par l’application | Meilleure durée | Erreur |
|---|---|---|---|---|
| Ambérieu-en-Bugey gare → Lyon Part-Dieu | 6 | 6 | 26 min |  |
| Lyon Part-Dieu → Ambérieu-en-Bugey gare | 3 | 3 | 26 min |  |
| Chambéry gare → Saint-Julien-en-Genevois gare | 2 | 2 | 126 min |  |
| Saint-Julien-en-Genevois gare → Chambéry gare | 1 | 1 | 126 min |  |
| Annecy gare → Genève Cornavin | 5 | 5 | 63 min |  |
| Genève Cornavin → Annecy gare | 6 | 6 | 59 min |  |
| Annecy gare → Annemasse gare | 2 | 2 | 59 min |  |
| Annemasse gare → Annecy gare | 3 | 3 | 51 min |  |
| Archamps Technopole → Genève Cornavin | 1 | 1 | 63 min |  |
| Genève Cornavin → Archamps Technopole | 2 | 2 | 65 min |  |
| Archamps Technopole → Annecy gare | 4 | 4 | 90 min |  |
| Genève Cornavin → Lausanne gare | 4 | 4 | 100 min |  |
| Grenoble gare → Chambéry gare | 4 | 4 | 53 min |  |
| Chambéry gare → Grenoble gare | 5 | 5 | 42 min |  |
| Échirolles (12 impasse de Lorraine) → Annecy gare | 3 | 3 | 110 min |  |
| Annecy gare → Échirolles (12 impasse de Lorraine) | 4 | 4 | 129 min |  |

Segments identiques fournis par deux exploitants (doublons de flux probables) : 1.

- Genève Cornavin → Lausanne gare — Bus|2026-12-22T08:00:00.000Z|2026-12-22T08:55:00.000Z : BlaBlaCar Bus / FlixBus-eu

Prix sur 55 itinéraires : 0 entièrement tarifés (grilles officielles), 2 partiellement, 53 sans prix confirmé. Aucun prix estimé.

### Ambérieu-en-Bugey gare → Lyon Part-Dieu

1. **08:00 → 08:30** (29 min, 0 correspondance(s), 67 m à pied) — Prix non confirmé
   - Marche 59 m (tracé OpenStreetMap, 12 points) : Point de départ 08:00 → Ambérieu-en-Bugey 08:02
   - Train K33 — SNCF VOYAGEURS — prix non confirmé : Ambérieu-en-Bugey 08:02 → Lyon Part Dieu 08:30
   - Marche 8 m (tracé OpenStreetMap, 3 points) : Lyon Part Dieu 08:30 → Point d’arrivée 08:30
2. **08:05 → 08:48** (42 min, 0 correspondance(s), 67 m à pied) — Prix non confirmé
   - Marche 59 m (tracé OpenStreetMap, 12 points) : Point de départ 08:05 → Ambérieu-en-Bugey 08:07
   - Train C18 — SNCF VOYAGEURS — prix non confirmé : Ambérieu-en-Bugey 08:07 → Lyon Part Dieu 08:48
   - Marche 8 m (tracé OpenStreetMap, 3 points) : Lyon Part Dieu 08:48 → Point d’arrivée 08:48
3. **08:26 → 08:53** (26 min, 0 correspondance(s), 67 m à pied) — Prix non confirmé
   - Marche 59 m (tracé OpenStreetMap, 12 points) : Point de départ 08:26 → Ambérieu-en-Bugey 08:28
   - Train K23 — SNCF VOYAGEURS — prix non confirmé : Ambérieu-en-Bugey 08:28 → Lyon Part Dieu 08:53
   - Marche 8 m (tracé OpenStreetMap, 3 points) : Lyon Part Dieu 08:53 → Point d’arrivée 08:53
4. **08:35 → 09:18** (42 min, 0 correspondance(s), 67 m à pied) — Prix non confirmé
   - Marche 59 m (tracé OpenStreetMap, 12 points) : Point de départ 08:35 → Ambérieu-en-Bugey 08:37
   - Train C18 — SNCF VOYAGEURS — prix non confirmé : Ambérieu-en-Bugey 08:37 → Lyon Part Dieu 09:18
   - Marche 8 m (tracé OpenStreetMap, 3 points) : Lyon Part Dieu 09:18 → Point d’arrivée 09:18
5. **08:55 → 09:22** (26 min, 0 correspondance(s), 67 m à pied) — Prix non confirmé
   - Marche 59 m (tracé OpenStreetMap, 12 points) : Point de départ 08:55 → Ambérieu-en-Bugey 08:57
   - Train K1+ — SNCF VOYAGEURS — prix non confirmé : Ambérieu-en-Bugey 08:57 → Lyon Part Dieu 09:22
   - Marche 8 m (tracé OpenStreetMap, 3 points) : Lyon Part Dieu 09:22 → Point d’arrivée 09:22
6. **09:02 → 09:30** (27 min, 0 correspondance(s), 67 m à pied) — Prix non confirmé
   - Marche 59 m (tracé OpenStreetMap, 12 points) : Point de départ 09:02 → Ambérieu-en-Bugey 09:04
   - Train P33 — SNCF VOYAGEURS — prix non confirmé : Ambérieu-en-Bugey 09:04 → Lyon Part Dieu 09:30
   - Marche 8 m (tracé OpenStreetMap, 3 points) : Lyon Part Dieu 09:30 → Point d’arrivée 09:30

### Lyon Part-Dieu → Ambérieu-en-Bugey gare

1. **08:07 → 08:34** (26 min, 0 correspondance(s), 67 m à pied) — Prix non confirmé
   - Marche 8 m (tracé OpenStreetMap, 3 points) : Point de départ 08:07 → Lyon Part Dieu 08:08
   - Train K23 — SNCF VOYAGEURS — prix non confirmé : Lyon Part Dieu 08:08 → Ambérieu-en-Bugey 08:33
   - Marche 59 m (tracé OpenStreetMap, 12 points) : Ambérieu-en-Bugey 08:33 → Point d’arrivée 08:34
2. **08:11 → 08:55** (43 min, 0 correspondance(s), 67 m à pied) — Prix non confirmé
   - Marche 8 m (tracé OpenStreetMap, 3 points) : Point de départ 08:11 → Lyon Part Dieu 08:12
   - Train C18 — SNCF VOYAGEURS — prix non confirmé : Lyon Part Dieu 08:12 → Ambérieu-en-Bugey 08:54
   - Marche 59 m (tracé OpenStreetMap, 12 points) : Ambérieu-en-Bugey 08:54 → Point d’arrivée 08:55
3. **08:37 → 09:05** (27 min, 0 correspondance(s), 67 m à pied) — Prix non confirmé
   - Marche 8 m (tracé OpenStreetMap, 3 points) : Point de départ 08:37 → Lyon Part Dieu 08:38
   - Train K1+ — SNCF VOYAGEURS — prix non confirmé : Lyon Part Dieu 08:38 → Ambérieu-en-Bugey 09:04
   - Marche 59 m (tracé OpenStreetMap, 12 points) : Ambérieu-en-Bugey 09:04 → Point d’arrivée 09:05

### Chambéry gare → Saint-Julien-en-Genevois gare

1. **09:10 → 11:16** (126 min, 1 correspondance(s), 485 m à pied) — Prix non confirmé
   - Marche 291 m (tracé OpenStreetMap, 43 points) : Point de départ 09:10 → Chambéry (Central Bus Station) 09:15
   - Bus FlixBus N706 — FlixBus-eu — prix non confirmé : Chambéry (Central Bus Station) 09:15 → Annecy (Central Bus Station) 10:00
   - Marche 22 m (tracé OpenStreetMap, 15 points) : Annecy (Central Bus Station) 10:00 → Gare Routière 10:00
   - Bus 272 — Cars Région Haute-Savoie — prix non confirmé : Gare Routière 10:15 → Centre 11:14
   - Marche 172 m (tracé OpenStreetMap, 23 points) : Centre 11:14 → Point d’arrivée 11:16
2. **09:58 → 12:25** (147 min, 2 correspondance(s), 603 m à pied) — Prix non confirmé
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Point de départ 09:58 → Chambéry - Challes-les-Eaux 09:59
   - Train 621B — SNCF VOYAGEURS — prix non confirmé : Chambéry - Challes-les-Eaux 09:59 → Annecy 10:38
   - Train L2 — SNCF VOYAGEURS — prix non confirmé : Annecy 10:44 → Annemasse 11:40
   - Train C43 — SNCF VOYAGEURS — prix non confirmé : Annemasse 12:05 → Saint-Julien-en-Genevois 12:18
   - Marche 570 m (tracé OpenStreetMap, 68 points) : Saint-Julien-en-Genevois 12:18 → Point d’arrivée 12:25

### Saint-Julien-en-Genevois gare → Chambéry gare

1. **09:12 → 11:18** (126 min, 1 correspondance(s), 603 m à pied) — Prix non confirmé
   - Marche 570 m (tracé OpenStreetMap, 68 points) : Point de départ 09:12 → Saint-Julien-en-Genevois 09:20
   - Train C33 — SNCF VOYAGEURS — prix non confirmé : Saint-Julien-en-Genevois 09:20 → Bellegarde 09:42
   - Train K11 — SNCF VOYAGEURS — prix non confirmé : Bellegarde 10:28 → Chambéry - Challes-les-Eaux 11:18
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Chambéry - Challes-les-Eaux 11:18 → Point d’arrivée 11:18

### Annecy gare → Genève Cornavin

1. **08:20 → 09:33** (73 min, 0 correspondance(s), 791 m à pied) — Prix non confirmé
   - Marche 261 m (tracé OpenStreetMap, 62 points) : Point de départ 08:20 → Annecy (Central Bus Station) 08:25
   - Bus FlixBus 1749 — FlixBus-eu — prix non confirmé : Annecy (Central Bus Station) 08:25 → Geneva (central bus station) 09:25
   - Marche 530 m (tracé OpenStreetMap, 49 points) : Geneva (central bus station) 09:25 → Point d’arrivée 09:33
2. **08:44 → 10:11** (87 min, 1 correspondance(s), 661 m à pied) — Prix non confirmé
   - Marche 54 m (tracé OpenStreetMap, 10 points) : Point de départ 08:44 → Annecy - Bus Station 08:45
   - Bus BlaBlaCar Bus — BlaBlaCar Bus — prix non confirmé : Annecy - Bus Station 08:45 → Geneva - Airport Bus Station 09:35
   - Marche 183 m (tracé OpenStreetMap, 35 points) : Geneva - Airport Bus Station 09:35 → Aéroport 09:38
   - Bus 274 — Cars Région Haute-Savoie — prix non confirmé : Aéroport 09:52 → Poste 10:05
   - Marche 424 m (tracé OpenStreetMap, 49 points) : Poste 10:05 → Point d’arrivée 10:11
3. **08:41 → 10:13** (92 min, 0 correspondance(s), 181 m à pied) — Prix non confirmé
   - Marche 177 m (tracé OpenStreetMap, 28 points) : Point de départ 08:41 → Annecy 08:44
   - Train L2 — SNCF VOYAGEURS — prix non confirmé : Annecy 08:44 → Genève Cornavin 10:13
   - Marche 4 m (tracé OpenStreetMap, 3 points) : Genève Cornavin 10:13 → Point d’arrivée 10:13
4. **09:10 → 10:43** (93 min, 1 correspondance(s), 630 m à pied) — Prix non confirmé
   - Marche 283 m (tracé OpenStreetMap, 74 points) : Point de départ 09:10 → Gare Routière 09:15
   - Bus 272 — Cars Région Haute-Savoie — prix non confirmé : Gare Routière 09:15 → Lancy Pont Rouge Gare-Etoile P+R 10:21
   - Marche 343 m (tracé OpenStreetMap, 27 points) : Lancy Pont Rouge Gare-Etoile P+R 10:21 → Lancy-Pont-Rouge 10:26
   - Train L4 — SNCF VOYAGEURS — prix non confirmé : Lancy-Pont-Rouge 10:37 → Genève Cornavin 10:43
   - Marche 4 m (tracé OpenStreetMap, 3 points) : Genève Cornavin 10:43 → Point d’arrivée 10:43
5. **10:00 → 11:03** (63 min, 0 correspondance(s), 791 m à pied) — Prix non confirmé
   - Marche 261 m (tracé OpenStreetMap, 62 points) : Point de départ 10:00 → Annecy (Central Bus Station) 10:05
   - Bus FlixBus N706 — FlixBus-eu — prix non confirmé : Annecy (Central Bus Station) 10:05 → Geneva (central bus station) 10:55
   - Marche 530 m (tracé OpenStreetMap, 49 points) : Geneva (central bus station) 10:55 → Point d’arrivée 11:03

### Genève Cornavin → Annecy gare

1. **08:00 → 09:20** (80 min, 1 correspondance(s), 504 m à pied) — Prix non confirmé
   - Marche 4 m (tracé OpenStreetMap, 3 points) : Point de départ 08:00 → Genève Cornavin 08:01
   - Train L4 — SNCF VOYAGEURS — prix non confirmé : Genève Cornavin 08:01 → Annemasse 08:25
   - Marche 446 m (tracé OpenStreetMap, 49 points) : Annemasse 08:25 → Annemasse 08:30
   - Bus BlaBlaCar Bus — BlaBlaCar Bus — prix non confirmé : Annemasse 08:35 → Annecy - Bus Station 09:20
   - Marche 54 m (tracé OpenStreetMap, 10 points) : Annecy - Bus Station 09:20 → Point d’arrivée 09:20
2. **08:37 → 09:35** (59 min, 0 correspondance(s), 566 m à pied) — Prix non confirmé
   - Marche 512 m (tracé OpenStreetMap, 49 points) : Point de départ 08:37 → Geneva - Bus Station 08:45
   - Bus BlaBlaCar Bus — BlaBlaCar Bus — prix non confirmé : Geneva - Bus Station 08:45 → Annecy - Bus Station 09:35
   - Marche 54 m (tracé OpenStreetMap, 10 points) : Annecy - Bus Station 09:35 → Point d’arrivée 09:35
3. **08:46 → 09:54** (68 min, 0 correspondance(s), 793 m à pied) — Prix non confirmé
   - Marche 532 m (tracé OpenStreetMap, 50 points) : Point de départ 08:46 → Geneva (central bus station) 08:55
   - Bus FlixBus 1726 — FlixBus-eu — prix non confirmé : Geneva (central bus station) 08:55 → Annecy (Central Bus Station) 09:50
   - Marche 261 m (tracé OpenStreetMap, 62 points) : Annecy (Central Bus Station) 09:50 → Point d’arrivée 09:54
4. **09:00 → 10:36** (96 min, 1 correspondance(s), 586 m à pied) — Prix non confirmé
   - Marche 4 m (tracé OpenStreetMap, 3 points) : Point de départ 09:00 → Genève Cornavin 09:01
   - Train L4 — SNCF VOYAGEURS — prix non confirmé : Genève Cornavin 09:01 → Lancy-Pont-Rouge 09:06
   - Marche 299 m (tracé OpenStreetMap, 18 points) : Lancy-Pont-Rouge 09:06 → Lancy Pont Rouge Gare-Etoile P+R 09:10
   - Bus 272 — Cars Région Haute-Savoie — prix non confirmé : Lancy Pont Rouge Gare-Etoile P+R 09:25 → Gare Routière 10:32
   - Marche 283 m (tracé OpenStreetMap, 74 points) : Gare Routière 10:32 → Point d’arrivée 10:36
5. **09:15 → 10:39** (84 min, 1 correspondance(s), 416 m à pied) — Prix non confirmé
   - Marche 4 m (tracé OpenStreetMap, 3 points) : Point de départ 09:15 → Genève Cornavin 09:16
   - Train L4 — SNCF VOYAGEURS — prix non confirmé : Genève Cornavin 09:16 → Annemasse 09:40
   - Marche 151 m (tracé OpenStreetMap, 21 points) : Annemasse 09:40 → Annemasse (Bus Station) 09:42
   - Bus FlixBus N1156 — FlixBus-eu — prix non confirmé : Annemasse (Bus Station) 09:55 → Annecy (Central Bus Station) 10:35
   - Marche 261 m (tracé OpenStreetMap, 62 points) : Annecy (Central Bus Station) 10:35 → Point d’arrivée 10:39
6. **09:06 → 10:39** (93 min, 0 correspondance(s), 793 m à pied) — Prix non confirmé
   - Marche 532 m (tracé OpenStreetMap, 50 points) : Point de départ 09:06 → Geneva (central bus station) 09:15
   - Bus FlixBus N1156 — FlixBus-eu — prix non confirmé : Geneva (central bus station) 09:15 → Annecy (Central Bus Station) 10:35
   - Marche 261 m (tracé OpenStreetMap, 62 points) : Annecy (Central Bus Station) 10:35 → Point d’arrivée 10:39

### Annecy gare → Annemasse gare

1. **08:41 → 09:42** (61 min, 0 correspondance(s), 191 m à pied) — Prix non confirmé
   - Marche 177 m (tracé OpenStreetMap, 28 points) : Point de départ 08:41 → Annecy 08:44
   - Train L2 — SNCF VOYAGEURS — prix non confirmé : Annecy 08:44 → Annemasse 09:42
   - Marche 14 m (tracé OpenStreetMap, 4 points) : Annemasse 09:42 → Point d’arrivée 09:42
2. **09:41 → 10:40** (59 min, 0 correspondance(s), 191 m à pied) — Prix non confirmé
   - Marche 177 m (tracé OpenStreetMap, 28 points) : Point de départ 09:41 → Annecy 09:44
   - Train L2 — SNCF VOYAGEURS — prix non confirmé : Annecy 09:44 → Annemasse 10:40
   - Marche 14 m (tracé OpenStreetMap, 4 points) : Annemasse 10:40 → Point d’arrivée 10:40

### Annemasse gare → Annecy gare

1. **08:01 → 09:08** (67 min, 1 correspondance(s), 191 m à pied) — Prix non confirmé
   - Marche 14 m (tracé OpenStreetMap, 4 points) : Point de départ 08:01 → Annemasse 08:02
   - Train C43 — SNCF VOYAGEURS — prix non confirmé : Annemasse 08:02 → La Roche-sur-Foron 08:19
   - Train C13 — SNCF VOYAGEURS — prix non confirmé : La Roche-sur-Foron 08:25 → Annecy 09:06
   - Marche 177 m (tracé OpenStreetMap, 28 points) : Annecy 09:06 → Point d’arrivée 09:08
2. **08:18 → 09:18** (60 min, 0 correspondance(s), 191 m à pied) — Prix non confirmé
   - Marche 14 m (tracé OpenStreetMap, 4 points) : Point de départ 08:18 → Annemasse 08:19
   - Train L2 — SNCF VOYAGEURS — prix non confirmé : Annemasse 08:19 → Annecy 09:16
   - Marche 177 m (tracé OpenStreetMap, 28 points) : Annecy 09:16 → Point d’arrivée 09:18
3. **08:29 → 09:20** (51 min, 0 correspondance(s), 486 m à pied) — Prix non confirmé
   - Marche 432 m (tracé OpenStreetMap, 46 points) : Point de départ 08:29 → Annemasse 08:35
   - Bus BlaBlaCar Bus — BlaBlaCar Bus — prix non confirmé : Annemasse 08:35 → Annecy - Bus Station 09:20
   - Marche 54 m (tracé OpenStreetMap, 10 points) : Annecy - Bus Station 09:20 → Point d’arrivée 09:20

### Archamps Technopole → Genève Cornavin

1. **08:09 → 09:13** (63 min, 1 correspondance(s), 878 m à pied) — Prix non confirmé
   - Marche 724 m (tracé OpenStreetMap, 83 points) : Point de départ 08:09 → Pont de Combe 08:19
   - Bus 4 — TAC Mobilités — prix non confirmé : Pont de Combe 08:19 → Annemasse Gare 08:45
   - Marche 150 m (tracé OpenStreetMap, 22 points) : Annemasse Gare 08:45 → Annemasse 08:47
   - Train L2 — SNCF VOYAGEURS — prix non confirmé : Annemasse 08:50 → Genève Cornavin 09:13
   - Marche 4 m (tracé OpenStreetMap, 3 points) : Genève Cornavin 09:13 → Point d’arrivée 09:13

### Genève Cornavin → Archamps Technopole

1. **08:15 → 09:21** (65 min, 1 correspondance(s), 883 m à pied) — Prix non confirmé
   - Marche 4 m (tracé OpenStreetMap, 3 points) : Point de départ 08:15 → Genève Cornavin 08:16
   - Train L4 — SNCF VOYAGEURS — prix non confirmé : Genève Cornavin 08:16 → Annemasse 08:40
   - Marche 142 m (tracé OpenStreetMap, 17 points) : Annemasse 08:40 → Annemasse Gare 08:41
   - Bus 4 — TAC Mobilités — prix non confirmé : Annemasse Gare 08:45 → Pont de Combe 09:12
   - Marche 737 m (tracé OpenStreetMap, 87 points) : Pont de Combe 09:12 → Point d’arrivée 09:21
2. **09:15 → 10:21** (65 min, 1 correspondance(s), 883 m à pied) — Prix non confirmé
   - Marche 4 m (tracé OpenStreetMap, 3 points) : Point de départ 09:15 → Genève Cornavin 09:16
   - Train L4 — SNCF VOYAGEURS — prix non confirmé : Genève Cornavin 09:16 → Annemasse 09:40
   - Marche 142 m (tracé OpenStreetMap, 17 points) : Annemasse 09:40 → Annemasse Gare 09:41
   - Bus 4 — TAC Mobilités — prix non confirmé : Annemasse Gare 09:45 → Pont de Combe 10:12
   - Marche 737 m (tracé OpenStreetMap, 87 points) : Pont de Combe 10:12 → Point d’arrivée 10:21

### Archamps Technopole → Annecy gare

1. **08:02 → 10:07** (125 min, 1 correspondance(s), 1106 m à pied) — Prix non confirmé
   - Marche 737 m (tracé OpenStreetMap, 87 points) : Point de départ 08:02 → Pont de Combe 08:12
   - Bus 4 — TAC Mobilités — prix non confirmé : Pont de Combe 08:12 → Les Mouilles 08:25
   - Marche 86 m (tracé OpenStreetMap, 26 points) : Les Mouilles 08:25 → Les Mouilles 08:26
   - Bus 272 — Cars Région Haute-Savoie — prix non confirmé : Les Mouilles 09:07 → Gare Routière 10:03
   - Marche 283 m (tracé OpenStreetMap, 74 points) : Gare Routière 10:03 → Point d’arrivée 10:07
2. **08:09 → 10:18** (129 min, 1 correspondance(s), 1051 m à pied) — Prix non confirmé
   - Marche 724 m (tracé OpenStreetMap, 83 points) : Point de départ 08:09 → Pont de Combe 08:19
   - Bus 4 — TAC Mobilités — prix non confirmé : Pont de Combe 08:19 → Annemasse Gare 08:45
   - Marche 150 m (tracé OpenStreetMap, 22 points) : Annemasse Gare 08:45 → Annemasse 08:47
   - Train L2 — SNCF VOYAGEURS — prix non confirmé : Annemasse 09:18 → Annecy 10:16
   - Marche 177 m (tracé OpenStreetMap, 28 points) : Annecy 10:16 → Point d’arrivée 10:18
3. **09:02 → 10:36** (94 min, 1 correspondance(s), 1078 m à pied) — Prix non confirmé
   - Marche 737 m (tracé OpenStreetMap, 87 points) : Point de départ 09:02 → Pont de Combe 09:12
   - Bus 4 — TAC Mobilités — prix non confirmé : Pont de Combe 09:12 → Cervonnex 09:31
   - Marche 58 m (tracé OpenStreetMap, 16 points) : Cervonnex 09:31 → Cervonnex 09:31
   - Bus 272 — Cars Région Haute-Savoie — prix non confirmé : Cervonnex 09:49 → Gare Routière 10:32
   - Marche 283 m (tracé OpenStreetMap, 74 points) : Gare Routière 10:32 → Point d’arrivée 10:36
4. **09:09 → 10:39** (90 min, 1 correspondance(s), 1113 m à pied) — Prix non confirmé
   - Marche 724 m (tracé OpenStreetMap, 83 points) : Point de départ 09:09 → Pont de Combe 09:19
   - Bus 4 — TAC Mobilités — prix non confirmé : Pont de Combe 09:19 → Annemasse Gare 09:45
   - Marche 128 m (tracé OpenStreetMap, 19 points) : Annemasse Gare 09:45 → Annemasse (Bus Station) 09:46
   - Bus FlixBus N1156 — FlixBus-eu — prix non confirmé : Annemasse (Bus Station) 09:55 → Annecy (Central Bus Station) 10:35
   - Marche 261 m (tracé OpenStreetMap, 62 points) : Annecy (Central Bus Station) 10:35 → Point d’arrivée 10:39

### Genève Cornavin → Lausanne gare

1. **08:21 → 10:01** (100 min, 0 correspondance(s), 3309 m à pied) — Prix non confirmé
   - Marche 532 m (tracé OpenStreetMap, 50 points) : Point de départ 08:21 → Geneva (central bus station) 08:30
   - Bus FlixBus 1689 — FlixBus-eu — prix non confirmé : Geneva (central bus station) 08:30 → Lausanne (P+R Vélodrome) 09:25
   - Marche 2777 m (tracé OpenStreetMap, 212 points) : Lausanne (P+R Vélodrome) 09:25 → Point d’arrivée 10:01
2. **08:24 → 10:31** (126 min, 1 correspondance(s), 3370 m à pied) — Prix non confirmé
   - Marche 462 m (tracé OpenStreetMap, 54 points) : Point de départ 08:24 → Poste 08:32
   - Bus 274 — Cars Région Haute-Savoie — prix non confirmé : Poste 08:32 → Aéroport 08:51
   - Marche 183 m (tracé OpenStreetMap, 35 points) : Aéroport 08:51 → Geneva - Airport Bus Station 08:54
   - Bus BlaBlaCar Bus — BlaBlaCar Bus — prix non confirmé : Geneva - Airport Bus Station 09:00 → Lausanne 09:55
   - Marche 2725 m (tracé OpenStreetMap, 201 points) : Lausanne 09:55 → Point d’arrivée 10:31
3. **08:51 → 10:31** (100 min, 0 correspondance(s), 3309 m à pied) — Prix non confirmé
   - Marche 532 m (tracé OpenStreetMap, 50 points) : Point de départ 08:51 → Geneva (central bus station) 09:00
   - Bus FlixBus 122 — FlixBus-eu — prix non confirmé : Geneva (central bus station) 09:00 → Lausanne (P+R Vélodrome) 09:55
   - Marche 2777 m (tracé OpenStreetMap, 212 points) : Lausanne (P+R Vélodrome) 09:55 → Point d’arrivée 10:31
4. **09:21 → 11:16** (115 min, 0 correspondance(s), 3309 m à pied) — Prix non confirmé
   - Marche 532 m (tracé OpenStreetMap, 50 points) : Point de départ 09:21 → Geneva (central bus station) 09:30
   - Bus FlixBus 1749 — FlixBus-eu — prix non confirmé : Geneva (central bus station) 09:30 → Lausanne (P+R Vélodrome) 10:40
   - Marche 2777 m (tracé OpenStreetMap, 212 points) : Lausanne (P+R Vélodrome) 10:40 → Point d’arrivée 11:16

### Grenoble gare → Chambéry gare

1. **08:08 → 09:03** (55 min, 0 correspondance(s), 101 m à pied) — Prix non confirmé
   - Marche 68 m (tracé OpenStreetMap, 8 points) : Point de départ 08:08 → Grenoble 08:09
   - Train C31 — SNCF VOYAGEURS — prix non confirmé : Grenoble 08:09 → Chambéry - Challes-les-Eaux 09:03
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Chambéry - Challes-les-Eaux 09:03 → Point d’arrivée 09:03
2. **09:04 → 09:59** (55 min, 0 correspondance(s), 101 m à pied) — Prix non confirmé
   - Marche 68 m (tracé OpenStreetMap, 8 points) : Point de départ 09:04 → Grenoble 09:05
   - Train C1 — SNCF VOYAGEURS — prix non confirmé : Grenoble 09:05 → Chambéry - Challes-les-Eaux 09:59
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Chambéry - Challes-les-Eaux 09:59 → Point d’arrivée 09:59
3. **09:17 → 10:19** (62 min, 0 correspondance(s), 509 m à pied) — Prix non confirmé
   - Marche 218 m (tracé OpenStreetMap, 19 points) : Point de départ 09:17 → Grenoble (Central Bus Station) 09:20
   - Bus FlixBus 1739 — FlixBus-eu — prix non confirmé : Grenoble (Central Bus Station) 09:20 → Chambéry (Central Bus Station) 10:15
   - Marche 291 m (tracé OpenStreetMap, 43 points) : Chambéry (Central Bus Station) 10:15 → Point d’arrivée 10:19
4. **09:30 → 10:23** (53 min, 0 correspondance(s), 101 m à pied) — Prix non confirmé
   - Marche 68 m (tracé OpenStreetMap, 8 points) : Point de départ 09:30 → Grenoble 09:31
   - Train K21 — SNCF VOYAGEURS — prix non confirmé : Grenoble 09:31 → Chambéry - Challes-les-Eaux 10:23
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Chambéry - Challes-les-Eaux 10:23 → Point d’arrivée 10:23

### Chambéry gare → Grenoble gare

1. **08:20 → 09:02** (42 min, 0 correspondance(s), 101 m à pied) — Prix non confirmé
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Point de départ 08:20 → Chambéry - Challes-les-Eaux 08:21
   - Train K11 — SNCF VOYAGEURS — prix non confirmé : Chambéry - Challes-les-Eaux 08:21 → Grenoble 09:02
   - Marche 68 m (tracé OpenStreetMap, 8 points) : Grenoble 09:02 → Point d’arrivée 09:02
2. **08:24 → 09:21** (57 min, 0 correspondance(s), 101 m à pied) — Prix non confirmé
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Point de départ 08:24 → Chambéry - Challes-les-Eaux 08:25
   - Train C1 — SNCF VOYAGEURS — prix non confirmé : Chambéry - Challes-les-Eaux 08:25 → Grenoble 09:21
   - Marche 68 m (tracé OpenStreetMap, 8 points) : Grenoble 09:21 → Point d’arrivée 09:21
3. **08:39 → 09:27** (48 min, 0 correspondance(s), 101 m à pied) — Prix non confirmé
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Point de départ 08:39 → Chambéry - Challes-les-Eaux 08:40
   - Train K21 — SNCF VOYAGEURS — prix non confirmé : Chambéry - Challes-les-Eaux 08:40 → Grenoble 09:27
   - Marche 68 m (tracé OpenStreetMap, 8 points) : Grenoble 09:27 → Point d’arrivée 09:27
4. **08:56 → 09:51** (55 min, 0 correspondance(s), 101 m à pied) — Prix non confirmé
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Point de départ 08:56 → Chambéry - Challes-les-Eaux 08:57
   - Train C1 — SNCF VOYAGEURS — prix non confirmé : Chambéry - Challes-les-Eaux 08:57 → Grenoble 09:51
   - Marche 68 m (tracé OpenStreetMap, 8 points) : Grenoble 09:51 → Point d’arrivée 09:51
5. **09:32 → 10:29** (57 min, 0 correspondance(s), 101 m à pied) — Prix non confirmé
   - Marche 33 m (tracé OpenStreetMap, 4 points) : Point de départ 09:32 → Chambéry - Challes-les-Eaux 09:33
   - Train C1 — SNCF VOYAGEURS — prix non confirmé : Chambéry - Challes-les-Eaux 09:33 → Grenoble 10:29
   - Marche 68 m (tracé OpenStreetMap, 8 points) : Grenoble 10:29 → Point d’arrivée 10:29

### Échirolles (12 impasse de Lorraine) → Annecy gare

1. **08:00 → 09:50** (110 min, 1 correspondance(s), 1489 m à pied) — Prix non confirmé
   - Marche 1089 m (tracé OpenStreetMap, 78 points) : Point de départ 08:00 → Échirolles 08:15
   - Train C31 — SNCF VOYAGEURS — prix non confirmé : Échirolles 08:15 → Chambéry - Challes-les-Eaux 09:03
   - Marche 346 m (tracé OpenStreetMap, 47 points) : Chambéry - Challes-les-Eaux 09:03 → Chambéry - Bus Station 09:07
   - Bus BlaBlaCar Bus — BlaBlaCar Bus — prix non confirmé : Chambéry - Bus Station 09:10 → Annecy - Bus Station 09:50
   - Marche 54 m (tracé OpenStreetMap, 10 points) : Annecy - Bus Station 09:50 → Point d’arrivée 09:50
2. **08:56 → 11:05** (129 min, 1 correspondance(s), 1489 m à pied) — Prix non confirmé
   - Marche 1089 m (tracé OpenStreetMap, 78 points) : Point de départ 08:56 → Échirolles 09:11
   - Train C1 — SNCF VOYAGEURS — prix non confirmé : Échirolles 09:11 → Chambéry - Challes-les-Eaux 09:59
   - Marche 346 m (tracé OpenStreetMap, 47 points) : Chambéry - Challes-les-Eaux 09:59 → Chambéry - Bus Station 10:03
   - Bus BlaBlaCar Bus — BlaBlaCar Bus — prix non confirmé : Chambéry - Bus Station 10:20 → Annecy - Bus Station 11:05
   - Marche 54 m (tracé OpenStreetMap, 10 points) : Annecy - Bus Station 11:05 → Point d’arrivée 11:05
3. **09:15 → 11:19** (124 min, 1 correspondance(s), 1266 m à pied) — Prix non confirmé
   - Marche 1089 m (tracé OpenStreetMap, 78 points) : Point de départ 09:15 → Échirolles 09:30
   - Train C11 — SNCF VOYAGEURS — prix non confirmé : Échirolles 09:30 → Grenoble Universités - Gières 09:36
   - Train K21 — SNCF VOYAGEURS — prix non confirmé : Grenoble Universités - Gières 09:42 → Annecy 11:17
   - Marche 177 m (tracé OpenStreetMap, 28 points) : Annecy 11:17 → Point d’arrivée 11:19

### Annecy gare → Échirolles (12 impasse de Lorraine)

1. **08:22 → 10:36** (134 min, 1 correspondance(s), 1266 m à pied) — Prix non confirmé
   - Marche 177 m (tracé OpenStreetMap, 28 points) : Point de départ 08:22 → Annecy 08:25
   - Train K21 — SNCF VOYAGEURS — prix non confirmé : Annecy 08:25 → Chambéry - Challes-les-Eaux 09:21
   - Train C1 — SNCF VOYAGEURS — prix non confirmé : Chambéry - Challes-les-Eaux 09:33 → Échirolles 10:22
   - Marche 1089 m (tracé OpenStreetMap, 78 points) : Échirolles 10:22 → Point d’arrivée 10:36
2. **08:45 → 11:12** (147 min, 1 correspondance(s), 2077 m à pied) — tarif partiel
   - Marche 261 m (tracé OpenStreetMap, 62 points) : Point de départ 08:45 → Annecy (Central Bus Station) 08:50
   - Bus FlixBus N872 — FlixBus-eu — prix non confirmé : Annecy (Central Bus Station) 08:50 → Grenoble (Condillac-Universités) 10:25
   - Marche 515 m (tracé OpenStreetMap, 41 points) : Grenoble (Condillac-Universités) 10:25 → Saint-Martin-d'Hères, Les Alpilles 10:31
   - Bus C8 — M Réso - Métropole Grenobloise — 2.00 EUR : Saint-Martin-d'Hères, Les Alpilles 10:34 → Grenoble, Grand'place 10:55
   - Marche 1301 m (tracé OpenStreetMap, 85 points) : Grenoble, Grand'place 10:55 → Point d’arrivée 11:12
3. **09:44 → 11:57** (133 min, 1 correspondance(s), 1306 m à pied) — Prix non confirmé
   - Marche 54 m (tracé OpenStreetMap, 10 points) : Point de départ 09:44 → Annecy - Bus Station 09:45
   - Bus BlaBlaCar Bus — BlaBlaCar Bus — prix non confirmé : Annecy - Bus Station 09:45 → Grenoble - Bus Station 11:30
   - Marche 163 m (tracé OpenStreetMap, 16 points) : Grenoble - Bus Station 11:30 → Grenoble 11:32
   - Train C6 — SNCF VOYAGEURS — prix non confirmé : Grenoble 11:38 → Échirolles 11:43
   - Marche 1089 m (tracé OpenStreetMap, 78 points) : Échirolles 11:43 → Point d’arrivée 11:57
4. **10:14 → 12:23** (129 min, 1 correspondance(s), 1187 m à pied) — tarif partiel
   - Marche 54 m (tracé OpenStreetMap, 10 points) : Point de départ 10:14 → Annecy - Bus Station 10:15
   - Bus BlaBlaCar Bus — BlaBlaCar Bus — prix non confirmé : Annecy - Bus Station 10:15 → Grenoble - Bus Station 11:40
   - Marche 310 m (tracé OpenStreetMap, 29 points) : Grenoble - Bus Station 11:40 → Grenoble, Gares 11:43
   - Tram A — M Réso - Métropole Grenobloise — 2.00 EUR : Grenoble, Gares 11:46 → Échirolles, Les Granges 12:12
   - Marche 823 m (tracé OpenStreetMap, 63 points) : Échirolles, Les Granges 12:12 → Point d’arrivée 12:23

