# Carte des transports

## Carte GitHub et copie dans Claude (précision de Laurent, 29/11/2026)
La carte de référence est https://at374.github.io/convoyage-app/carte-transports.html (mise à jour automatique).
Laurent veut aussi voir cette même carte à jour dans Claude : https://claude.ai/artifact/4CxVof3REi14ps6EazjoV8.
Cette copie ne se met pas à jour seule : publier `carte-transports.html` de main tel quel (outil Artifact, avec `url`, sans icône) à chaque point quotidien et après un travail sur les transports.

## Mise à jour automatique (21/11/2026)
`.github/workflows/carte-transports.yml` lance `generer.py` à chaque changement de data/gtfs, de transport-mission-hub.js, des scripts GTFS ou de ce dossier, à la fin des workflows de données listés dans le fichier, et toutes les 6 h. Il publie `carte-transports.html` avec le site. La date affichée ne change que si le contenu de la carte change.

Après un changement du module Transports : vérifier que ce workflow a réussi, puis publier le résultat dans Claude (voir ci-dessus).

## Scripts
- `scan.py` lit data/gtfs/*.zip et calcule position, arrêts et fin de calendrier de chaque réseau ; il marque chaque réseau « moteur » (branché ou non à transport-mission-hub.js). Utilisable seul pour lister les calendriers courts : `python3 -I tools/carte-transports/scan.py <sortie.json>` (depuis la racine du dépôt).
- `generer.py` remplit `gabarit.html` (`__DATA__`, `__ERR__`, `__WF__`, `__DATE__`).
