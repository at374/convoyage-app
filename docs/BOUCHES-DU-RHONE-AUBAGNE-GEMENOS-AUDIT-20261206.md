# Bouches-du-Rhône — Aubagne et Gémenos, 6 décembre 2026

Les trois archives ZIP sont intègres. Le référentiel métropolitain comparé porte la version du 6 décembre à 04 h 30.

| Flux local | Lignes | Courses dans l’archive | Passages contrôlés | Arrêts utilisés |
| --- | ---: | ---: | ---: | ---: |
| [Aubagne – Les Lignes de l’Agglo](https://transport.data.gouv.fr/resources/39598) | 46 | 4 076 | 64 303 | 578 |
| [Gémenos – Les Bus des Cigales](https://transport.data.gouv.fr/resources/39594) | 3 | 34 | 396 | 31 |

Les références de service et d’arrêt des courses sont valides. Les coordonnées des arrêts utilisés sont dans l’emprise régionale testée. Le positionnement exact des quais reste à vérifier.

## Recouvrement avec le référentiel

Les 49 identifiants de ligne sont présents dans le [référentiel métropolitain](https://www.data.gouv.fr/api/1/datasets/r/0d9a808a-9a9b-4fa1-b04f-339bbf2cfeb1). Comparaison à l’identique par ligne, séquence d’arrêts, heures, montée et descente, en appliquant calendar.txt et calendar_dates.txt.

| Date | Aubagne, courses par source | Gémenos, courses par source |
| --- | ---: | ---: |
| 7 décembre 2026 | 1 057 | 10 |
| 14 décembre 2026 | 1 057 | 10 |
| 25 décembre 2026 | 0 | 2 |
| 4 janvier 2027 | 0 | 10 |

Toutes les courses de ces dates correspondent entre flux local et agrégé, y compris les deux courses 346 du 25 décembre. La couverture globale du référentiel ne prolonge pas les calendriers d’Aubagne. Contrôler la publication de janvier et éviter de charger les deux sources en parallèle pour ces lignes.

## Règles d’exploitation

- La [FAQ métropolitaine](https://www.lametropolemobilite.fr/faq/) confirme le libre accès des bus et tramways du secteur d’Aubagne. Les archives locales ne contiennent pas de fichiers tarifaires.
- Gémenos : [l’exploitant](https://www.lametropolemobilite.fr/lebus-des-cigales/) annonce la 346 sur réservation au moins 30 minutes avant le trajet, du lundi au samedi hors jours fériés. Les deux courses GTFS du 25 décembre contredisent cette règle. Les écarter ce jour tant que l’exploitant ne confirme pas une exception. Les lignes scolaires 3230 et 3240 sont annoncées accessibles à tous, sous réserve de leur calendrier.
- Aubagne : les [lignes 2 et 3 sont déviées du 30 novembre au 11 décembre inclus](https://lignes-agglo.fr/infos-trafic/). Vérifier les arrêts effectivement desservis pendant la déviation avant de confirmer un trajet. Le tram T et le bus Tbus ont des identifiants et des modes distincts.

Étape suivante de l’escargot : Allauch, Plan-de-Cuques et Marseille. Travail préparatoire hors manifeste et publication cartographique.
