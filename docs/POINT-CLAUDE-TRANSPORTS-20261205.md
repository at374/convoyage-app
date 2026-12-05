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
