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
