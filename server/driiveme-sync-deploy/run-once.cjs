/* Point d'entrée "one-shot" pour GitHub Actions (12/12/2026, migration Cloud Run -> hébergement
 * gratuit, à la demande de Laurent : "il faut les mettre sur autre chose gratuit" / "je veux que la
 * synchronisation se fasse normalement comme avant").
 *
 * Réutilise tel quel runSync() et evaluerAlertesFiltrees() de driiveme-sync.cjs — AUCUNE logique
 * dupliquée, AUCUN changement de comportement : même rotation nationale/régionale/étrangère, mêmes
 * curseurs, même session persistante, même pause progressive anti-Cloudflare, mêmes purges. Toute la
 * mémoire d'un appel à l'autre (plateforme_curseurs, plateforme_sessions, sources_etat,
 * plateforme_passes_etat, plateforme_sync_cycles) vit déjà dans Supabase, jamais dans le process —
 * passer d'un serveur Cloud Run longue durée à un process GitHub Actions neuf à chaque appel ne
 * change donc rien au fonctionnement, seulement la façon dont /sync est déclenché.
 *
 * require('./driiveme-sync.cjs') démarre quand même, en effet de bord inchangé du fichier original,
 * son petit serveur HTTP /sync + /health (inutile ici, personne ne l'appelle) : PORT=0 lui fait
 * prendre un port libre au hasard pour ne jamais entrer en conflit, et process.exit() ci-dessous
 * arrête le process immédiatement une fois le travail terminé, sans attendre que ce serveur se ferme.
 */
'use strict';
if (!process.env.PORT) process.env.PORT = '0';
const { runSync } = require('./driiveme-sync.cjs');
const { evaluerAlertesFiltrees } = require('./alertes-filtre.cjs');

(async () => {
  try {
    const result = await runSync();
    // Même garde-fou que dans le serveur HTTP original : une erreur ici ne doit jamais faire
    // échouer tout le run (la synchro DriiveMe elle-même a déjà réussi à ce stade).
    try {
      result.alertes_filtrees = await evaluerAlertesFiltrees(
        process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.DRIIVEME_USER_ID
      );
    } catch (e) {
      console.error(`[driiveme-sync] évaluation des alertes filtrées échouée : ${e.message}`);
    }
    console.log('[driiveme-sync] résultat : ' + JSON.stringify(result));
    process.exit(result.statut === 'erreur' ? 1 : 0);
  } catch (e) {
    console.error(`[driiveme-sync] échec : ${e.message}`);
    process.exit(1);
  }
})();
