/* 26/12/2026 (Laurent : « les transports déjà recherchés doivent être aussi enregistrés comme pour les paramètres, quelque
   soit internet ou l'application, pour un seul convoyeur »). Copie sur le serveur, privée à chaque convoyeur (RLS), des
   résultats gardés jusqu'ici sur le seul appareil. Clés : « vue:<mission> », « plan:<mission> », « multi:<trajet> ». */
(function (racine) {
  'use strict';
  const TAILLE_MAX = 500000, DUREE = 30 * 86400000;
  function creer({ api, lire, ecrire, lireLocales, appliquer, attendre = 3000, maintenant = () => Date.now() }) {
    const minuteries = new Map(), enAttente = new Map();
    const uid = () => api?.session?.user_id || '';
    const cleSuivi = u => 'cp_transports_suivi:' + u;
    const suivi = u => lire(cleSuivi(u), {});
    const marquer = (u, cle, v) => { const s = suivi(u); if (v) s[cle] = v; else delete s[cle]; ecrire(cleSuivi(u), s); };
    async function envoyer(u, cle) {
      minuteries.delete(cle);
      const attendu = enAttente.get(cle), etat = suivi(u)[cle];
      if (!attendu || !etat || uid() !== u) return;
      try {
        if (attendu.donnees == null) await api.effacerTransport(cle);
        else if (JSON.stringify(attendu.donnees).length <= TAILLE_MAX) await api.enregistrerTransport(cle, attendu.donnees, etat.maj);
        // Une nouvelle version notée pendant l'envoi reste en attente.
        if (enAttente.get(cle) !== attendu) return;
        enAttente.delete(cle);
        marquer(u, cle, attendu.donnees == null ? null : { maj: etat.maj });
      } catch (_) { /* reste « attente » : renvoyé à la prochaine synchronisation */ }
    }
    function noter(cle, donnees) {
      const u = uid(); if (!u) return;
      enAttente.set(cle, { donnees });
      marquer(u, cle, { maj: maintenant(), attente: true, ...(donnees == null ? { efface: true } : {}) });
      clearTimeout(minuteries.get(cle));
      minuteries.set(cle, setTimeout(() => envoyer(u, cle), attendre));
    }
    // Renvoie le nombre de résultats repris du serveur (ou retirés parce qu'effacés sur un autre appareil).
    async function synchroniser() {
      const u = uid(); if (!u) return 0;
      const liste = await api.transportsListe();
      if (uid() !== u || !Array.isArray(liste)) return 0;
      const serveur = new Map(), locales = lireLocales(); let changes = 0;
      for (const l of liste) {
        const maj = Date.parse(l.updated_at);
        if (maj < maintenant() - DUREE) { try { await api.effacerTransport(l.cle); marquer(u, l.cle, null); } catch (_) {} continue; }
        serveur.set(l.cle, maj);
        const s = suivi(u)[l.cle];
        if (s?.attente) continue;
        if (s && maj <= s.maj && (l.cle in locales)) continue;
        const donnees = await api.transportDonnees(l.cle);
        if (uid() !== u) return changes;
        if (donnees == null || suivi(u)[l.cle]?.attente) continue;
        appliquer(l.cle, donnees); marquer(u, l.cle, { maj }); changes++;
      }
      // Envois restés en attente, et recherches faites sur cet appareil avant la mise en place du serveur.
      for (const [cle, s] of Object.entries(suivi(u))) {
        if (s.attente && !minuteries.has(cle)) {
          if (!s.efface && !(cle in locales)) { marquer(u, cle, null); continue; }
          enAttente.set(cle, { donnees: s.efface ? null : locales[cle] });
          await envoyer(u, cle);
        } else if (!s.attente && !serveur.has(cle) && liste.length < 1000) {
          if (cle in locales) { appliquer(cle, null); delete locales[cle]; changes++; }
          marquer(u, cle, null);
        }
      }
      for (const [cle, donnees] of Object.entries(locales)) {
        if (uid() !== u) break;
        if (serveur.has(cle) || suivi(u)[cle]) continue;
        noter(cle, donnees); clearTimeout(minuteries.get(cle)); minuteries.delete(cle); await envoyer(u, cle);
      }
      return changes;
    }
    return { noter, synchroniser };
  }
  const api = { creer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else racine.CPTransportsSync = api;
})(typeof window !== 'undefined' ? window : globalThis);
