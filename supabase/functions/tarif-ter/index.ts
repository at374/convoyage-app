// Convoyage Ultra — prix TER Auvergne-Rhône-Alpes, Bretagne et Occitanie (fonction Supabase Edge, Deno).
// Interroge le comparateur officiel de la Région pour un trajet, réservé aux abonnés connectés.
// Destinations fixes, gares vérifiées dans sa liste, rien n'est journalisé ni écrit en base.
import { CARTES, gares, normaliser, prix, trouverGare } from "./parse.mjs";
import { cleGare, DEPARTEMENTS_BRETONS, garesBretagne, jeton, prixBretagne } from "./bretagne.mjs";
import { DEPARTEMENTS_OCCITANS, garesOccitanie, prixOccitanie } from "./occitanie.mjs";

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

// Département du point, par le service officiel des communes : une région n'est retenue que si les deux gares y sont.
const departement = async (p: unknown) => {
  const { lat, lon } = (p ?? {}) as Record<string, unknown>;
  // Hors du rectangle Bretagne ou Occitanie, inutile d'interroger le service des communes.
  if (typeof lat !== "number" || typeof lon !== "number") return "";
  const bzh = lat >= 47 && lat <= 49 && lon >= -5.3 && lon <= -0.9, occ = lat >= 42.3 && lat <= 45.1 && lon >= -0.4 && lon <= 4.9;
  if (!bzh && !occ) return "";
  const r = await fetch(`https://geo.api.gouv.fr/communes?lat=${lat}&lon=${lon}&fields=codeDepartement`, { signal: AbortSignal.timeout(8_000) });
  if (!r.ok) return "";
  return String((await r.json())?.[0]?.codeDepartement ?? "");
};

const OCC = "https://simu-flex-liotrain-occitanie.fr";
let listeOcc: { a: number; v: Map<string, number> } | null = null;
const demander = async (chemin: string) => {
  const r = await fetch(OCC + chemin, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error("simulateur " + r.status);
  return await r.json();
};
const occitanie = async (de: string, vers: string) => {
  const k = "occ|" + de + "|" + vers;
  const vu = memoire.get(k);
  if (vu && Date.now() - vu.a < DUREE) return vu.v;
  if (!listeOcc || Date.now() - listeOcc.a > DUREE) listeOcc = { a: Date.now(), v: garesOccitanie(await demander("/api/stations")) };
  const depart = listeOcc.v.get(cleGare(de)), arrivee = listeOcc.v.get(cleGare(vers));
  let v: unknown = { prix: [], raison: "gare absente du simulateur", region: "Occitanie" };
  if (depart && arrivee) {
    const q = new URLSearchParams({ from_station_id: String(depart), to_station_id: String(arrivee), trip_number: "1" });
    v = { prix: prixOccitanie(await demander("/api/new?" + q)), tarif2026: true, region: "Occitanie" };
  }
  if (memoire.size > 500) memoire.clear();
  memoire.set(k, { a: Date.now(), v });
  return v;
};

const BZH = "https://terbretagne.concept-image.fr";
let listeBzh: { a: number; v: Map<string, string> } | null = null;
// Le formulaire breton demande un jeton et un cookie de visite, pris sur sa page d'accueil à chaque recherche.
const bretagne = async (de: string, vers: string) => {
  const k = "bzh|" + de + "|" + vers;
  const vu = memoire.get(k);
  if (vu && Date.now() - vu.a < DUREE) return vu.v;
  const accueil = await fetch(BZH + "/", { signal: AbortSignal.timeout(15_000) });
  if (!accueil.ok) throw new Error("comparateur " + accueil.status);
  const html = await accueil.text();
  if (!listeBzh || Date.now() - listeBzh.a > DUREE) listeBzh = { a: Date.now(), v: garesBretagne(html) };
  const depart = listeBzh.v.get(cleGare(de)), arrivee = listeBzh.v.get(cleGare(vers));
  let v: unknown = { prix: [], raison: "gare absente du comparateur" };
  if (depart && arrivee) {
    const cookie = accueil.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const r = await fetch(BZH + "/result", {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { cookie, "x-requested-with": "XMLHttpRequest", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ _token: jeton(html), origin_station: depart, destination_station: arrivee, profile: "3", profile_type: "1", frequency: "4" }),
    });
    if (!r.ok) throw new Error("comparateur " + r.status);
    // Année non indiquée par ce comparateur : tenu pour 2026 tant que 2027 n'est pas confirmé.
    v = { prix: prixBretagne(await r.text()), tarif2026: true, region: "Bretagne" };
  }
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
  // 31/12/2026 : la tâche serveur des prix (clé de service, jamais dans un navigateur) est admise sans abonnement.
  // Elle envoie la même clé en « apikey » et en session : seule une clé de service ouvre la liste des comptes (réponse ignorée).
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  let admis = !!service && session === "Bearer " + service;
  if (!admis && session === "Bearer " + cle) {
    admis = await fetch(base + "/auth/v1/admin/users?page=1&per_page=1", { headers: { authorization: session, apikey: cle }, signal: AbortSignal.timeout(8_000) })
      .then((r) => r.ok, () => false);
  }
  if (!admis) try {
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
    const [dd, dv] = await Promise.all([departement(d.dePoint), departement(d.versPoint)]);
    if (DEPARTEMENTS_BRETONS.includes(dd) && DEPARTEMENTS_BRETONS.includes(dv)) return reponse(await bretagne(de, vers));
    if (DEPARTEMENTS_OCCITANS.includes(dd) && DEPARTEMENTS_OCCITANS.includes(dv)) return reponse(await occitanie(de, vers));
    if (!liste || Date.now() - liste.a > DUREE) liste = { a: Date.now(), v: gares(await lire("/")) };
    const depart = trouverGare(liste.v, de), arrivee = trouverGare(liste.v, vers);
    if (!depart || !arrivee) return reponse({ prix: [], raison: "gare absente du comparateur" });
    const carte = Object.hasOwn(CARTES, String(d.carte)) ? CARTES[String(d.carte) as keyof typeof CARTES] : null;
    const resultat = await chercher(depart, arrivee, periode, carte?.profile ?? "3", carte?.card ?? "");
    // Année du tarif : la remise de semaine illico LIBERTÉ vaut 25 % en 2026, 30 % en 2027 (trajet témoin).
    const temoin = await chercher("ANNECY", "RUMILLY", "1", "3", "");
    const ancien = temoin.some((p) => p.remise === 25);
    const nouveau = temoin.some((p) => p.remise === 30);
    const anneeTarif = ancien === nouveau ? null : ancien ? 2026 : 2027;
    // Compatibilité avec les clients existants : toute année non confirmée reste indicative.
    return reponse({ prix: resultat, tarif2026: anneeTarif !== 2027, anneeTarif });
  } catch (_) {
    return reponse({ erreur: "Comparateur TER injoignable" }, 502);
  }
});
