-- À exécuter dans Supabase SQL Editor.
--
-- 05/12/2026 (Laurent : « pourquoi il est écrit 1982 trajets disponibles [sur DriiveMe] et qu'il n'en
-- affiche que 582/574 sur Convoyage Ultra ») : diagnostic complet — 5023 missions DriiveMe « disponible »
-- en base ont une échéance (livraison, ou à défaut prise en charge) déjà passée de plus de 24h, ce qui les
-- fait exclure de l'affichage par `estSuiviDisponible()` côté app.js (à raison : une mission dont la
-- fenêtre est passée ne peut plus être réellement disponible). Le souci est que TOUS les mécanismes de
-- purge serveur existants (`marquerMissionsAbsentes`, la purge précise par département, le filet de
-- secours 48h, et le recontrôle borné des vieilles fiches) ne sélectionnent leurs candidats QUE par
-- fraîcheur de `last_seen_at` — jamais par l'échéance propre de la mission. Si `last_seen_at` est
-- (re)devenu récent pour une raison quelconque sans que la fiche ait été réellement revérifiée (constaté :
-- des milliers de lignes partagent un `last_seen_at` identique à la microseconde près, signature d'une
-- écriture SQL directe plutôt que du code de synchronisation), la mission reste « disponible » indéfiniment
-- — aucun des mécanismes ci-dessus ne la reconsidère jamais puisqu'aucun ne regarde sa propre échéance.
--
-- Cette fonction comble ce trou : elle purge directement (sans requête vers le site, donc sans quota ni
-- blocage Cloudflare à craindre, et sans limite de nombre par cycle) toute mission « disponible » dont la
-- fenêtre connue (livraison, sinon prise en charge) est passée depuis plus de `p_grace_heures` — avec une
-- marge par défaut de 24h pour rester tolérant aux imprécisions d'horaire du site. Appelée à chaque cycle
-- par driiveme-sync.cjs (table par table, via REST : /rest/v1/rpc/cp_purger_missions_echeance_passee).
create or replace function public.cp_purger_missions_echeance_passee(p_user_id uuid, p_platform text, p_grace_heures int default 24)
returns int
language sql
security definer
set search_path = public
as $$
  with purgees as (
    update public.missions
    set status = 'plus_vue'
    where user_id = p_user_id
      and platform = p_platform
      and kind = 'disponible'
      and status = 'disponible'
      and coalesce(delivery_end, delivery_start, pickup_start) < now() - make_interval(hours => greatest(p_grace_heures, 0))
    returning 1
  )
  select count(*)::int from purgees;
$$;
