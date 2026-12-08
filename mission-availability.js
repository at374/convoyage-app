(function (root) {
  'use strict';
  const JOURS = [
    ['lundi', 'lun.'], ['mardi', 'mar.'], ['mercredi', 'mer.'],
    ['jeudi', 'jeu.'], ['vendredi', 'ven.'], ['samedi', 'sam.'], ['dimanche', 'dim.']
  ];
  const dateParis = value => {
    const d = new Date(value);
    if (!Number.isFinite(d.getTime())) return '';
    return {
      jour: new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'Europe/Paris' }).format(d).replace(/\.$/, ''),
      date: new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Paris' }).format(d)
    };
  };
  function plageDates(debut, fin) {
    const a = dateParis(debut), b = dateParis(fin);
    if (!a) return '';
    if (!b || a.date === b.date) return a.jour + ' ' + a.date;
    return 'du ' + a.jour + ' ' + a.date + ' au ' + b.jour + ' ' + b.date;
  }
  function texteHebdomadaire(horaires, sens, debut, fin) {
    const jours = horaires && horaires[sens] && horaires[sens].jours;
    if (!jours || typeof jours !== 'object') return '';
    // Si une période de mission est fournie, ne montrer que les jours de semaine
    // réellement compris dans cette période (et non toute la grille hebdomadaire).
    const concernes = new Set();
    if (debut) {
      const a = Date.parse(debut), b = Date.parse(fin || debut);
      if (Number.isFinite(a) && Number.isFinite(b) && b >= a) {
        const fmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'Europe/Paris' });
        for (let t = a, n = 0; t <= b && n < 400; t += 6 * 60 * 60 * 1000, n++) concernes.add(fmt.format(new Date(t)));
        concernes.add(fmt.format(new Date(b)));
      }
    }
    const valeurs = JOURS.map(([nom, court]) => {
      if (concernes.size && !concernes.has(nom)) return null;
      if (!Object.prototype.hasOwnProperty.call(jours, nom)) return null;
      const v = jours[nom];
      const txt = Array.isArray(v) && v.length
        ? v.map(x => String(x).replace(/-/g, '–')).join(' / ')
        : v === null ? 'fermé' : '';
      return txt ? { court, txt } : null;
    });
    const groupes = [];
    for (let i = 0; i < valeurs.length; i++) {
      const v = valeurs[i];
      if (!v) continue;
      const last = groupes[groupes.length - 1];
      if (v.txt !== 'fermé' && last && last.txt === v.txt && last.end === i - 1) last.end = i;
      else groupes.push({ start: i, end: i, txt: v.txt });
    }
    return groupes.map(g => {
      const debut = JOURS[g.start][1], fin = JOURS[g.end][1];
      const nom = g.start === g.end ? debut : debut.replace(/\.$/, '') + '–' + fin;
      return nom + ' ' + g.txt;
    }).join(' · ');
  }
  const api = { plageDates, texteHebdomadaire };
  root.CPDisponibilites = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
