// Convoyage Ultra — relais de l'API SNCF (fonction Supabase Edge, Deno).
// Garde la clé côté serveur (secret SNCF_API_TOKEN), réservé aux abonnés connectés, une seule destination
// (calcul d'itinéraire entre deux gares), paramètres vérifiés, rien n'est journalisé ni écrit en base.
const CIBLE = "https://api.sncf.com/v1/coverage/sncf/journeys";
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};
const reponse = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reponse({ erreur: "Méthode non autorisée" }, 405);
  const session = req.headers.get("authorization") ?? "";
  const cle = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const base = Deno.env.get("SUPABASE_URL") ?? "";
  if (!/^Bearer\s+\S+/.test(session) || !cle || !base) return reponse({ erreur: "Connexion requise" }, 401);
  // Trusted server calls require the exact nonempty project service-role secret, never a claimed JWT role.
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const serveur = serviceKey.length > 0 && session === "Bearer " + serviceKey && cle === serviceKey;
  if (!serveur) try {
    // Abonnement valide vérifié par la base avec la session du convoyeur : le quota SNCF est partagé.
    const droit = await fetch(base + "/rest/v1/rpc/abonnement_valide", {
      method: "POST", headers: { authorization: session, apikey: cle, "content-type": "application/json" }, body: "{}",
      signal: AbortSignal.timeout(8_000),
    });
    if (!droit.ok || (await droit.json()) !== true) return reponse({ erreur: "Abonnement requis" }, 401);
  } catch (_) {
    return reponse({ erreur: "Vérification de la connexion impossible" }, 502);
  }
  const jeton = Deno.env.get("SNCF_API_TOKEN");
  if (!jeton) return reponse({ erreur: "Relais SNCF non configuré (secret SNCF_API_TOKEN absent)" }, 503);
  let demande: Record<string, unknown>;
  try { demande = await req.json(); } catch (_) { return reponse({ erreur: "Requête illisible" }, 400); }
  const { from, to, datetime, represents } = demande as Record<string, string>;
  const gare = /^stop_area:SNCF:\d{8}$/;
  if (!gare.test(from ?? "") || !gare.test(to ?? "") || !/^\d{8}T\d{6}$/.test(datetime ?? "") || !["arrival", "departure"].includes(represents))
    return reponse({ erreur: "Paramètres non reconnus" }, 400);
  const url = CIBLE + "?" + new URLSearchParams({ from, to, datetime, datetime_represents: represents, count: "12", min_nb_journeys: "6", data_freshness: "realtime" });
  try {
    const r = await fetch(url, { headers: { authorization: "Basic " + btoa(jeton + ":") }, signal: AbortSignal.timeout(15_000) });
    if (r.status === 401 || r.status === 403) return reponse({ erreur: "Clé SNCF refusée" }, 503);
    if (r.status === 404) return reponse({ journeys: [] });
    if (!r.ok) return reponse({ erreur: "API SNCF " + r.status }, 502);
    return reponse(await r.json());
  } catch (_) {
    return reponse({ erreur: "API SNCF injoignable" }, 502);
  }
});
