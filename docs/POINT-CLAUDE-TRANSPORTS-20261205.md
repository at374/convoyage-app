# Point de coordination Claude — 5 décembre 2026

- Baseline audit du 4 décembre : 1404/1421 contrôles réussis, 3 expirés, 14 échecs.
- PR 582 : distinction des calendriers expirés pour tous les réseaux, fenêtre saisonnière Biscabus. Tests et audit à relancer, non fusionnée.
- Priorité : Proxim'iTi, Alpe d'Huez, Valmorel, Tignes, Bourg-Saint-Maurice, Les Saisies, Courchevel. Vérifier archives officielles et dates actives, ne pas inventer d'horaires.
- Préserver les optimisations mémoire et les correctifs Avant/Après (PR 580/581, Android 2.88).
- Lire le HEAD distant et les travaux de Claude avant toute modification. Ne pas fusionner la PR 301 ancienne telle quelle.
- Carte de référence : https://at374.github.io/convoyage-app/carte-transports.html ; vérifier le workflow carte après fusion. Copie Claude : https://claude.ai/artifact/4CxVof3REi14ps6EazjoV8 ; mise à jour directe non disponible depuis ChatGPT.
- Aucun nouveau réseau ni déploiement validé à ce point.

## Actualisation — après fusion PR 582

- PR 582 fusionnée dans main : 68dfc197ea9520c205107a8d85030bf973fe88cf. Tests régionaux et Agenda réussis avant et après fusion.
- Audit ciblé sur archives officielles : Biscabus retrouvé les 19, 20 et 21 décembre 2026 à 10h00. Pastel Saint-Quentin, IDFM C02469 et Atoumod Bagnoles classés EXPIRÉ, pas validés. Proxim'iTi : 0/317 courses actives sur 8 jours, 444/444 arrêts dans emprise ; rechercher une source officielle actuelle.
- Tignes, Bourg-Saint-Maurice, Valmorel et Les Saisies : téléchargements déjà configurés ; vérifier les nouvelles archives plutôt que dupliquer les entrées.
- Reconstruction régionale https://github.com/at374/convoyage-app/actions/runs/47447900163 : tests Python réussis, téléchargement en cours au dernier relevé. Ne pas lancer un second build concurrent inutilement.
- Dernier audit national publié toujours 1404/1421 ; ne pas extrapoler un nouveau total à partir de l'audit ciblé. Vérifier la carte après publication effective des archives.

## Clôture de la session
PR 583 fusionnée (19caeff7739e3bb7b4eedd0663837d8b3a217eeb), validation Agenda réussie. Notes de la carte actualisées pour Biscabus, Proxim’iTi et Urbus. Publication générée à vérifier. Les quais Urbus restent candidats, non intégrés ; ne pas annoncer un nouveau raccordement. Dernier total national confirmé 1404/1421. Arrêt des modifications demandé par l’utilisateur.

## Relevé du 5 décembre 2026 — 09 h 25

- Audit national publié : 1410/1425 (98,95 %), 5 expirés, 10 échecs. Baseline 1404/1421 (98,80 %). Le nombre de contrôles a changé ; ne pas assimiler les six succès supplémentaires à six réseaux.
- Reconstruction 47447900163 terminée avec succès, publication des flux confirmée par le workflow ; commit 566a263e16511d1ef2ca8b768bfd996a52409564. Carte : workflow 47449637273 réussi, dernier commit de génération 3d6c9d53ba87e7499c4f3f87efe599a970fd7d5b. HTML main contient les notes PR 583 ; accès direct GitHub Pages non vérifiable lors du relevé.
- Alpes : Tignes 2100/1800/1550 et funiculaire des Arcs validés sur les 12–14 décembre. Alpe d’Huez et Valmorel : fichiers absents ; Bourg-Saint-Maurice expiré le 4 décembre, Colette Saisies le 28 août ; Courchevel câble : trois échecs ; Proxim’iTi : 0/317 courses actives. Priorité aux sources officielles, calendriers et quais exacts.
- PR 576 Alti 22 et 577 Urbus ouvertes, aucun raccordement supplémentaire confirmé. PR 579 vignette suisse ouverte. PR 578 mémoire fusionnée : deux flux locaux et une archive Tous les horaires sur appareil modeste ; mesure RAM réelle non confirmée. PR 580–583 fermées, 583 fusion confirmée. Aucun nouveau déploiement Android attesté.
- Aucun nouveau message attribuable avec certitude à Claude dans les derniers commits consultés. Copie Claude non accessible directement. Relevé documentaire uniquement, sans reprise des modifications moteur ni lancement de reconstruction.

