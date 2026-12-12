/* Point d'entrée "one-shot" pour GitHub Actions (12/12/2026, migration Cloud Run -> hébergement
 * gratuit, même principe que driiveme-sync/run-once.cjs, validé en premier).
 *
 * Réutilise tel quel runSync() de hiflow-sync.cjs — AUCUNE logique dupliquée, AUCUN changement de
 * comportement : même boucle multi-convoyeurs (listerUtilisateursHiflowActifs), mêmes régions, même
 * nettoyage, mêmes curseurs. Toute la mémoire d'un appel à l'autre vit déjà dans Supabase
 * (plateforme_curseurs, sources_etat, plateforme_identifiants), jamais dans le process — passer d'un
 * serveur Cloud Run longue durée à un process GitHub Actions neuf à chaque appel ne change donc rien
 * au fonctionnement, seulement la façon dont /sync est déclenché.
 *
 * require('./hiflow-sync.cjs') démarre quand même, en effet de bord inchangé du fichier original, son
 * petit serveur HTTP /sync + /health (inutile ici, personne ne l'appelle) : PORT=0 lui fait prendre un
 * port libre au hasard pour ne jamais entrer en conflit, et process.exit() ci-dessous arrête le
 * process immédiatement une fois le travail terminé, sans attendre que ce serveur se ferme.
 */
'use strict';
if (!process.env.PORT) process.env.PORT = '0';
const { runSync } = require('./hiflow-sync.cjs');

(async () => {
  try {
    const result = await runSync();
    console.log('[hiflow-sync] résultat : ' + JSON.stringify(result));
    // L'échec d'UN convoyeur est déjà géré et consigné par runSync() lui-même (sources_etat,
    // plateforme_identifiants) sans jamais empêcher la synchro des autres — on ne fait donc pas
    // échouer tout le run GitHub Actions pour ça, seulement si runSync() lève une exception générale.
    process.exit(0);
  } catch (e) {
    console.error(`[hiflow-sync] échec : ${e.message}`);
    process.exit(1);
  }
})();
