-- 30/12/2026 : la carte illico LIBERTÉ était proposée dans l'application mais refusée par la base.
alter table public.reglages drop constraint reglages_carte_sncf_check,
  add constraint reglages_carte_sncf_check check (carte_sncf = any (array['aucune','avantage_jeune','avantage_adulte','avantage_senior','illico_liberte','illico_liberte_jeunes','illico_solidaire','illico_mobilite','liberte']));
