// Convoyage Ultra — prix TER Auvergne-Rhône-Alpes (fonction Supabase Edge, Deno).
// Interroge le comparateur officiel de la Région pour un trajet, réservé aux abonnés connectés.
// Une seule destination, gares vérifiées dans sa liste, rien n'est journalisé ni écrit en base.
import { CARTES, gares, normaliser, prix } from "./parse.mjs";

const SITE = "https://ter-aura.concept-image.fr";
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};
const reponse = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

let liste: { a: number; v: Map<string, string> } | null = null;
const memoire = new Map<string, { a: number; v: unknown }>();
const DUREE = 6 * 3600_000;
const lire = async (chemin: string) => {
  const r = await fetch(SITE + chemin, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error("comparateur " + r.status);
  return await r.text();
};
// Gardé 6 h par gare de départ, arrivée, période et carte.
const chercher = async (depart: string, arrivee: string, period: string, profile: string, card: string) => {
  const k = [depart, arrivee, period, profile, card].join("|");
  const vu = memoire.get(k);
  if (vu && Date.now() - vu.a < DUREE) return vu.v as ReturnType<typeof prix>;
  const q = new URLSearchParams({ depart, arrivee, profile, frequency: "3", class: "2", period, ...(card ? { card } : {}) });
  const v = prix(await lire("/listing?" + q));
  if (memoire.size > 500) memoire.clear();
  memoire.set(k, { a: Date.now(), v });
  return v;
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reponse({ erreur: "Méthode non autorisée" }, 405);
  const session = req.headers.get("authorization") ?? "";
  const cle = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const base = Deno.env.get("SUPABASE_URL") ?? "";
  if (!/^Bearer\s+\S+/.test(session) || !cle || !base) return reponse({ erreur: "Connexion requise" }, 401);
  try {
    const droit = await fetch(base + "/rest/v1/rpc/abonnement_valide", {
      method: "POST", headers: { authorization: session, apikey: cle, "content-type": "application/json" }, body: "{}",
      signal: AbortSignal.timeout(8_000),
    });
    if (!droit.ok || (await droit.json()) !== true) return reponse({ erreur: "Abonnement requis" }, 401);
  } catch (_) {
    return reponse({ erreur: "Vérification de la connexion impossible" }, 502);
  }
  let d: Record<string, unknown>;
  try { d = await req.json(); } catch (_) { return reponse({ erreur: "Requête illisible" }, 400); }
  const de = normaliser(String(d.de ?? "").slice(0, 80)), vers = normaliser(String(d.vers ?? "").slice(0, 80));
  const periode = d.weekend === true ? "2" : "1";
  if (!de || !vers || de === vers) return reponse({ erreur: "Paramètres non reconnus" }, 400);
  try {
    if (!liste || Date.now() - liste.a > DUREE) liste = { a: Date.now(), v: gares(await lire("/")) };
    const depart = liste.v.get(de), arrivee = liste.v.get(vers);
    if (!depart || !arrivee) return reponse({ prix: [], raison: "gare absente du comparateur" });
    const carte = Object.hasOwn(CARTES, String(d.carte)) ? CARTES[String(d.carte) as keyof typeof CARTES] : null;
    const resultat = await chercher(depart, arrivee, periode, carte?.profile ?? "3", carte?.card ?? "");
    // Année du tarif : la remise de semaine illico LIBERTÉ vaut 25 % en 2026, 30 % en 2027 (trajet témoin).
    const temoin = await chercher("ANNECY", "RUMILLY", "1", "3", "");
    return reponse({ prix: resultat, tarif2026: temoin.some((p) => p.remise === 25) });
  } catch (_) {
    return reponse({ erreur: "Comparateur TER injoignable" }, 502);
  }
});
