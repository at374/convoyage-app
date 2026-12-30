// Lecture du comparateur officiel TER Auvergne-Rhône-Alpes (ter-aura.concept-image.fr). Aucun prix calculé ni estimé.
export const normaliser = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

export function gares(html) {
  const out = new Map();
  for (const m of String(html).matchAll(/<option[^>]*value="([^"]+)"/g)) {
    const v = decoder(m[1]);
    out.set(normaliser(v), v);
  }
  return out;
}

// Cartes régionales que le comparateur sait calculer (valeurs de son formulaire).
export const CARTES = {
  illico_liberte: { card: "1", profile: "3" }, illico_liberte_jeunes: { card: "2", profile: "2" },
  illico_solidaire: { card: "3", profile: "3" }, illico_mobilite: { card: "4", profile: "3" },
};

// La page écrit les accents en entités (« R&Eacute;SULTATS ») : on les rétablit avant de lire.
const SIGNES = { acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", cedil: "\u0327" };
export const decoder = (s) => String(s)
  .replace(/&([A-Za-z])(acute|grave|circ|uml|cedil);/g, (_, l, a) => (l + SIGNES[a]).normalize("NFC"))
  .replace(/&nbsp;/g, " ").replace(/&euro;/g, "€").replace(/&#0?39;|&apos;|&rsquo;/g, "'").replace(/&amp;/g, "&");

const euros = (s) => Number(String(s).replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));

export function prix(html) {
  const texte = decoder(String(html).replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
  const resultats = texte.split("RÉSULTATS DE VOTRE RECHERCHE")[1];
  if (!resultats) return [];
  const morceaux = resultats.split(/(?:^| )((?:DIRECT|VIA [A-ZÀ-Ü0-9' -]+?))(?= Billet )/);
  const blocs = morceaux.length === 1 ? [["", morceaux[0]]] : [];
  for (let i = 1; i < morceaux.length; i += 2) blocs.push([morceaux[i].trim(), morceaux[i + 1]]);
  return blocs.map(([via, t]) => {
    const plein = /Plein [Tt]arif[^€]{0,40}?Prix : ([\d\s\u00a0\u202f]+,\d\d) ?€/.exec(t);
    const carte = /Billet illico (?:LIBERT[EÉ](?: JEUNES)?|SOLIDAIRE|MOBILIT[EÉ]) (?:semaine |week-end )?- ?(\d+) ?% Prix : ([\d\s\u00a0\u202f]+,\d\d) ?€/.exec(t);
    return { via, plein: plein ? euros(plein[1]) : null, carte: carte ? euros(carte[2]) : null, remise: carte ? Number(carte[1]) : null };
  }).filter((b) => b.plein > 0 || b.carte > 0);
}
