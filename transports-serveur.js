/* 26/12/2026 (Laurent : « les transports déjà recherchés doivent être aussi enregistrés comme pour les paramètres, quelque
   soit internet ou l'application, pour un seul convoyeur »). Copie sur le serveur, privée à chaque convoyeur (RLS), des
   résultats gardés jusqu'ici sur le seul appareil. Clés : « vue:<mission> », « plan:<mission> », « multi:<trajet> ». */
(function (racine) {
  'use strict';
  const TAILLE_MAX = 500000, DUREE = 30 * 86400000;
  // Trop gros pour le serveur : on retire les réserves de trajets secondaires plutôt que de ne rien enregistrer.
  function alleger(donnees) {
    if (JSON.stringify(donnees).length <= TAILLE_MAX) return donnees;
    if (!donnees?.views) return null;
    const copie = JSON.parse(JSON.stringify(donnees));
    delete copie.endpointHistory; delete copie.olderJonction;
    for (const champ of ['latePool', 'hiddenPool', 'extraCandidates', 'beforeDeadlinePool', 'alternatives']) {
      for (const vue of Object.values(copie.views)) delete vue[champ];
      if (JSON.stringify(copie).length <= TAILLE_MAX) return copie;
    }
    // 30/12/2026 : la liste affichée n'est plus supprimée d'un bloc ; on l'éclaircit régulièrement, sur toute la journée.
    for (let reste = true; reste;) {
      reste = false;
      for (const vue of Object.values(copie.views)) {
        const liste = vue.others;
        if (!Array.isArray(liste) || !liste.length) continue;
        vue.others = liste.length > 4 ? liste.filter((_, i) => i % 4 !== 3) : liste.slice(0, -1);
        reste = true;
      }
      if (JSON.stringify(copie).length <= TAILLE_MAX) return copie;
    }
    return null;
  }
  const plusRecente = (donnees, maj) => Number(donnees?.savedAt) > maj + 60000;
  function creer({ api, lire, ecrire, lireLocales, appliquer, attendre = 3000, maintenant = () => Date.now() }) {
    const minuteries = new Map(), enAttente = new Map();
    const uid = () => api?.session?.user_id || '';
    const cleSuivi = u => 'cp_transports_suivi:' + u;
    const suivi = u => lire(cleSuivi(u), {});
    const marquer = (u, cle, v) => { const s = suivi(u); if (v) s[cle] = v; else delete s[cle]; ecrire(cleSuivi(u), s); };
    async function envoyer(u, cle) {
      minuteries.delete(cle);
      const attendu = enAttente.get(cle);
      if (!attendu || uid() !== u) return;
      // La date vient de la mémoire : appareil plein, le suivi n'a peut-être pas pu être écrit.
      const maj = attendu.maj;
      let trop = false;
      try {
        if (attendu.donnees == null) await api.effacerTransport(cle);
        else { const d = alleger(attendu.donnees); if (d) await api.enregistrerTransport(cle, d, maj); else trop = true; }
        // Une nouvelle version notée pendant l'envoi reste en attente.
        if (enAttente.get(cle) !== attendu) return;
        enAttente.delete(cle);
        marquer(u, cle, attendu.donnees == null ? null : { maj, ...(trop ? { trop: true } : {}) });
      } catch (_) { /* reste « attente » : renvoyé à la prochaine synchronisation */ }
    }
    function noter(cle, donnees) {
      const u = uid(); if (!u) return;
      const maj = maintenant();
      enAttente.set(cle, { donnees, maj });
      marquer(u, cle, { maj, attente: true, ...(donnees == null ? { efface: true } : {}) });
      clearTimeout(minuteries.get(cle));
      minuteries.set(cle, setTimeout(() => envoyer(u, cle), attendre));
    }
    // Renvoie le nombre de résultats repris du serveur (ou retirés parce qu'effacés sur un autre appareil).
    // L'application passe en arrière-plan : envoyer tout de suite ce qui attendait.
    function vider() {
      const u = uid();
      return Promise.all([...minuteries].map(([cle, t]) => { clearTimeout(t); return envoyer(u, cle); }));
    }
    let enCours = null;
    function synchroniser() {
      return enCours || (enCours = reprendre().finally(() => { enCours = null; }));
    }
    async function reprendre() {
      const u = uid(); if (!u) return 0;
      const liste = await api.transportsListe();
      if (uid() !== u || !Array.isArray(liste)) return 0;
      const serveur = new Map(), locales = lireLocales(); let changes = 0;
      // Du plus ancien au plus récent : quand la place manque, l'appareil garde les recherches les plus récentes.
      for (const l of [...liste].reverse()) {
        const maj = Date.parse(l.updated_at);
        if (maj < maintenant() - DUREE) { try { await api.effacerTransport(l.cle); marquer(u, l.cle, null); } catch (_) {} continue; }
        serveur.set(l.cle, maj);
        const s = suivi(u)[l.cle];
        if (s?.attente) continue;
        // 30/12/2026 (Laurent : la recherche de l'application absente du site) : un envoi peut se perdre sans rien dire.
        // Une copie de l'appareil plus récente que celle du serveur n'est pas écrasée : elle est renvoyée plus bas.
        if (plusRecente(locales[l.cle], maj)) continue;
        // 29/12/2026 (blocage à chaque retour dans l'application) : déjà reçue, on ne la retélécharge pas, même si
        // l'appareil ne l'a pas gardée faute de place (elle est reprise à l'ouverture, voir recuperer).
        if (s && maj <= s.maj) continue;
        const donnees = await api.transportDonnees(l.cle);
        if (uid() !== u) return changes;
        if (donnees == null || suivi(u)[l.cle]?.attente) continue;
        appliquer(l.cle, donnees); marquer(u, l.cle, { maj }); changes++;
      }
      // Envois restés en attente, et recherches faites sur cet appareil avant la mise en place du serveur.
      for (const [cle, s] of Object.entries(suivi(u))) {
        if (s.attente && !minuteries.has(cle)) {
          if (!s.efface && !(cle in locales)) { marquer(u, cle, null); continue; }
          enAttente.set(cle, { donnees: s.efface ? null : locales[cle], maj: s.maj });
          await envoyer(u, cle);
        } else if (!s.attente && !s.trop && !serveur.has(cle) && liste.length < 1000) {
          if (cle in locales) { appliquer(cle, null); delete locales[cle]; changes++; }
          marquer(u, cle, null);
        }
      }
      for (const [cle, donnees] of Object.entries(locales)) {
        if (uid() !== u) break;
        if (serveur.has(cle) ? !plusRecente(donnees, serveur.get(cle)) || suivi(u)[cle]?.attente : suivi(u)[cle]) continue;
        noter(cle, donnees); clearTimeout(minuteries.get(cle)); minuteries.delete(cle); await envoyer(u, cle);
      }
      return changes;
    }
    // Une recherche gardée sur le serveur mais absente de l'appareil : reprise seulement quand on l'ouvre.
    async function recuperer(cle) {
      const u = uid(); if (!u || cle in lireLocales() || suivi(u)[cle]?.attente) return false;
      const donnees = await api.transportDonnees(cle);
      if (uid() !== u || donnees == null || suivi(u)[cle]?.attente) return false;
      appliquer(cle, donnees); marquer(u, cle, { maj: suivi(u)[cle]?.maj || maintenant() });
      return true;
    }
    return { noter, synchroniser, vider, recuperer };
  }
  const api = { creer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else racine.CPTransportsSync = api;
})(typeof window !== 'undefined' ? window : globalThis);
