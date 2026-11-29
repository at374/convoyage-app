# Carte des transports

## Carte unique (décision de Laurent, 29/11/2026)
La seule carte à utiliser est https://at374.github.io/convoyage-app/carte-transports.html.
Elle remplace la copie publiée à la main sur claude.ai : ne plus republier cette copie (règle du 20/11/2026 abandonnée).

## Mise à jour automatique (21/11/2026)
`.github/workflows/carte-transports.yml` lance `generer.py` à chaque changement de data/gtfs, de transport-mission-hub.js, des scripts GTFS ou de ce dossier, à la fin des workflows de données listés dans le fichier, et toutes les 6 h. Il publie `carte-transports.html` avec le site. La date affichée ne change que si le contenu de la carte change.

Après un changement du module Transports : vérifier que ce workflow a réussi. Rien à publier à la main.

## Scripts
- `scan.py` lit data/gtfs/*.zip et calcule position, arrêts et fin de calendrier de chaque réseau ; il marque chaque réseau « moteur » (branché ou non à transport-mission-hub.js). Utilisable seul pour lister les calendriers courts : `python3 -I tools/carte-transports/scan.py <sortie.json>` (depuis la racine du dépôt).
- `generer.py` remplit `gabarit.html` (`__DATA__`, `__ERR__`, `__WF__`, `__DATE__`).
