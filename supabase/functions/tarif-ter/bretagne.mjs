// Lecture du comparateur officiel TER BreizhGo (terbretagne.concept-image.fr). Aucun prix calculé ni estimé.
import { decoder, normaliser } from "./parse.mjs";

export const DEPARTEMENTS_BRETONS = ["22", "29", "35", "56"];
const texte = (s) => decoder(String(s).replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
export const cleGare = (s) => normaliser(s).replace(/\bSAINTE\b/g, "STE").replace(/\bSAINT\b/g, "ST");

export function garesBretagne(html) {
  const out = new Map();
  for (const m of String(html).matchAll(/<option[^>]*value="(\d+)"[^>]*>([^<]+)</g)) out.set(cleGare(decoder(m[2])), m[1]);
  return out;
}
export const jeton = (html) => /name="_token"[^>]*value="([^"]+)"/.exec(String(html))?.[1] ?? "";

// Seul le billet à l'unité « Voyage TER BreizhGo » : ni pack, ni pass, ni tarif du samedi.
export function prixBretagne(html) {
  for (const bloc of String(html).split("resultBlock__wrapper").slice(1)) {
    const titre = texte((/resultBlock__title[^>]*>([\s\S]*?)resultBlock__price/.exec(bloc)?.[1] ?? "").replace(/<[^<]*$/, ""))
      .replace(/Recommandé/i, "").trim();
    if (titre !== "Voyage TER BreizhGo") continue;
    const n = Number(texte(/resultBlock__price__value[^>]*>([\s\S]*?)<\/span>/.exec(bloc)?.[1] ?? "").replace(/[^\d,]/g, "").replace(",", "."));
    return n > 0 ? [{ via: "DIRECT", plein: n, carte: null, remise: null }] : [];
  }
  return [];
}
