-- À exécuter dans Supabase SQL Editor avant de déployer la version DriiveMe avec rotation régionale
-- prioritaire pilotée depuis les Réglages de l'application (plutôt que par variable d'environnement
-- Cloud Run DRIIVEME_REGION_PRIORITAIRE, qui reste un filet de sécurité/valeur par défaut).
-- `public.reglages` existe déjà (une ligne par convoyeur) ; on ajoute seulement le code de SA région
-- (CPGeo.REGIONS, ex. 'ARA' pour Auvergne-Rhône-Alpes) choisie dans un menu déroulant côté app — jamais de
-- texte libre, pour ne jamais enregistrer un code que le robot ne saurait pas reconnaître.
alter table public.reglages add column if not exists region_prioritaire text;
alter table public.reglages drop constraint if exists reglages_region_prioritaire_valide;
alter table public.reglages add constraint reglages_region_prioritaire_valide
  check (region_prioritaire is null or region_prioritaire in (
    'ARA','BFC','BRE','CVL','COR','GES','HDF','IDF','NOR','NAQ','OCC','PDL','PAC','GUA','MTQ','GUF','REU','MAY'
  ));
