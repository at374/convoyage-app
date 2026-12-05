# Transvilles — audit 05/12/2026
Suite de 007edfc. Réseau déjà déclaré dans scripts/build_regional_gtfs.py et data/gtfs/manifest.json : simouv-valenciennes, ZIP 4270384 octets, source https://www.data.gouv.fr/api/1/datasets/r/982e0826-4118-42d9-9b73-c3d3b455cd4f. Ne pas dupliquer.
## Tarifs
https://www.transvilles.com/pass-gratuite/ : du 01/10 au 31/12/2026 inclus, gratuité bus/tram/Flex pour tous y compris visiteurs extérieurs (FAQ explicite), validation obligatoire à chaque montée et correspondance, Pass CB sans débit ou TixiPASS. Exclut TER et cars régionaux. Ne pas prolonger en 2027 sans confirmation. Flex reste soumis aux conditions de réservation. https://www.transvilles.com/nos-services/navettes-de-centre-ville/ : navettes gratuites Valenciennes, Denain, Saint-Amand, distinctes de la mesure temporaire.
## GTFS
https://transport.data.gouv.fr/resources/84121 : rapport historique 19/08/2026, 4,32 Mo, période 14/08–31/12/2026, 88 lignes, 1884 arrêts, 74 zones, 14819 courses avec destination et tracé, pas de fares/transfers. Erreur identifiant inconnu 6458252-NS2627-PVS_LàV-Semaine-01. Vérifier archive courante avant correction. Horaires officiels https://www.transvilles.com/les-horaires-2026-2027/ ; tester T1 Valenciennes–Denain, L16, correspondance Anzin et ligne 19 Hasnon–Saint-Amand, semaine/samedi/dimanche et marches finales. Anticiper renouvellement GTFS janvier 2027.
## État
Audit documentaire uniquement : ZIP non inspecté, tarif moteur non modifié, tests non exécutés, carte inchangée, pas de déploiement. Prochain secteur à vérifier : Douai / Évéole.
