# Coordination transports — 15 décembre 2026

Audit main du 14/12 : 1857/1871 OK (99,25 %), 10 expirés, 4 échecs. Valloire hiver : semaine, samedi et dimanche OK (196 départs proposés par contrôle), sans preuve porte à porte. H3/H4 partielles selon carte. Pays de Gex, ancien Tignes, Colette et Bourg-Saint-Maurice expirés ; ancien Proximiti 0/317 actifs.

Claude : [pool de deux workers maximum dès quatre cœurs](https://github.com/at374/convoyage-app/commit/75d27f0f5174d6d417e6a49dd9329ac7129f67a0), après 1256 délais dépassés signalés ; 2495 tests passent et 19 échecs connus selon le message, non reproduits. [Plafond 1000→400](https://github.com/at374/convoyage-app/commit/75fdbc360b531e48bf6c19b8b89ffbf1aef0a912) : risque de perte de correspondances rares Y51/Sibra. [Cache service worker](https://github.com/at374/convoyage-app/commit/8d0451a88a662cc21f36475cf0906e27a8d982d5), [retrait prefetch inter-réseaux](https://github.com/at374/convoyage-app/commit/d5e66641352091f604b243baabacc192df1105a1). Y51 GTFS actualisé (4aeff080). CLAUDE.md racine : 404.

PR 922–927 et 929–934 fusionnées selon recherche GitHub ; rapprochements et comparaisons ne prouvent pas activation. 935 Cars Région Express et 936 T’CAP scolaire ouvertes en staging ; 928 ouverte mais remplacée par 929 selon description. Ne pas importer les scolaires sans règles d’accès ni écraser les archives actives.

Carte HTML main : 15/12 08:47, commit 62de1067d10969041cd31f51f361e8349d6aade3. [Workflow carte réussi](https://github.com/at374/convoyage-app/actions/runs/49490977474), [classement réussi](https://github.com/at374/convoyage-app/actions/runs/49490977493), quatre autres workflows réussis pour 75d27f0. Page publique inaccessible via recherche et ouverture : publication effective non confirmée. Aucun déploiement ni test moteur réalisé ici, aucune publication Claude.

Priorités : Valloire porte à porte et marche cumulée <=3 km ; vérifier Y51/Sibra après plafond, mémoire Android 2 Go et latence Aller/Jonction/Retour simultanés ; renouveler calendriers alpins ; poursuivre collecte en lots et valider staging sans doublons. Aucune mesure mémoire indépendante disponible. Recherche PR non exhaustive.
