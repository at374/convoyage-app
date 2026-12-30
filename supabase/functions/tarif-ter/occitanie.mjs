// Lecture du simulateur officiel TER liO (simu-flex-liotrain-occitanie.fr). Aucun prix calculé ni estimé.
import { cleGare } from "./bretagne.mjs";

export const DEPARTEMENTS_OCCITANS = ["09", "11", "12", "30", "31", "32", "34", "46", "48", "65", "66", "81", "82"];
export function garesOccitanie(liste) {
  return new Map((Array.isArray(liste) ? liste : []).map((g) => [cleGare(g.name), g.id]));
}
// Plein tarif d'un aller simple, 26 ans et plus. Un autre type de liaison n'est pas interprété.
export function prixOccitanie(j) {
  const n = Number(j?.single_full_price);
  return j?.od_type === "normal" && n > 0 ? [{ via: "DIRECT", plein: n, carte: null, remise: null }] : [];
}
