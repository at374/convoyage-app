# Bouches-du-Rhône — Ouest Étang et Salon, 6 décembre 2026

| Flux local | Lignes | Courses | Passages |
| --- | ---: | ---: | ---: |
| [Ulysse](https://transport.data.gouv.fr/resources/39591) | 181 bus et 2 bateaux | 16 994 | 352 563 |
| [Libébus](https://transport.data.gouv.fr/resources/39592) | 53 bus | 2 392 | 32 138 |

Les ZIP sont intègres. Les références de service et d’arrêt existent pour les courses contrôlées, dont les arrêts sont dans l’emprise régionale testée. Vérifier encore le quai exact. Aucun fichier tarifaire dans les deux flux locaux. La [Métropole](https://www.lametropolemobilite.fr/tarifs-profils/) classe Ouest Étang et Salon au niveau urbain 3 et limite les titres urbains à un secteur.

Les 236 identifiants de ligne figurent dans le [référentiel métropolitain](https://www.data.gouv.fr/api/1/datasets/r/0d9a808a-9a9b-4fa1-b04f-339bbf2cfeb1) du 6 décembre à 04 h 30. Les services aux dates ci-dessous tiennent compte des exceptions calendaires. Les bateaux de Martigues, lignes 1 et 2 de type 4 dans Ulysse, sont exclus de la comparaison terrestre.

| Date | Ulysse, départs / concordance intégrale | Libébus, départs / concordance intégrale |
| --- | ---: | ---: |
| 07/12/2026 | 1 700 / 924 | 1 049 / 1 006 |
| 21/12/2026 | 1 312 / 664 | 0 / 0 |
| 25/12/2026 | 165 / 98 | 0 / 0 |
| 04/01/2027 | 876 / 824 | 0 / 0 |

Les départs coïncident par ligne et heure au premier arrêt, avec la même multiplicité. La concordance intégrale exige en plus la même suite d’identifiants d’arrêt, les mêmes heures de passage et les mêmes règles de montée et de descente. Exemples : MAMP-40079 local et MAMP-40079:0 métropolitain sur Ulysse 7, MAMP-24696 et MAMP-24696:0 sur Libébus 05, horaires intermédiaires vides dans le flux Ulysse 21 et renseignés dans le référentiel sur une course du 25 décembre. Ces exemples ne suffisent pas à attribuer tous les écarts à une seule cause. Éviter le cumul des sources et vérifier les écarts au quai avant activation.

- Salon : le fichier local déclare le 19 décembre comme date de fin dans feed_info. Les deux sources sont vides aux trois dates testées à partir du 21 décembre. Vérifier le renouvellement auprès de l’[exploitant](https://www.plan.lametropolemobilite.fr/fr/plan-du-site/reseau/Salon/LIB).
- Ouest Étang : les [règles du bus+ à la demande](https://www.lametropolemobilite.fr/lebus-plus-a-la-demande-bassin-ouest-etang/) prévoient un dossier d’accès et une réservation au plus tard 24 h à l’avance. Vérifier séparément l’accès aux autres services à la demande et aux dessertes scolaires.

Suite de l’escargot : Arles et la Crau (Envia). Travail préparatoire hors manifeste et publication cartographique.
