# Coordination transports — 16 décembre 2026

Audit main du 14/12 inchangé : 1857/1871 OK (99,25 %), 10 expirés, 4 échecs. Pays de Gex expiré au 12/12. Relancer l'audit après les imports récents.

## Nouveautés constatées
- [Y51](https://github.com/at374/convoyage-app/commit/9f1afb96ce650a7afd556e2579aba8e8e6ee6edb) : fichier source GTFS Oùra actualisé le 16/12 à 02:11 heure française ; transportConfirmed=false, realtime=false. Pas de validation porte à porte.
- [TCL](https://github.com/at374/convoyage-app/commit/c4683df8315352fd909825e8473a601ef8bfbe30) : archives horaires par ligne actualisées ; [Sibra](https://github.com/at374/convoyage-app/commit/49b36eca3f52cf011b5aa3f241d7afa725d4363d) : fichier quotidien du 21/12 ; [SNCF](https://github.com/at374/convoyage-app/commit/d401eacecf50d9ba63ec140950246bc3f7277c60) et [extraits nationaux](https://github.com/at374/convoyage-app/commit/63ad0e6bd14fbeeef024e722d7b348fc556c2e54) : actualisations signalées par commits, sans preuve de déploiement.
- Commits associés aux PR #937–941 : catalogue tarifaire, Mobivie/Rubis/T2C, Loire 2026/2027, Proximité 2027 avec opérateur identifié, inventaire Cars Région. Le catalogue main conserve A71 Centre–Mairie 2,30 EUR au statut pending_source_validation : ne pas annoncer ce tarif comme validé. Recherche PR récente vide, états individuels non confirmés.
- Recherche Claude : aucun nouveau commit attribuable avec certitude depuis le point précédent ; CLAUDE.md racine 404. Le commit 59656d44 du 14/12 mentionne Claude et distingue arrêts à signaler et réservation à Cahors. Pas de nouvelle mesure Android 2 Go.

## Carte et coordination
[Commit automatique carte](https://github.com/at374/convoyage-app/commit/30fb30fb37dff81241a79a4aa3f43283ebcae103) du 16/12 à 01:36, antérieur au rafraîchissement Y51. Le workflow .github/workflows/carte-transports.yml prévoit régénération et demande de build Pages ; les recherches de runs par SHA n'ont retourné aucun résultat. La carte publique n'a pas pu être ouverte : fraîcheur non confirmée, possible décalage Y51. Aucune publication Claude.

Priorités : audit actualisé, contrôle de Valloire (ticket #906 toujours ouvert, marches et livraison sans péage non confirmées), calendriers alpins, tests Y51/Sibra et TCL Tous les horaires, mémoire Android et validation des tarifs officiels. Aucun test moteur ni déploiement réalisé pendant ce point. Document distinct pour préserver les travaux parallèles.