## Relevé du 5 décembre — 10 h 21

- Audit inchangé : 1410/1425, 5 expirés, 10 échecs. Dernier commit avant ce relevé : c6a3c5bb4ae8214df1677907ebffaa22d8d7a539.
- PR 576, 577 et 579 ouvertes et non fusionnées ; 578 fusionnée, vérification directe des PR. Aucun nouveau commit transport identifié. Le commit Claude 140f0a79 concerne la purge DriiveMe, hors moteur transports.
- Nouvelle tentative d'accès à la carte publique non concluante (outil de consultation inaccessible) ; ne pas assimiler à une panne publique. Dernier workflow connu 47449637273, non revérifié lors de ce relevé.
- Priorités alpines inchangées ; aucune modification moteur, fusion, reconstruction ou APK effectuée. Copie Claude non modifiée.

## Suivi après le relevé de 10 h 21

- Audit publié du 5 décembre : 1 410/1 425 contrôles réussis (98,95 %), 5 calendriers expirés et 10 échecs. Les PR 576, 577 et 579 restent ouvertes en brouillon ; la PR 578 est fusionnée. Aucun nouveau commit transports identifié avant ce point.
- Carte : [exécution programmée 47496015823](https://github.com/at374/convoyage-app/actions/runs/47496015823) réussie. Génération terminée à 08 h 50 (heure de Paris) ; aucun nouveau commit de carte dans ce passage. Dernière carte enregistrée dans main : [3d6c9d53](https://github.com/at374/convoyage-app/commit/3d6c9d53ba87e7499c4f3f87efe599a970fd7d5b). Affichage GitHub Pages et copie Claude non vérifiés.
- **Alpe d’Huez** : les deux téléchargements donnaient « aucune course » dans le [build régional 47447900163](https://github.com/at374/convoyage-app/actions/runs/47447900163). Le [PAN, ressource 78387](https://transport.data.gouv.fr/resources/78387) affiche désormais une validité du 5 décembre 2026 au 25 avril 2027. Retester le ZIP Zenbus déjà configuré et vérifier les dates du 5 et du 19 décembre, qui correspondent aux deux [grilles officielles](https://www.alpedhuez.com/fr/type_de_document/horaires-navettes-gratuites/). Vérifier les arrêts et le résultat moteur avant de marquer le réseau actif.
- **Valmorel** : même absence de courses dans le build. Le [GTFS du PAN](https://transport.data.gouv.fr/resources/12616?locale=fr) affiche zéro ligne et zéro arrêt. La station publie une [grille hivernale 2026–2027](https://www.valmorel.com/wp-content/uploads/2026/11/Plan-valmo-bus-web.pdf), avec des périodes distinctes et des exceptions par ligne. Comparer les futurs horaires du ZIP à cette grille.
- **Bourg-Saint-Maurice** : le ZIP testé s’arrête au 4 décembre. Les [grilles officielles des Arcs](https://www.lesarcs.com/fr/guide-pratique-les-arcs/se-deplacer-et-se-stationner/navettes-bourg-saint-maurice) documentent les services d’hiver à partir du 12 décembre pour les lignes concernées. Contrôler le prochain ZIP du PAN et rapprocher les arrêts des lignes déjà intégrées pour éviter les doublons.
- **Les Saisies** : la [fiche Col’ette](https://www.lessaisies.com/offres/navette-colette-les-saisies-fr-4889814/) confirme la période estivale jusqu’au 28 août 2026. Les [navettes hivernales de station](https://www.lessaisies.com/une-fois-sur-place/transport-et-stationnement/bus-et-navettes/) disposent de leurs propres horaires. Conserver l’expiration Col’ette et vérifier séparément les lignes d’hiver.
- **Courchevel câble** : les trois tests moteur du 5, 6 et 7 décembre échouent à 07 h 30. La [mairie](https://www.mairie-courchevel.com/fr/services-et-infos-pratiques/transports-stationnement/transport-urbain-par-cable.html) confirme 07 h 30 pour Le Praz et les Grangettes, tandis que Jardin Alpin commence le 12 décembre à 08 h 35. Isoler d’abord les deux trajets à 07 h 30 dans le moteur et vérifier les gares et les services GTFS.
- **Proxim’iTi** : 0/317 courses actives sur la fenêtre de l’audit et 444/444 arrêts dans l’emprise. L’[opérateur](https://www.proximiti.fr/vos-deplacements/horaires-a-telecharger/) publie les grilles et les règles Agile : demande à 30 minutes, ou 2 heures pour les lignes 450, 460 et 470. Comparer les identifiants de services de l’extrait Oùra et les lignes des grilles actuelles avant toute activation.

## Validation ciblée des flux hivernaux

- **Alpe d’Huez** : le ZIP officiel Zenbus est désormais accepté par le script de construction régional. 64 courses et 51 entrées dans `stops.txt`, dont les zones parentes. Le contrôle moteur passe **3/3** (6, 7 et 12 décembre). Contrôle complémentaire Huez Bas → Virage 2 : départs retrouvés à 07 h 45 le 5 décembre et à 07 h 15 le 19 décembre. Le ZIP distingue le 5–18 décembre, le service supplémentaire du 19 et la saison principale jusqu’au 25 avril.
- **Publication** : [reconstruction régionale relancée](https://github.com/at374/convoyage-app/actions/runs/47447900163), tests hors ligne réussis, téléchargement en cours au moment du relevé. La [carte publique](https://at374.github.io/convoyage-app/carte-transports.html) répond HTTP 200 et présentait encore l’erreur de l’ancien flux au contrôle. Vérifier le nouvel audit, le commit de génération et la carte en ligne après le build.
- **Valmorel** : le ZIP Zenbus téléchargé contient seulement les en-têtes des tables d’arrêts, courses et calendriers. Aucune course à publier.
- **Courchevel** : le contrôle d’audit attend un départ à heure fixe. Le GTFS du Praz encode une fréquence non exacte (`exact_times=0`), et l’index moteur retrouve bien sa fenêtre 07 h 30–23 h 30 avec un intervalle publié de 60 secondes les 6, 7 et 12 décembre. Prévoir un contrôle distinct des fenêtres de fréquence et des départs à heure fixe, sans valider une heure de départ précise pour la télécabine.

## Courchevel — contrôle des trois télécabines

- [PR 584](https://github.com/at374/convoyage-app/pull/584) : contrôles Agenda et adaptateur régional réussis. Le moteur retrouve les plages du Praz et des Grangettes dans les deux sens.
- Le ZIP publié dans main et un nouveau téléchargement de la ressource PAN 84308 ont le même calendrier : le Praz et les Grangettes partagent le service du 4 décembre au 18 avril ; Jardin Alpin est actif du 4 décembre au 11 avril.
- [Horaires de la mairie](https://www.mairie-courchevel.com/fr/services-et-infos-pratiques/transports-stationnement/transport-urbain-par-cable.html) : Le Praz du 4 décembre au 11 avril ; les Grangettes du 5 décembre au 11 avril ; Jardin Alpin du 12 décembre au 4 avril. Le moteur ouvre effectivement Jardin Alpin trop tôt avec le ZIP actuel. Conserver ce point distinct du contrôle des fréquences et vérifier les bornes dans les deux sens avant validation du réseau complet.

## Courchevel — correctifs fusionnés

- [PR 585](https://github.com/at374/convoyage-app/pull/585) fusionnée dans main : 24 contrôles moteur aux dates limites des trois lignes, 12 tests Python construction et publication réussis. Les nouveaux calendriers s’appliquent à la reconstruction.
- [PR 584](https://github.com/at374/convoyage-app/pull/584) fusionnée dans main après réussite des contrôles Agenda et adaptateur régional. Les deux correctifs testés ensemble donnent 6/6 sur Courchevel et l’Alpe d’Huez.
- [Build régional incluant les deux correctifs](https://github.com/at374/convoyage-app/actions/runs/47505876291) en attente au dernier contrôle. [Reconstruction précédente](https://github.com/at374/convoyage-app/actions/runs/47447900163) encore en téléchargement et validation. La carte publique présentait toujours l’erreur précédente de l’Alpe d’Huez. Contrôler l’audit, le calendrier distribué et la carte après publication.

## Alpe d’Huez — publication vérifiée

- [Reconstruction 47447900163](https://github.com/at374/convoyage-app/actions/runs/47447900163) réussie, archives publiées par [6ba25ea1](https://github.com/at374/convoyage-app/commit/6ba25ea11e32a554c93a8f9dbe959bd81f094f0c). Audit national publié : **1 411/1 424 (99,09 %)**, 5 calendriers expirés, 8 échecs. Alpe d’Huez : 3/3 sur les 6, 7 et 12 décembre, 64 courses dans le flux.
- [Workflow carte 47506819365](https://github.com/at374/convoyage-app/actions/runs/47506819365) réussi. [Carte publique](https://at374.github.io/convoyage-app/carte-transports.html) vérifiée : horodatage du 5 décembre à 10 h 57, Alpe d’Huez branchée au moteur, fin du calendrier le 25 avril 2027, ancienne erreur de source disparue.
- Le ZIP Courchevel servi publiquement contient encore le calendrier d’origine. Le [build intégrant les PR 584 et 585](https://github.com/at374/convoyage-app/actions/runs/47505876291) télécharge et valide les flux. Contrôler ensuite la date du 12 décembre pour Jardin Alpin, les fins de validité par ligne et les plages de fréquence dans l’audit.

## Sources bloquantes — contrôle des archives publiques

- **Proxim’iTi** : le ZIP public contient 317 courses réparties entre deux services sans calendrier hebdomadaire. Le premier ne comporte qu’une date d’ajout, le 29 mars 2027 (8 courses), et le deuxième le 12 décembre 2027 (309 courses). Cela explique le résultat 0/317 en décembre 2026. La dernière date du ZIP ne signifie pas que le réseau est exploitable d’ici là. Les adaptateurs dédiés 360 et 380 sont distincts de cet extrait. Rechercher un flux à calendrier régulier ou vérifier les nouvelles fiches ligne par ligne.
- **Bourg-Saint-Maurice** : le téléchargement de la ressource PAN 83626 confirme une fin de calendrier au 4 décembre 2026. **Valmorel** : le ZIP officiel Zenbus contrôlé à nouveau ne contient toujours aucune ligne de données dans les tables des courses, des horaires et des arrêts.
- **Courchevel** : le ZIP public contient encore les deux anciens calendriers. Le build 47505876291 était toujours à l’étape de téléchargement et validation lors de ce relevé.

## Montmartre — contrôle des trajets courts fusionné

- [PR 586](https://github.com/at374/convoyage-app/pull/586) fusionnée après validation Agenda et [adaptateur régional](https://github.com/at374/convoyage-app/actions/runs/47508083007). En dessous du seuil de distance, l’audit peut vérifier un trajet court par ses deux identifiants d’arrêts GTFS, tout en privilégiant les paires plus distantes lorsqu’elles existent.
- 3/3 contrôles sur le flux public IDFM C01385 (départ du funiculaire retrouvé à 09 h 18 les 6, 7 et 12 décembre) ; 9/9 avec l’Alpe d’Huez et le flux Courchevel corrigé. Le résultat national publié reste celui de la dernière reconstruction terminée. [Reconstruction après fusion](https://github.com/at374/convoyage-app/actions/runs/47508217873).
- Le [build Courchevel](https://github.com/at374/convoyage-app/actions/runs/47505876291) télécharge et valide encore les flux. Le ZIP public contient les anciens calendriers au dernier contrôle.

## Mont Faron — fermeture annuelle vérifiée

- [Réseau Mistral](https://www.reseaumistral.com/se-deplacer/infos-trafic/jusquau-0602-fermeture-annuelle-du-telepherique) annonce la fermeture annuelle à compter du 26 novembre 2026 et une réouverture prévue le samedi 6 février 2027.
- Le [ZIP distribué](https://at374.github.io/convoyage-app/data/gtfs/mistral-telepherique-faron.zip) reprend le 7 février. Le zéro course active dans la fenêtre d’audit de 60 jours s’explique par cette fermeture. Le 6 février reste à confirmer dans les données horaires du producteur. Ne pas déduire les heures de service du seul avis de réouverture.
- La publication Courchevel et l’audit Montmartre sont toujours en attente au dernier contrôle. Audit national en ligne : 1 411/1 424, 5 calendriers expirés, 8 échecs.

## U Vagabondu — période de circulation vérifiée

- La [Communauté de communes Spelunca-Liamone](https://www.spelunca-liamone.corsica/transports/) indique que les cinq lignes régulières circulent du 1er juin au 30 septembre. Le ZIP régulier manque dans l’audit, mais aucune desserte régulière n’est attendue le 5 décembre.
- Le TAD fonctionne toute l’année pour les déplacements vers les services de proximité. Il nécessite une réservation au moins 24 heures à l’avance. Traiter son périmètre et ses conditions séparément avant de proposer un trajet de convoyage.

## Les Saisies — vérification du flux Arlysère

- Le [GTFS Arlysère 84135](https://transport.data.gouv.fr/resources/84135) téléchargé contient 11 lignes. La ligne 22 Albertville–Les Saisies est absente. On trouve des candidats pour Gare routière, Hôtel de Ville et Le Praz, mais pas sous les noms Nantailly, Les Carrets, Les Pémonts ou Belambra. Les candidats ne sont pas des quais validés.
- La [fiche hivernale officielle](https://www.lessaisies.com/app/uploads/les-saisies/2026/11/navettes-hiver-les-saisies-hauteluce-bisanne1500.pdf#page=9) confirme la ligne 22 du 19 décembre au 10 avril avec réservation obligatoire la veille avant midi pour les départs des stations le samedi. La [PR 576](https://github.com/at374/convoyage-app/pull/576) reste le point de reprise pour vérifier les quais et les 27 courses cohérentes. La navette estivale Col’ette et les navettes hivernales locales sont des services distincts.

## Courchevel — calendrier et audit publiés dans main

- [Build régional](https://github.com/at374/convoyage-app/actions/runs/47505876291) réussi. [Commit de données](https://github.com/at374/convoyage-app/commit/5e83eb3aab10c6c0b879db45da9bbca84def52e7) vérifié : Praz du 4 décembre au 11 avril, Grangettes du 5 décembre au 11 avril, Jardin Alpin du 12 décembre au 4 avril.
- Audit publié : **1 414/1 424 (99,30 %)**, 5 expirés et 5 échecs. Courchevel passe 3/3 sur les plages publiées. Montmartre attend le build suivant.
- [Génération de la carte](https://github.com/at374/convoyage-app/actions/runs/47509405406) réussie. Au contrôle public suivant, Pages servait encore la carte et le ZIP de la version précédente, même avec un paramètre de version. Vérifier la propagation avant d’annoncer la publication sur le site.

## Courchevel — publication publique vérifiée

- La [carte publique](https://at374.github.io/convoyage-app/carte-transports.html), horodatée du 5 décembre à 11 h 27, affiche le réseau branché au moteur avec une fin de validité au 11 avril 2027. La carte correspond au [commit f39daa0](https://github.com/at374/convoyage-app/commit/f39daa0585fcd5a094c4adb32b7a9470651b1ce4).
- Le ZIP servi par le site est identique à celui du commit 5e83eb3. Les trois calendriers corrigés ont été relus : Praz 4 décembre–11 avril, Grangettes 5 décembre–11 avril et Jardin Alpin 12 décembre–4 avril.
- Le [build incluant Montmartre](https://github.com/at374/convoyage-app/actions/runs/47508217873) télécharge et valide ses flux. Le dernier audit national publié reste à 1 414/1 424.

## Les Saisies — données préparatoires de la ligne 22 intégrées

- [PR 576](https://github.com/at374/convoyage-app/pull/576) fusionnée après réussite des contrôles Agenda et [audit des sources](https://github.com/at374/convoyage-app/actions/runs/47510273998). Le dépôt contient 27 départs cohérents, un départ signalé et exclu, et les dix points Altibus comme candidats.
- La ligne 22 est absente du ZIP Arlysère 84135. L’audit mesure 25 m entre les candidats de la gare routière, environ 650 m à Hôtel de Ville et 5,6 km au Praz. Les quais par sens, le départ incohérent du samedi à 14 h 45 et la divergence de fin de saison 10/11 avril restent à lever avant activation.
- La fusion intègre le fichier d’horaires et son workflow d’audit. Le moteur et la carte ne proposent pas de nouveau trajet au titre de cette fusion. Le build Montmartre était toujours en téléchargement lors du contrôle.

## Val d’Arly — sources Alti 23 et 24

- **Alti 23, Albertville–Cohennoz Le Cernix** : [fiche hiver Arlysère](https://www.mobilites-arlysere.fr/wp-content/uploads/2024/11/FH23-Arlysere-Hiver.pdf) du 19 décembre au 3 avril. [Altibus](https://www.altibus.com/les-fiches-horaires/) affiche le 9 avril. Ne pas prolonger la grille Arlysère entre le 4 et le 9 avril sans horaires vérifiés.
- **Alti 24, Albertville–La Giettaz** : [fiche hiver Arlysère](https://www.mobilites-arlysere.fr/wp-content/uploads/2024/11/FH24-Arlysere-Hiver.pdf) et Altibus s'accordent sur le 19 décembre–21 mars. Pour les deux lignes, la fiche impose la réservation la veille avant midi les samedis au départ des stations.
- Aucun identifiant Alti 23/24 dans les lignes du GTFS Arlysère 84135 inspecté. La [carte Altibus](https://www.google.com/maps/d/u/0/viewer?mid=11jR7DCLwP_cAsnIcLOuURTkQp-2o38nO) fournit des candidats pour Ugine Gare routière, Saint-Nicolas-la-Chapelle, Flumet, Notre-Dame-de-Bellecombe, Crest-Voland, Le Cernix, La Giettaz Village et Le Plan. Deux points Flumet sont publiés ; comparer au nom et au parcours dans chaque sens avant de retenir les coordonnées. Les fiches PDF détaillées priment sur la liste générale des arrêts pour choisir les arrêts réellement desservis en hiver.

## Val d’Arly — données préparatoires Alti 24 intégrées

- [PR 587](https://github.com/at374/convoyage-app/pull/587) fusionnée après réussite des contrôles Agenda et [audit de la source](https://github.com/at374/convoyage-app/actions/runs/47511084105).
- Le dépôt contient 13 lignes horaires, 91 passages et des candidats cartographiques pour les huit libellés d’arrêts. Les périodes scolaires de la zone A, les départs exceptionnels des 20 et 27 février et la réservation du samedi au départ des stations sont documentés. Les quais par sens, en particulier à Albertville Hôtel de Ville et à Flumet, doivent être confirmés avant routage.
- La fusion ne raccorde pas la ligne au moteur. Le build Montmartre téléchargeait et validait encore les flux au dernier contrôle.

## Val d’Arly — relevé Alti 23 intégré

- [PR 588](https://github.com/at374/convoyage-app/pull/588) fusionnée après succès du contrôle Agenda et de [l’audit des données](https://github.com/at374/convoyage-app/actions/runs/47511899610). Le relevé couvre 13 lignes horaires, 104 heures de passage et neuf libellés géolocalisés, du 19 décembre au 3 avril selon la fiche Arlysère.
- Les positions par sens ainsi que le choix Office du tourisme ou Le Cret à Crest-Voland restent à vérifier. La divergence de fin de saison 3/9 avril n’est pas résolue. Les arrêts candidats et horaires préparatoires ne sont pas raccordés au moteur.
- Le build Montmartre exécute l’audit de bout en bout. Dans le dernier rapport publié (1 414/1 424), C01385 porte encore l’ancien résultat.

## La Rosière — navettes locales hivernales

- Le [plan hiver de La Rosière](https://www.larosiere.net/wp-content/uploads/2026/11/FicheA4-Rosiere2027-1.pdf) présente quatre lignes gratuites et une navette du soir du 12 décembre au 17 avril. La liaison payante S80 vers Séez et Bourg-Saint-Maurice est déjà distincte dans le dépôt.
- Le [GTFS communal 84133](https://transport.data.gouv.fr/resources/84133) téléchargé couvre seulement l’été 2026 et fournit dix points candidats, dont Club Med, Camping–La Forêt, Place des Eucherts et Centre–Office de tourisme. Ne pas étendre son calendrier ni supposer que ces points sont les quais d’hiver. Vérifier les arrêts spécifiques au plan d’hiver (Maison du Ski, Sommet Averne et Le Gollet notamment).
- Valmorel : nouveau téléchargement Zenbus, aucune ligne de course. Montmartre : audit national en cours, dernier total publié 1 414/1 424.

## Montmartre — nouvel audit publié

- [Reconstruction 47508217873](https://github.com/at374/convoyage-app/actions/runs/47508217873) réussie. [Rapport publié](https://github.com/at374/convoyage-app/commit/6304c39d8970f4db350e239805a1113db2f960cb) : 1 417/1 426 (99,37 %), 5 calendriers expirés et 4 échecs. Montmartre C01385 : 3/3 à 09 h 18 les 6, 7 et 12 décembre. Courchevel reste à 3/3.

## La Rosière — rapprochement des arrêts

- Huit points de l’archive été 84133 correspondent par nom, avec variantes, à des arrêts figurant dans la grille d’hiver : Camping, Place des Eucherts, Entrée Station, Le Lycopode, Office de tourisme, Les Marmottons, Écrin Blanc et Club Med. Ils restent des candidats pour l’hiver. Le plan distingue Place des Eucherts de Village des Eucherts ; l’équivalence entre Village des Eucherts et « Les Eucherts – Plan de l’Arc » reste à vérifier.
- Sommet Averne, Maison du Ski et Le Gollet ne sont pas géolocalisés dans ce ZIP. Le plan détaille les courses partielles et les renforts saisonniers : ne pas compléter automatiquement les cellules vides. La navette du soir circule du lundi au jeudi. Vérifier les points manquants avant activation.

## La Rosière — suivi de la PR 589, 5 décembre

- [PR 589](https://github.com/at374/convoyage-app/pull/589) encore ouverte en brouillon sur `transports/la-rosiere-ligne1-hiver` (HEAD `cee5fca3`). Cinq fichiers horaires présents, 127 lignes annoncées ; navette soirée 14 courses complètes et 3 partielles, lundi–jeudi. La [fiche officielle](https://www.larosiere.net/wp-content/uploads/2026/11/FicheA4-Rosiere2027-1.pdf) confirme la période 12 décembre 2026–17 avril 2027 et les renforts limités de la ligne 2.
- Contrôle visuel de la fiche effectué, sans validation du moteur. Quais d'hiver non résolus : Sommet Averne, Maison du Ski, Le Gollet ; différences Place/Village des Eucherts et Entrée Station–Luge/Entrée Station–Pôle d'échange. Conserver les cellules vides, les sens et S80 séparés. Détails et points bloquants consigné dans [le commentaire PR](https://github.com/at374/convoyage-app/pull/589#issuecomment-7437099597).
- Audit `main` désormais à **1417/1426, 5 expirés, 4 échecs (99,37 %)** ; ces chiffres ne valident pas La Rosière. Carte GitHub Pages non consultable avec l'outil au relevé, ne pas annoncer sa mise à jour. Pas de raccordement, fusion, APK ni publication dans la copie Claude.
