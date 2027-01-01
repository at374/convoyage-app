// Convoyage Ultra V78 — géographie (fonctions pures, sans service extérieur ni envoi de données).
// Départements, régions, villes principales ; suggestions dès 3 lettres ; filtres départ / arrivée ;
// distances ESTIMÉES (à vol d'oiseau × coefficient routier) : jamais présentées comme exactes.
(function (root) {
  'use strict';
  const REGIONS = {
    ARA: 'Auvergne-Rhône-Alpes', BFC: 'Bourgogne-Franche-Comté', BRE: 'Bretagne', CVL: 'Centre-Val de Loire', COR: 'Corse',
    GES: 'Grand Est', HDF: 'Hauts-de-France', IDF: 'Île-de-France', NOR: 'Normandie', NAQ: 'Nouvelle-Aquitaine',
    OCC: 'Occitanie', PDL: 'Pays de la Loire', PAC: 'Provence-Alpes-Côte d’Azur',
    GUA: 'Guadeloupe', MTQ: 'Martinique', GUF: 'Guyane', REU: 'La Réunion', MAY: 'Mayotte'
  };
  // code : [nom, région, chef-lieu, latitude, longitude du chef-lieu]
  const D = {
    '01': ['Ain', 'ARA', 'Bourg-en-Bresse', 46.205, 5.226], '02': ['Aisne', 'HDF', 'Laon', 49.564, 3.620], '03': ['Allier', 'ARA', 'Moulins', 46.566, 3.333],
    '04': ['Alpes-de-Haute-Provence', 'PAC', 'Digne-les-Bains', 44.092, 6.236], '05': ['Hautes-Alpes', 'PAC', 'Gap', 44.559, 6.079], '06': ['Alpes-Maritimes', 'PAC', 'Nice', 43.710, 7.262],
    '07': ['Ardèche', 'ARA', 'Privas', 44.735, 4.599], '08': ['Ardennes', 'GES', 'Charleville-Mézières', 49.763, 4.720], '09': ['Ariège', 'OCC', 'Foix', 42.965, 1.607],
    '10': ['Aube', 'GES', 'Troyes', 48.297, 4.074], '11': ['Aude', 'OCC', 'Carcassonne', 43.213, 2.349], '12': ['Aveyron', 'OCC', 'Rodez', 44.350, 2.575],
    '13': ['Bouches-du-Rhône', 'PAC', 'Marseille', 43.296, 5.370], '14': ['Calvados', 'NOR', 'Caen', 49.183, -0.371], '15': ['Cantal', 'ARA', 'Aurillac', 44.926, 2.440],
    '16': ['Charente', 'NAQ', 'Angoulême', 45.648, 0.156], '17': ['Charente-Maritime', 'NAQ', 'La Rochelle', 46.160, -1.151], '18': ['Cher', 'CVL', 'Bourges', 47.081, 2.399],
    '19': ['Corrèze', 'NAQ', 'Tulle', 45.267, 1.772], '2A': ['Corse-du-Sud', 'COR', 'Ajaccio', 41.919, 8.738], '2B': ['Haute-Corse', 'COR', 'Bastia', 42.697, 9.451],
    '21': ['Côte-d’Or', 'BFC', 'Dijon', 47.322, 5.041], '22': ['Côtes-d’Armor', 'BRE', 'Saint-Brieuc', 48.514, -2.765], '23': ['Creuse', 'NAQ', 'Guéret', 46.171, 1.871],
    '24': ['Dordogne', 'NAQ', 'Périgueux', 45.184, 0.721], '25': ['Doubs', 'BFC', 'Besançon', 47.238, 6.024], '26': ['Drôme', 'ARA', 'Valence', 44.933, 4.892],
    '27': ['Eure', 'NOR', 'Évreux', 49.027, 1.151], '28': ['Eure-et-Loir', 'CVL', 'Chartres', 48.446, 1.489], '29': ['Finistère', 'BRE', 'Quimper', 47.996, -4.102],
    '30': ['Gard', 'OCC', 'Nîmes', 43.837, 4.360], '31': ['Haute-Garonne', 'OCC', 'Toulouse', 43.605, 1.444], '32': ['Gers', 'OCC', 'Auch', 43.646, 0.586],
    '33': ['Gironde', 'NAQ', 'Bordeaux', 44.838, -0.579], '34': ['Hérault', 'OCC', 'Montpellier', 43.611, 3.877], '35': ['Ille-et-Vilaine', 'BRE', 'Rennes', 48.117, -1.678],
    '36': ['Indre', 'CVL', 'Châteauroux', 46.810, 1.691], '37': ['Indre-et-Loire', 'CVL', 'Tours', 47.394, 0.685], '38': ['Isère', 'ARA', 'Grenoble', 45.188, 5.724],
    '39': ['Jura', 'BFC', 'Lons-le-Saunier', 46.675, 5.555], '40': ['Landes', 'NAQ', 'Mont-de-Marsan', 43.890, -0.500], '41': ['Loir-et-Cher', 'CVL', 'Blois', 47.586, 1.335],
    '42': ['Loire', 'ARA', 'Saint-Étienne', 45.440, 4.387], '43': ['Haute-Loire', 'ARA', 'Le Puy-en-Velay', 45.043, 3.885], '44': ['Loire-Atlantique', 'PDL', 'Nantes', 47.218, -1.554],
    '45': ['Loiret', 'CVL', 'Orléans', 47.903, 1.909], '46': ['Lot', 'OCC', 'Cahors', 44.448, 1.441], '47': ['Lot-et-Garonne', 'NAQ', 'Agen', 44.203, 0.616],
    '48': ['Lozère', 'OCC', 'Mende', 44.518, 3.500], '49': ['Maine-et-Loire', 'PDL', 'Angers', 47.478, -0.563], '50': ['Manche', 'NOR', 'Saint-Lô', 49.116, -1.091],
    '51': ['Marne', 'GES', 'Châlons-en-Champagne', 48.957, 4.363], '52': ['Haute-Marne', 'GES', 'Chaumont', 48.111, 5.139], '53': ['Mayenne', 'PDL', 'Laval', 48.073, -0.770],
    '54': ['Meurthe-et-Moselle', 'GES', 'Nancy', 48.692, 6.184], '55': ['Meuse', 'GES', 'Bar-le-Duc', 48.773, 5.160], '56': ['Morbihan', 'BRE', 'Vannes', 47.658, -2.760],
    '57': ['Moselle', 'GES', 'Metz', 49.119, 6.176], '58': ['Nièvre', 'BFC', 'Nevers', 46.990, 3.159], '59': ['Nord', 'HDF', 'Lille', 50.629, 3.057],
    '60': ['Oise', 'HDF', 'Beauvais', 49.430, 2.081], '61': ['Orne', 'NOR', 'Alençon', 48.432, 0.091], '62': ['Pas-de-Calais', 'HDF', 'Arras', 50.291, 2.777],
    '63': ['Puy-de-Dôme', 'ARA', 'Clermont-Ferrand', 45.778, 3.087], '64': ['Pyrénées-Atlantiques', 'NAQ', 'Pau', 43.295, -0.371], '65': ['Hautes-Pyrénées', 'OCC', 'Tarbes', 43.233, 0.078],
    '66': ['Pyrénées-Orientales', 'OCC', 'Perpignan', 42.699, 2.895], '67': ['Bas-Rhin', 'GES', 'Strasbourg', 48.573, 7.752], '68': ['Haut-Rhin', 'GES', 'Colmar', 48.079, 7.358],
    '69': ['Rhône', 'ARA', 'Lyon', 45.764, 4.836], '70': ['Haute-Saône', 'BFC', 'Vesoul', 47.622, 6.155], '71': ['Saône-et-Loire', 'BFC', 'Mâcon', 46.307, 4.828],
    '72': ['Sarthe', 'PDL', 'Le Mans', 48.006, 0.199], '73': ['Savoie', 'ARA', 'Chambéry', 45.564, 5.918], '74': ['Haute-Savoie', 'ARA', 'Annecy', 45.899, 6.129],
    '75': ['Paris', 'IDF', 'Paris', 48.857, 2.352], '76': ['Seine-Maritime', 'NOR', 'Rouen', 49.443, 1.099], '77': ['Seine-et-Marne', 'IDF', 'Melun', 48.540, 2.660],
    '78': ['Yvelines', 'IDF', 'Versailles', 48.805, 2.120], '79': ['Deux-Sèvres', 'NAQ', 'Niort', 46.323, -0.465], '80': ['Somme', 'HDF', 'Amiens', 49.894, 2.296],
    '81': ['Tarn', 'OCC', 'Albi', 43.929, 2.148], '82': ['Tarn-et-Garonne', 'OCC', 'Montauban', 44.018, 1.355], '83': ['Var', 'PAC', 'Toulon', 43.124, 5.928],
    '84': ['Vaucluse', 'PAC', 'Avignon', 43.949, 4.806], '85': ['Vendée', 'PDL', 'La Roche-sur-Yon', 46.670, -1.426], '86': ['Vienne', 'NAQ', 'Poitiers', 46.580, 0.340],
    '87': ['Haute-Vienne', 'NAQ', 'Limoges', 45.834, 1.262], '88': ['Vosges', 'GES', 'Épinal', 48.173, 6.450], '89': ['Yonne', 'BFC', 'Auxerre', 47.798, 3.567],
    '90': ['Territoire de Belfort', 'BFC', 'Belfort', 47.640, 6.863], '91': ['Essonne', 'IDF', 'Évry-Courcouronnes', 48.629, 2.441], '92': ['Hauts-de-Seine', 'IDF', 'Nanterre', 48.892, 2.207],
    '93': ['Seine-Saint-Denis', 'IDF', 'Bobigny', 48.908, 2.440], '94': ['Val-de-Marne', 'IDF', 'Créteil', 48.790, 2.455], '95': ['Val-d’Oise', 'IDF', 'Cergy', 49.036, 2.076],
    '971': ['Guadeloupe', 'GUA', 'Basse-Terre', 15.998, -61.726], '972': ['Martinique', 'MTQ', 'Fort-de-France', 14.616, -61.059], '973': ['Guyane', 'GUF', 'Cayenne', 4.922, -52.313],
    '974': ['La Réunion', 'REU', 'Saint-Denis', -20.882, 55.450], '976': ['Mayotte', 'MAY', 'Mamoudzou', -12.781, 45.228]
  };
  // Autres villes utiles au convoyage (grandes villes, aéroports, sites automobiles) : [nom, département, lat, lng].
  const V = [
    ['Villeurbanne', '69', 45.767, 4.880], ['Vénissieux', '69', 45.697, 4.886], ['Saint-Priest', '69', 45.696, 4.944], ['Chaponost', '69', 45.710, 4.742], ['Villefranche-sur-Saône', '69', 45.990, 4.718],
    ['Colombier-Saugnieu', '69', 45.726, 5.108], ['Blyes', '01', 45.845, 5.249], ['Oyonnax', '01', 46.257, 5.655], ['Vienne', '38', 45.525, 4.874], ['Bourgoin-Jallieu', '38', 45.586, 5.274], ['Voiron', '38', 45.364, 5.589],
    ['Annemasse', '74', 46.193, 6.234], ['Thonon-les-Bains', '74', 46.371, 6.479], ['Albertville', '73', 45.676, 6.392], ['Aix-les-Bains', '73', 45.689, 5.915], ['Roanne', '42', 46.036, 4.068],
    // 29/11/2026 (Laurent : "ca ne fait pas 6 kms à vol d'oiseau" pour Cluses/Publier) : Cluses et Publier (74)
    // étaient absentes de cette liste de secours. Quand le géocodage précis (service IGN, à l'adresse) échoue ou
    // n'a pas encore été tenté, coordonnees() retombe alors sur le CHEF-LIEU DU DÉPARTEMENT (Annecy pour la 74) —
    // or Annecy est tout près du domicile de l'utilisateur (Epagny Metz-Tessy), d'où un "≈6 km" totalement faux
    // pour une mission qui part en réalité de Cluses, à ~39 km. Ajout des deux communes (point ville, précision
    // correcte par rapport au repli département, mais toujours moins précis qu'une vraie adresse géocodée).
    ['Cluses', '74', 46.061, 6.576], ['Publier', '74', 46.384, 6.500],
    ['Vichy', '03', 46.128, 3.426], ['Montluçon', '03', 46.340, 2.603], ['Montélimar', '26', 44.558, 4.751], ['Romans-sur-Isère', '26', 45.043, 5.051],
    ['Chalon-sur-Saône', '71', 46.781, 4.854], ['Beaune', '21', 47.025, 4.840], ['Dole', '39', 47.092, 5.490], ['Pontarlier', '25', 46.904, 6.354], ['Montbéliard', '25', 47.510, 6.798], ['Sochaux', '25', 47.509, 6.829], ['Sens', '89', 48.197, 3.283],
    ['Brest', '29', 48.390, -4.486], ['Morlaix', '29', 48.578, -3.828], ['Lorient', '56', 47.748, -3.370], ['Saint-Malo', '35', 48.649, -2.026], ['Vitré', '35', 48.124, -1.209],
    ['Vierzon', '18', 47.222, 2.069], ['Montargis', '45', 47.998, 2.733], ['Dreux', '28', 48.737, 1.366],
    ['Reims', '51', 49.258, 4.032], ['Épernay', '51', 49.040, 3.959], ['Sedan', '08', 49.702, 4.940], ['Saint-Dizier', '52', 48.638, 4.949], ['Lunéville', '54', 48.589, 6.496],
    ['Thionville', '57', 49.358, 6.168], ['Forbach', '57', 49.188, 6.896], ['Sarreguemines', '57', 49.110, 7.069], ['Haguenau', '67', 48.816, 7.790], ['Mulhouse', '68', 47.750, 7.336],
    ['Roubaix', '59', 50.690, 3.181], ['Tourcoing', '59', 50.724, 3.161], ['Dunkerque', '59', 51.034, 2.377], ['Valenciennes', '59', 50.357, 3.523], ['Douai', '59', 50.370, 3.080], ['Maubeuge', '59', 50.278, 3.972],
    ['Calais', '62', 50.951, 1.858], ['Boulogne-sur-Mer', '62', 50.726, 1.614], ['Lens', '62', 50.432, 2.831], ['Béthune', '62', 50.530, 2.640], ['Abbeville', '80', 50.106, 1.834],
    ['Saint-Quentin', '02', 49.847, 3.287], ['Compiègne', '60', 49.418, 2.826],
    ['Boulogne-Billancourt', '92', 48.835, 2.240], ['Argenteuil', '95', 48.947, 2.248], ['Roissy-en-France', '95', 49.004, 2.517], ['Saint-Denis', '93', 48.936, 2.357], ['Montreuil', '93', 48.864, 2.443],
    ['Orly', '94', 48.743, 2.402], ['Rungis', '94', 48.747, 2.349], ['Massy', '91', 48.730, 2.271], ['Chessy', '77', 48.873, 2.783], ['Meaux', '77', 48.960, 2.879], ['Fontainebleau', '77', 48.405, 2.702],
    ['Poissy', '78', 48.929, 2.046], ['Flins-sur-Seine', '78', 48.965, 1.873], ['Mantes-la-Jolie', '78', 48.991, 1.717],
    ['Le Havre', '76', 49.494, 0.108], ['Dieppe', '76', 49.922, 1.078], ['Cherbourg-en-Cotentin', '50', 49.640, -1.616], ['Granville', '50', 48.838, -1.597], ['Lisieux', '14', 49.146, 0.226], ['Bayeux', '14', 49.276, -0.703], ['Vernon', '27', 49.093, 1.485],
    ['Saint-Nazaire', '44', 47.273, -2.214], ['Cholet', '49', 47.060, -0.879], ['Saumur', '49', 47.260, -0.077], ['Les Sables-d’Olonne', '85', 46.497, -1.783],
    ['Rochefort', '17', 45.942, -0.962], ['Royan', '17', 45.624, -1.029], ['Cognac', '16', 45.696, -0.329], ['Mérignac', '33', 44.838, -0.646], ['Arcachon', '33', 44.658, -1.168], ['Libourne', '33', 44.915, -0.244],
    ['Bergerac', '24', 44.853, 0.483], ['Brive-la-Gaillarde', '19', 45.159, 1.533], ['Châtellerault', '86', 46.817, 0.546], ['Bayonne', '64', 43.493, -1.475], ['Biarritz', '64', 43.483, -1.559],
    ['Blagnac', '31', 43.636, 1.390], ['Castres', '81', 43.606, 2.241], ['Narbonne', '11', 43.184, 3.004], ['Béziers', '34', 43.344, 3.216], ['Sète', '34', 43.403, 3.694], ['Lourdes', '65', 43.095, -0.046],
    ['Alès', '30', 44.125, 4.081], ['Millau', '12', 44.098, 3.078],
    ['Aix-en-Provence', '13', 43.529, 5.447], ['Marignane', '13', 43.416, 5.215], ['Vitrolles', '13', 43.460, 5.249], ['Aubagne', '13', 43.293, 5.571], ['Martigues', '13', 43.405, 5.048], ['Salon-de-Provence', '13', 43.640, 5.097], ['Arles', '13', 43.677, 4.631],
    ['Orange', '84', 44.138, 4.807], ['Carpentras', '84', 44.055, 5.048], ['Cavaillon', '84', 43.837, 5.038],
    ['Cannes', '06', 43.552, 7.017], ['Antibes', '06', 43.580, 7.125], ['Grasse', '06', 43.659, 6.922], ['Menton', '06', 43.775, 7.497], ['Fréjus', '83', 43.433, 6.737], ['Hyères', '83', 43.120, 6.130]
  ];
  // V245 (demande de Laurent) : villes des pays limitrophes, pour les missions transfrontalières — la base géographique
  // ci-dessus et la recherche d'adresse (api-adresse.data.gouv.fr) sont France uniquement, donc une mission vers ces
  // villes n'avait aucun point GPS fiable (filtre « rayon / distance max » et trajets faux ou sans résultat). dep = ''
  // (pas de département français) ; [nom, dep, lat, lng].
  const VF = [
    // Suisse
    ['Genève', '', 46.204, 6.143], ['Lausanne', '', 46.520, 6.633], ['Nyon', '', 46.383, 6.240], ['Montreux', '', 46.430, 6.911],
    ['Fribourg', '', 46.806, 7.161], ['Bâle', '', 47.559, 7.588], ['Bienne', '', 47.136, 7.247], ['Neuchâtel', '', 46.990, 6.931],
    ['Lugano', '', 46.004, 8.952], ['Vevey', '', 46.461, 6.842], ['Sion', '', 46.233, 7.360],
    // Belgique
    ['Bruxelles', '', 50.850, 4.352], ['Mons', '', 50.454, 3.952], ['Charleroi', '', 50.412, 4.444], ['Tournai', '', 50.606, 3.389],
    ['Liège', '', 50.633, 5.567], ['Namur', '', 50.467, 4.867], ['Mouscron', '', 50.744, 3.217],
    // Luxembourg
    ['Luxembourg', '', 49.611, 6.132], ['Esch-sur-Alzette', '', 49.496, 5.981],
    // Allemagne (zone frontalière)
    ['Fribourg-en-Brisgau', '', 47.999, 7.842], ['Karlsruhe', '', 49.006, 8.404], ['Sarrebruck', '', 49.235, 6.996],
    ['Kehl', '', 48.573, 7.811], ['Bade-Bade', '', 48.760, 8.240],
    // Italie (zone frontalière)
    ['Turin', '', 45.070, 7.687], ['Aoste', '', 45.737, 7.320], ['Vintimille', '', 43.791, 7.608], ['Coni', '', 44.384, 7.543], ['Suse', '', 45.137, 7.049],
    // Espagne (zone frontalière)
    ['Barcelone', '', 41.385, 2.174], ['Gérone', '', 41.983, 2.825], ['Saint-Sébastien', '', 43.263, -1.972], ['Figueras', '', 42.267, 2.962], ['Pampelune', '', 42.813, -1.646],
    // Autres micro-États voisins
    ['Andorre-la-Vieille', '', 42.506, 1.522], ['Monaco', '', 43.738, 7.425]
  ];
  // Les mêmes noms sont normalisés des milliers de fois : résultats gardés.
  const normes = new Map();
  const norm = s => { const brut = String(s == null ? '' : s); let v = normes.get(brut); if (v !== undefined) return v;
    v = brut.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’'`\-_.]/g, ' ')
      .replace(/\bst\b/g, 'saint').replace(/\bste\b/g, 'sainte').replace(/\s+/g, ' ').trim();
    if (normes.size > 20000) normes.clear(); normes.set(brut, v); return v; };

  // 23/12/2026 (Laurent, mission 5408704 Sallanches : « j'ai déjà marché à pied de la gare de Sallanches
  // jusqu'à la prise en charge donc ça se fait » puis « il faudra impérativement mettre un test des adresses
  // pour celles qui ont une erreur et qui se rapprochent ») : la rue demandée (« Avenue Andrée Lasquin ») et
  // celle renvoyée par le géocodeur officiel (« Avenue Andre Lasquin », sans le second « e ») ne différaient
  // que d'une lettre, mais les comparaisons strictes (=== / !==) de chercherPoint() rejetaient quand même la
  // correspondance, faisant retomber l'app sur le centre-ville. distanceLevenshtein()/texteProche() tolèrent un
  // petit écart d'orthographe entre deux noms de voie DÉJÀ normalisés (accents enlevés, articles retirés) sans
  // confondre deux voies réellement différentes : tolérance resserrée pour les noms courts (1 caractère d'écart
  // à partir de 5 caractères, 2 à partir de 12), où un seul caractère de différence change souvent de voie
  // (« rue de la paix » / « rue de la paex »).
  function distanceLevenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] : 1 + Math.min(prev[j - 1], prev[j], cur[j - 1]);
      }
      prev = cur;
    }
    return prev[n];
  }
  const texteProche = (a, b) => {
    if (!a || !b) return false;
    if (a === b) return true;
    const longueur = Math.max(a.length, b.length);
    const tolerance = longueur >= 12 ? 2 : longueur >= 5 ? 1 : 0;
    return distanceLevenshtein(a, b) <= tolerance;
  };

  // Normalisation réservée aux noms de communes (ligatures, apostrophes échappées, CEDEX).
  const countrySuffix = /\s*\(\s*(FR|AL|AD|AT|BE|BA|BG|BY|CH|CY|CZ|DE|DK|EE|ES|FI|GB|GR|HR|HU|IE|IS|IT|LI|LT|LU|LV|MC|MD|ME|MK|MT|NL|NO|PL|PT|RO|RS|RU|SE|SI|SK|SM|TR|UA|VA|XK)\s*\)\s*$/i;
  const communeMemo = new Map();
  const normCommune = s => {
    const cle = String(s || ''); let v = communeMemo.get(cle);
    if (v === undefined) { v = normCommuneBrut(cle); if (communeMemo.size > 20000) communeMemo.clear(); communeMemo.set(cle, v); }
    return v;
  };
  const normCommuneBrut = s => {
    const raw = String(s || '').replace(countrySuffix, '').replace(/\s*\(\s*(?:\d{2,5}|2[AB])\s*\)\s*$/, '')
      .replace(/\\(?=['’])/g, '').replace(/œ/gi, 'oe').replace(/æ/gi, 'ae')
      .replace(/\bFrance\s*$/i, '').replace(/\bCEDEX(?:\s*\d{1,2})?\s*$/i, '').trim();
    // Les plateformes peuvent envoyer « Paris 09 », « Lyon 3e » ou « Marseille 13e »
    // comme nom de commune. Ce sont des arrondissements, pas des communes distinctes :
    // on normalise vers la commune officielle tout en conservant l'adresse et le code postal
    // d'origine ailleurs pour le géocodage précis.
    const arrondissement = raw.match(/^\s*(paris|lyon|marseille)\s+(0?[1-9]|1[0-9]|20)(?:\s*(?:er|e|eme|ème|ᵉ))?(?:\s+arrondissement)?\s*$/i);
    return norm(arrondissement ? arrondissement[1] : raw);
  };

  const DEPARTEMENTS = {}; for (const [code, [nom, region, chefLieu, lat, lng]] of Object.entries(D)) DEPARTEMENTS[code] = { code, nom, region, chefLieu, lat, lng };
  const VILLES = [];
  const vu = new Set();
  // Index nom normalisé -> entrées (pour que trouverVille() reste instantané même avec les ~35000 communes
  // de France chargées par chargerCommunesFrance ci-dessous, au lieu d'un VILLES.filter() linéaire à chaque appel).
  const indexVilles = new Map();
  const ajouterVille = (nom, dep, lat, lng, source) => {
    const k = normCommune(nom) + '|' + dep + (source.startsWith('frontaliere_') ? '|' + source + '|' + lat + '|' + lng : ''); if (vu.has(k)) return; vu.add(k);
    const entree = { nom, dep, lat, lng, n: normCommune(nom), source };
    VILLES.push(entree);
    const l = indexVilles.get(entree.n); if (l) l.push(entree); else indexVilles.set(entree.n, [entree]);
  };
  for (const d of Object.values(DEPARTEMENTS)) ajouterVille(d.chefLieu, d.code, d.lat, d.lng, 'reference');
  for (const [nom, dep, lat, lng] of V) ajouterVille(nom, dep, lat, lng, 'reference');
  for (const [nom, dep, lat, lng] of VF) ajouterVille(nom, dep, lat, lng, 'reference_etranger');

  // V246 (demande de Laurent) : TOUTES les communes des pays limitrophes à moins de 150 km de la France (Suisse, Belgique,
  // Luxembourg, Allemagne, Italie, Espagne, Monaco, Andorre — 5817 communes, source GeoNames), pas seulement les grandes
  // villes de VF ci-dessus. Chargé une seule fois au démarrage (fichier séparé : trop volumineux pour être inline ici).
  let villesFrontalieresChargees = false;
  async function chargerVillesFrontalieres(fetchFn) {
    if (villesFrontalieresChargees) return 0;
    const r = await fetchFn('villes-frontalieres.json');
    if (!r || !r.ok) throw new Error('villes-frontalieres.json');
    const j = await r.json();
    if (!Array.isArray(j)) throw new Error('villes-frontalieres.json invalide');
    for (const [nom, pays, lat, lng] of j) ajouterVille(nom, '', lat, lng, 'frontaliere_' + pays);
    villesFrontalieresChargees = true;
    return j.length;
  }

  // 29/11/2026 (Laurent : "oui on intègre les 35000 entrées") : le centre GPS officiel de TOUTE commune de
  // France (geo.api.gouv.fr, via scripts/build_communes_france.py + CI), chargé une seule fois au démarrage.
  // Remplace le besoin d'un géocodage réseau ville par ville, et la petite liste V ci-dessus à la main, pour
  // la résolution de communes françaises ORDINAIRES — la liste V garde son utilité pour les cas spéciaux
  // (ex. secteur France-Genève) qui doivent primer sur ce jeu de données en vrac (ajouterVille ignore un
  // doublon : les entrées V/D déjà chargées plus haut restent donc prioritaires).
  const arrondissementCentres = new Map();
  function arrondissementKey(nom) {
    const m = norm(nom).match(/^(paris|lyon|marseille)(?:[ -]+)(0?[1-9]|1[0-9]|20)(?:er|e|eme)?(?: arrondissement)?$/);
    if (!m || Number(m[2]) > ({paris:20,lyon:9,marseille:16}[m[1]])) return null;
    return m[1]+' '+Number(m[2]);
  }
  let communesFranceChargees = false;
  async function chargerCommunesFrance(fetchFn) {
    if (communesFranceChargees) return 0;
    // 22/12/2026 (Laurent : « certaines villes françaises et étrangères sont toujours à vérifier » — ex.
    // Seynod/Annecy, dont la fusion de commune 2017 est bien dans data/communes-aliases.json depuis le
    // 12/12 sans que ça corrige l'affichage) : ce fichier n'avait aucun suffixe « ?v=... » contrairement à
    // tous les autres fichiers de l'appli — le service worker (sw.js) sert alors le cache AVANT le réseau
    // pour cette URL, donc un téléphone qui l'a déjà en cache ne revoit jamais une correction tant qu'un
    // AUTRE changement de code ne force pas une réinstallation complète du service worker. Le suffixe de
    // version ci-dessous doit être mis à jour (comme pour les autres fichiers) à chaque régénération réelle
    // de ce fichier, pour que la correction atteigne les appareils dès la prochaine mise à jour de l'appli.
    const r = await fetchFn('data/communes-france.json?v=communes-20261222');
    if (!r || !r.ok) throw new Error('communes-france.json');
    const j = await r.json();
    if (!Array.isArray(j) || j.length < 30000) throw new Error('communes-france.json invalide ou tronqué');
    for (const [code, nom, dep, lat, lng] of j) {
      const arr = arrondissementKey(nom);
      if (arr && /^(?:751(?:0[1-9]|1[0-9]|20)|6938[1-9]|132(?:0[1-9]|1[0-6]))$/.test(String(code))) {
        arrondissementCentres.set(arr,{nom,dep,lat,lng,codeInsee:String(code),source:'commune_france'});
        continue;
      }
      ajouterVille(nom, dep, lat, lng, 'commune_france');
      const matches = (indexVilles.get(normCommune(nom)) || []).filter(v => v.dep === dep);
      if (matches.length === 1) {
        const v = matches[0];
        v.nom = nom; v.lat = lat; v.lng = lng; // Current official spelling and coordinates take precedence over static fallback.
        if (!v.codesInsee) v.codesInsee = [];
        if (!v.codesInsee.includes(String(code))) v.codesInsee.push(String(code));
        v.codeInsee = v.codesInsee.length === 1 ? v.codesInsee[0] : null;
      }
    }
    communesFranceChargees = true;
    await chargerCodesPostauxFrance(fetchFn).catch(() => {});
    return j.length;
  }

  // Code département à partir de « 69 », « FR-69 », « 2a », « 974 » ou d'un code postal.
  function codeDepartement(v) {
    const s = String(v == null ? '' : v).trim().toUpperCase().replace(/^FR[-\s]?/, '');
    if (DEPARTEMENTS[s] || /^(975|977|978|984|986|987|988|989)$/.test(s)) return s;
    if (/^\d$/.test(s) && DEPARTEMENTS['0' + s]) return '0' + s;
    const cp = s.match(/^(\d{5})$/); if (cp) return departementDuCodePostal(cp[1]);
    return null;
  }
  function departementDuCodePostal(cp) {
    const s = String(cp); if (!/^\d{5}$/.test(s)) return null;
    if (/^9[78]\d/.test(s)) return codeDepartement(s.slice(0, 3));
    if (s.startsWith('20')) return Number(s) < 20200 ? '2A' : '2B';
    return DEPARTEMENTS[s.slice(0, 2)] ? s.slice(0, 2) : null;
  }
  const cpDans = t => { const m = String(t || '').match(/\b(\d{5})\b/); return m ? m[1] : null; };

  const aliasesCommunes = new Map();
  async function chargerAliasesCommunes(fetchFn) {
    // 22/12/2026 : voir le commentaire de chargerCommunesFrance ci-dessus — même correctif de cache.
    const response = await fetchFn('data/communes-aliases.json?v=communes-20261222');
    if (!response?.ok) throw new Error('communes-aliases.json');
    const rows = await response.json();
    if (!Array.isArray(rows) || !rows.length) throw new Error('Aliases communes invalides');
    const index = new Map();
    for (const [ancien, dep, ancienCode, actuel, parentDep, parentCode] of rows) {
      const key = normCommune(ancien) + '|' + dep;
      const list = index.get(key) || [];
      list.push({ancien, dep, ancienCode, actuel, parentDep, parentCode});
      index.set(key, list);
    }
    aliasesCommunes.clear();
    for (const [key, list] of index) aliasesCommunes.set(key, list);
    return rows.length;
  }
  function aliasCommune(nom, dep) {
    const list = aliasesCommunes.get(normCommune(nom) + '|' + codeDepartement(dep)) || [];
    return list.length && list.every(v => v.parentCode === list[0].parentCode) ? list[0] : null;
  }

  function trouverVille(nom, dep) {
    const n = normCommune(nom); if (!n) return null;
    // 29/12/2026 : « Aunay /s Auneau » — « /s » ou « s/ » abrège « sous » ou « sur ».
    const abr = /^(.+?) ?(?:\/ ?s|\bs ?\/) ?(.+)$/.exec(n);
    if (abr) return trouverVille(abr[1] + ' sous ' + abr[2], dep) || trouverVille(abr[1] + ' sur ' + abr[2], dep);
    const d = codeDepartement(dep);
    const arrondissement = arrondissementCentres.get(arrondissementKey(nom));
    if (arrondissement && (!d || d === arrondissement.dep)) return arrondissement;
    const l = indexVilles.get(n) || [];
    if (!d) return l.length === 1 ? l[0] : null;
    const exact = l.filter(v => v.dep === d);
    if (exact.length) return exact.length === 1 ? exact[0] : null;
    if (!communesFranceChargees) return null;
    // Les anciens noms officiels (renommages et fusions) précèdent les préfixes approximatifs.
    const alias = aliasCommune(n, d);
    if (alias) {
      const current = (indexVilles.get(normCommune(alias.actuel)) || []).filter(v => v.dep === alias.parentDep && String(v.codeInsee) === String(alias.parentCode));
      return current.length === 1 ? current[0] : null;
    }
    // Un nom abrégé ne peut être résolu que sur le référentiel national complet.
    const candidates = VILLES.filter(v => v.dep === d && (v.n === n || v.n.startsWith(n + ' ')));
    return candidates.length === 1 ? candidates[0] : null;
  }

  // Côté d'une mission : 'origin' (départ) ou 'destination' (arrivée).
  const indexEurope = new Map();
  async function chargerCommunesEurope(pays, fetchFn) {
    const code = String(pays || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(code) || code === 'FR') return 0;
    if (indexEurope.has(code)) return indexEurope.get(code).size;
    const r = await fetchFn('data/communes-europe/' + code + '.json');
    if (!r?.ok) throw new Error('Referentiel Europe indisponible: ' + code);
    const rows = await r.json();
    if (!Array.isArray(rows) || !rows.length) throw new Error('Referentiel Europe invalide');
    const index = new Map();
    for (const [id, nom, ascii, aliases, lat, lng, fc, admin] of rows) {
      if (!id || !nom || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const ville = {id, nom, pays:code, lat, lng, fc, admin};
      for (const key of new Set([nom, ascii, ...(Array.isArray(aliases) ? aliases : [])].map(normCommune).filter(Boolean))) {
        const list = index.get(key) || [];
        list.push(ville); index.set(key, list);
      }
    }
    indexEurope.set(code, index);
    return index.size;
  }
  const indexPostauxEurope = new Map();
  const normaliserPostalEurope = cp => String(cp || '').toUpperCase().replace(/[\s-]/g, '');
  // Luxembourg : le référentiel écrit « L-3980 », les missions « 3980 ».
  const clePostale = (pays, cp) => { const v = normaliserPostalEurope(cp); return String(pays).toUpperCase() === 'LU' ? v.replace(/^L(?=\d{4}$)/, '') : v; };
  async function chargerCodesPostauxEurope(pays, fetchFn) {
    const code = String(pays || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(code) || code === 'FR') return 0;
    if (indexPostauxEurope.has(code)) return indexPostauxEurope.get(code).size;
    const r = await fetchFn('data/codes-postaux-europe/' + code + '.json');
    if (!r?.ok) throw new Error('Codes postaux indisponibles: ' + code);
    const rows = await r.json();
    if (!Array.isArray(rows) || !rows.length) throw new Error('Codes postaux invalides');
    const index = new Map();
    for (const [postal, nom, admin1, admin2, admin3] of rows) {
      const key = clePostale(code, postal);
      if (!key || !nom) continue;
      const list = index.get(key) || [];
      list.push({nom, admin1, admin2, admin3});
      index.set(key, list);
    }
    indexPostauxEurope.set(code, index);
    return index.size;
  }
  // 28/12/2026 (Laurent : Francfort « à vérifier ») : DriiveMe écrit « Frankfurt », le référentiel postal
  // « Frankfurt am Main » (de même Freiburg im Breisgau…). Accepté seulement avec le même code postal.
  const nomAbrege = (court, officiel) => !!court && officiel.startsWith(court) && /^[ -](?:am|an|im|in|ob|bei|a[ .]?d)(?=[ .-])/.test(officiel.slice(court.length));
  function verifierCodePostalEurope(nom, pays, postal) {
    const index = indexPostauxEurope.get(String(pays || '').toUpperCase());
    if (!index || !postal || !nom || /^(?:\d{1,2}|2[AB])$/i.test(String(postal).trim())) return null;
    // Genève Aéroport uses 1215 for postal addresses in Le Grand-Saconnex (ordinary NPA 1218).
    // Swiss UID register: https://www.uid.admin.ch/Detail.aspx?uid_id=CHE-142.507.802
    if (String(pays).toUpperCase() === 'CH' && normaliserPostalEurope(postal) === '1215' &&
        ['le grand saconnex','grand saconnex'].includes(normCommune(nom).replace(/-/g,' '))) return true;
    // Munich Airport is addressed as München-Flughafen (85356), while postal reference lists Freising.
    if (String(pays).toUpperCase() === 'DE' && normaliserPostalEurope(postal) === '85356' &&
        ['munchen','munich','muenchen'].includes(normCommune(nom))) return true;
    // 23/12/2026 (Laurent : « il y a encore milano ») : aéroport de Milan-Malpensa, adressé par DriiveMe
    // sous « Milano » alors que le code postal 21010 appartient officiellement à Ferno — même cas que
    // Genève Aéroport/Munich ci-dessus (voir paysMission).
    if (String(pays).toUpperCase() === 'IT' && normaliserPostalEurope(postal) === '21010' &&
        ['milano','milan'].includes(normCommune(nom))) return true;
    // 25/12/2026 : aéroport de Luxembourg-Findel (L-1110, absent du référentiel postal) et aéroport de Venise
    // Marco Polo, que DriiveMe adresse « Venezia 30010 » — même traitement que Genève, Munich et Milan.
    if (String(pays).toUpperCase() === 'LU' && /^L?(?:1110|2632)$/.test(normaliserPostalEurope(postal)) && normCommune(nom) === 'luxembourg') return true;
    if (String(pays).toUpperCase() === 'IT' && normaliserPostalEurope(postal) === '30010' && ['venezia','venise','venice'].includes(normCommune(nom))) return true;
    // 12/12/2026 (Laurent : « incohérence géographique » signalée à tort pour Vienne (Autriche), code
    // postal 1110 — adresse réelle « 2 Simmeringer Hauptstraße, 1110 Wien ») : pour les grandes villes
    // découpées en arrondissements/quartiers, le référentiel postal officiel nomme souvent chaque code
    // postal par « Ville, Quartier » (ex. « Wien, Simmering », 116 codes postaux viennois sur 156 suivent
    // ce format, et le même motif existe en Allemagne, Espagne, Albanie…) alors que la mission ne connaît
    // que le nom de la ville. On accepte donc aussi une correspondance sur la seule partie avant la
    // virgule, sans quoi la quasi-totalité des arrondissements de ces villes étaient signalés à tort.
    const nomRefCorrespond = refNom => { const n = normCommune(nom); if (normCommune(refNom) === n || nomAbrege(n, normCommune(refNom))) return true; const i = String(refNom).indexOf(','); return i > -1 && normCommune(String(refNom).slice(0, i)) === n; };
    const lieux = index.get(clePostale(pays, postal)) || [];
    if (lieux.some(v => nomRefCorrespond(v.nom))) return true;
    // 01/01/2027 : en Italie, les villes découpées en zones gardent leur code générique « xx100 » (Ferrara 44100).
    const generique = String(pays).toUpperCase() === 'IT' && !lieux.length && /^(\d\d)100$/.exec(normaliserPostalEurope(postal));
    if (generique && [...index].some(([cle, rows]) => String(cle).startsWith(generique[1]) && rows.some(v => nomRefCorrespond(v.nom)))) return true;
    // 29/12/2026 (Laurent : « on doit toutes les trouver ») : le code postal désigne souvent un hameau, une zone
    // d'activité ou la commune voisine (Caselle di Sommacampagna, Diegem pour Machelen).
    const voulu = motsVille(nom);
    if (voulu.length && lieux.some(v => { const lieu = motsVille(v.nom); return voulu.every(x => lieu.includes(x)) || lieu.join('') === voulu.join(''); })) return true;
    const villes = indexEurope.get(String(pays).toUpperCase())?.get(normCommune(nom)) || [];
    return lieux.some(lieu => (indexEurope.get(String(pays).toUpperCase())?.get(normCommune(lieu.nom)) || [])
      .some(a => villes.some(b => volOiseauKm(a, b) <= 30)));
  }
  function villeDuPostalEurope(nom, pays, postal) {
    const code = String(pays || '').toUpperCase(), lieux = indexPostauxEurope.get(code)?.get(clePostale(code, postal)) || [];
    const homonymes = indexEurope.get(code)?.get(normCommune(nom)) || [], voulu = motsVille(nom);
    for (const lieu of lieux) {
      if (!voulu.every(x => motsVille(lieu.nom).includes(x))) continue;
      const exact = trouverVilleEurope(lieu.nom, code, postal);
      if (exact) return exact;
    }
    // Sinon l'homonyme le plus proche d'une autre localité du même code postal.
    for (const lieu of lieux) {
      const repere = trouverVilleEurope(lieu.nom, code, postal); if (!repere) continue;
      const proches = homonymes.filter(v => volOiseauKm(v, repere) <= 30);
      if (proches.length) return proches[0];
    }
    return null;
  }
  // Un homonyme éloigné du code postal est écarté (Caselle près de Turin contre Caselle di Sommacampagna, 37066).
  function accorderAuPostal(v, pays, postal) {
    const code = String(pays || '').toUpperCase();
    const reperes = (indexPostauxEurope.get(code)?.get(clePostale(code, postal)) || [])
      .map(lieu => trouverVilleEurope(lieu.nom, code, postal)).filter(Boolean);
    return !v || !reperes.length || reperes.some(x => volOiseauKm(v, x) <= 30) ? v : reperes[0];
  }
  const motsVille = s => normCommune(s).split(/[^a-z0-9]+/).filter(Boolean);
  const paysEuropeShards = new Map(), paysEuropePending = new Map(), paysParPostalVoisin = new Map();
  function shardPostalEurope(postal) {
    let h = 0;
    for (const c of normaliserPostalEurope(postal)) h = (h * 31 + c.codePointAt(0)) & 255;
    return h.toString(16).padStart(2, '0');
  }
  function postalMission(m, cote) {
    const pre = cote === 'origin' ? 'from' : 'to', p = m[cote] || {};
    const cp = p.postal_code || m[pre + '_postal_code'] || m[pre + '_postcode'];
    if (cp && !/^(?:\d{1,2}|2[AB])$/i.test(String(cp).trim())) return String(cp).trim();
    for (const a of [m[cote + '_address'], p.address, m[pre + '_address']]) {
      const match = String(a || '').match(/\b(?:\d{4}-\d{3}|\d{2}-\d{3}|\d{5}|\d{4})\b/);
      if (match) return match[0];
    }
    const suffix = String(m[pre+'_city'] || p.city || '').match(/\(\s*(\d{4,5})\s*\)\s*$/);
    return suffix ? suffix[1] : '';
  }
  // Recherche par nom sans code postal : conserver uniquement le résultat utile,
  // pas les 256 fichiers ni les référentiels complets de tous les pays en mémoire.
  const paysEuropeNoms = new Map(), paysEuropeNomsPending = new Map();
  function shardNomEurope(nom) {
    let h = 0;
    for (const c of nom) h = (h * 31 + c.codePointAt(0)) & 255;
    return h.toString(16).padStart(2, '0');
  }
  async function chargerPaysEuropeNom(nom, fetchFn) {
    const key = normCommune(nom);
    if (!key || paysEuropeNoms.has(key)) return false;
    const shard = shardNomEurope(key);
    let job = paysEuropeNomsPending.get(shard);
    if (!job) {
      job = (async () => {
        const r = await fetchFn('data/pays-europe-noms/' + shard + '.json');
        if (!r?.ok) throw new Error('Index noms Europe indisponible');
        const data = await r.json();
        if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('Index noms Europe invalide');
        return data;
      })().finally(() => paysEuropeNomsPending.delete(shard));
      paysEuropeNomsPending.set(shard, job);
    }
    const data = await job;
    const matches = Object.prototype.hasOwnProperty.call(data,key) && Array.isArray(data[key]) ? data[key] : [];
    paysEuropeNoms.set(key, [...new Set(matches.filter(v => typeof v === 'string' && /^[A-Z]{2}$/.test(v) && v !== 'FR'))]);
    return true;
  }
  function paysEuropeParNom(nom) {
    const matches = paysEuropeNoms.get(normCommune(nom));
    return matches?.length === 1 ? matches[0] : null;
  }
  function paysEuropeParGps(nom, candidates, p) {
    if (!Array.isArray(candidates) || candidates.length < 2) return null;
    const checks = candidates.map(code => [code, verifierGpsEurope(nom,code,p.lat,p.lng)]);
    if (checks.some(([,ok])=>ok===null)) return null;
    const matches = checks.filter(([,ok])=>ok===true);
    return matches.length===1 ? matches[0][0] : null;
  }
  // 01/01/2027 (Halle → Andilly, 293 km, sans code postal) : parmi les pays homonymes, seul celui dont la
  // distance à vol d'oiseau est compatible avec la distance routière annoncée (60 à 100 %) est retenu.
  function paysEuropeParDistance(m, cote, nom, candidates) {
    const km = Number(m.distance_km), autre = cote === 'origin' ? 'destination' : 'origin', pre = cote === 'origin' ? 'to' : 'from';
    if (!(km > 0) || !Array.isArray(candidates) || candidates.length < 2 || candidates.includes('FR')) return null;
    const cp = String(m[autre]?.postal_code || ''), ville = m[pre + '_city'] || m[autre]?.city;
    const b = /^\d{5}$/.test(cp) && ville ? trouverVille(ville, departementDuCodePostal(cp)) : null;
    if (!b || !Number.isFinite(b.lat) || candidates.some(code => !indexEurope.has(code))) return null;
    const rad = x => x * Math.PI / 180;
    const vol = a => 12742 * Math.asin(Math.sqrt(Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2));
    const ok = candidates.filter(code => (indexEurope.get(code).get(normCommune(nom)) || []).some(v => { const d = vol(v); return d <= km && d >= km * 0.6; }));
    return ok.length === 1 ? ok[0] : null;
  }
  // 01/01/2027 : homonymes sans code postal (trois « Halle » en Belgique) : la distance de la carte désigne la seule
  // commune située entre 60 % et 100 % de cette distance, à vol d'oiseau, de l'autre adresse (en France).
  function homonymeParDistance(m, cote, nom, pays) {
    const km = Number(m.distance_km), autre = cote === 'origin' ? 'destination' : 'origin', pre = cote === 'origin' ? 'to' : 'from';
    const cp = String(m[autre]?.postal_code || ''), ville = m[pre + '_city'] || m[autre]?.city;
    const b = km > 0 && /^\d{5}$/.test(cp) && ville ? trouverVille(ville, departementDuCodePostal(cp)) : null;
    if (!b) return null;
    const toutes = indexEurope.get(pays)?.get(normCommune(nom)) || [];
    // Le nom officiel passe avant les autres appellations (« Halet » se dit aussi « Halle »).
    const officielles = toutes.filter(v => normCommune(v.nom) === normCommune(nom));
    const ok = (officielles.length ? officielles : toutes).filter(v => { const d = volOiseauKm(b, v); return d <= km && d >= km * 0.6; });
    return ok.length === 1 ? ok[0] : null;
  }
  async function chargerPaysEuropeMission(m, cote, fetchFn) {
    const pre = cote === 'origin' ? 'from' : 'to', p = m[cote] || {};
    const postal = postalMission(m,cote), nom = m[pre + '_city'] || p.city;
    const dep = codeDepartement(m[pre + '_department'] || p.department || p.dep);
    if (!nom || !communesFranceChargees || paysMission(m,cote)) return false;
    if (!postal) {
      if (aliasCommune(nom,dep) || (indexVilles.get(normCommune(nom)) || []).some(v=>DEPARTEMENTS[v.dep])) return false;
      const changed = await chargerPaysEuropeNom(nom,fetchFn);
      const candidates = paysEuropeNoms.get(normCommune(nom)) || [];
      if (candidates.length > 1 && p.lat != null && p.lng != null && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && Math.abs(Number(p.lat))<=90 && Math.abs(Number(p.lng))<=180 && (Number(p.lat)!==0 || Number(p.lng)!==0)) {
        await Promise.allSettled(candidates.map(code=>chargerCommunesEurope(code,fetchFn)));
        return changed || !!paysEuropeParGps(nom,candidates,p);
      }
      if (candidates.length > 1 && Number(m.distance_km) > 0 && !candidates.includes('FR')) {
        await Promise.allSettled(candidates.map(code=>chargerCommunesEurope(code,fetchFn)));
        return changed || !!paysEuropeParDistance(m,cote,nom,candidates);
      }
      return changed;
    }
    const shard = shardPostalEurope(postal);
    if (!paysEuropeShards.has(shard)) {
      if (paysEuropePending.has(shard)) await paysEuropePending.get(shard);
      else {
        const job = (async () => {
          const r = await fetchFn('data/pays-europe/' + shard + '.json');
          if (!r?.ok) throw new Error('Index pays Europe indisponible');
          const data = await r.json();
          if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('Index pays Europe invalide');
          // Index historique : harmoniser les clés en mémoire sans perdre les pays homonymes.
          const harmonise = Object.create(null);
          for (const [key, countries] of Object.entries(data)) {
            const sep = key.indexOf('|');
            if (sep < 1 || !Array.isArray(countries)) continue;
            const k = key.slice(0, sep) + '|' + normCommune(key.slice(sep + 1));
            harmonise[k] = [...new Set([...(harmonise[k] || []), ...countries])];
          }
          paysEuropeShards.set(shard, harmonise);
          return true;
        })().finally(() => paysEuropePending.delete(shard));
        paysEuropePending.set(shard,job);
        await job;
      }
    }
    // Un code postal étranger à 5 chiffres peut être absent de l’index postal partiel.
    // Ne pas conclure « pays inconnu » : tenter ensuite l’index européen des noms de communes,
    // puis départager les homonymes avec les coordonnées GPS lorsqu’elles existent.
    if (paysEuropeParPostal(nom,postal)) return true;
    if (!(indexVilles.get(normCommune(nom)) || []).some(v => DEPARTEMENTS[v.dep]) && !aliasCommune(nom,dep)) {
      const changed = await chargerPaysEuropeNom(nom,fetchFn);
      const candidates = paysEuropeNoms.get(normCommune(nom)) || [];
      if (candidates.length === 1) return true;
      // 29/12/2026 (Laurent : Foetz « pays non confirmé ») : plusieurs pays ont ce nom et le code postal est
      // celui du village voisin (L-3980 Wickrange) : retenir le seul pays où ce code désigne les environs.
      if (candidates.length > 1) {
        await Promise.allSettled(candidates.flatMap(code=>[chargerCommunesEurope(code,fetchFn), chargerCodesPostauxEurope(code,fetchFn)]));
        const voisins = candidates.filter(code => verifierCodePostalEurope(nom,code,postal) === true);
        if (voisins.length === 1) { paysParPostalVoisin.set(normCommune(nom) + '|' + normaliserPostalEurope(postal), voisins[0]); return true; }
      }
      if (candidates.length > 1 && p.lat != null && p.lng != null && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && Math.abs(Number(p.lat))<=90 && Math.abs(Number(p.lng))<=180 && (Number(p.lat)!==0 || Number(p.lng)!==0)) {
        await Promise.allSettled(candidates.map(code=>chargerCommunesEurope(code,fetchFn)));
        return changed || !!paysEuropeParGps(nom,candidates,p);
      }
      return changed;
    }
    return true;
  }
  function paysEuropeParPostal(nom, postal) {
    if (!nom || !postal) return null;
    const shard = paysEuropeShards.get(shardPostalEurope(postal)), cp = normaliserPostalEurope(postal) + '|', court = normCommune(nom);
    let matches = shard?.[cp + court];
    if (!matches && shard) matches = [...new Set(Object.keys(shard).filter(k => k.startsWith(cp) && nomAbrege(court, k.slice(cp.length))).flatMap(k => shard[k]))];
    return Array.isArray(matches) && matches.length === 1 ? matches[0] : null;
  }
  function verifierGpsEurope(nom, pays, lat, lng) {
    const index = indexEurope.get(String(pays || '').toUpperCase());
    if (!index || lat == null || lng == null || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng)) || Math.abs(lat)>90 || Math.abs(lng)>180 || (Number(lat)===0 && Number(lng)===0)) return null;
    const candidates = index.get(normCommune(nom)) || [];
    if (!candidates.length) return null;
    const distances = candidates.map(v => volOiseauKm(v, {lat:Number(lat), lng:Number(lng)}));
    return Math.min(...distances) <= 30;
  }
  // 12/12/2026 (Laurent : « toujours des problèmes à vérifier » — ex. München/Flughafen jamais localisé
  // alors que l'adresse et le code postal étaient parfaitement valides) : le référentiel GeoNames Europe
  // liste souvent, sous le même nom normalisé, à la fois la grande ville connue (classe GeoNames PPLC
  // = capitale du pays, PPLA..PPLA5 = chef-lieu d'une division administrative) et un ou plusieurs
  // hameaux homonymes sans rapport (classe générique PPL ou autres) — ex. "München" en Bavière (vraie
  // ville, PPLA) contre deux "München"/"Munchen" bien plus petits ailleurs en Allemagne (PPL). Avant ce
  // correctif, toute ambiguïté de ce type faisait échouer la localisation (liste de plus d'un candidat
  // → null), même quand un seul des candidats est une ville reconnue. On ne retient maintenant le
  // candidat le plus « important » que s'il est seul à occuper le meilleur rang : à égalité de rang,
  // l'ambiguïté réelle est conservée (retour null, comme avant).
  const IMPORTANCE_GEONAMES = { PPLC: 0, PPLA: 1, PPLA2: 2, PPLA3: 3, PPLA4: 4, PPLA5: 5, PPLG: 6, PPL: 7 };
  const rangImportance = fc => Object.prototype.hasOwnProperty.call(IMPORTANCE_GEONAMES, fc) ? IMPORTANCE_GEONAMES[fc] : 9;
  // 25/12/2026 (Laurent : villes allemandes « à vérifier ») : entre homonymes (Kehl, Langenfeld, Bevera…), le code
  // postal désigne la bonne commune grâce aux codes administratifs communs aux deux référentiels officiels.
  function departagerParPostal(list, nom, pays, postal) {
    const rows = (postal && indexPostauxEurope.get(String(pays || '').toUpperCase())?.get(clePostale(pays, postal)) || [])
      .filter(r => normCommune(r.nom) === normCommune(nom) && r.admin2);
    if (!rows.length) return list;
    const retenus = list.filter(v => rows.some(r => v.admin?.[1] === r.admin2 && (!r.admin3 || v.admin?.[2] === r.admin3)));
    return retenus.length ? retenus : list;
  }
  function trouverVilleEurope(nom, pays, postal) {
    let list = indexEurope.get(String(pays || '').toUpperCase())?.get(normCommune(nom)) || [];
    if (list.length > 1) list = departagerParPostal(list, nom, pays, postal);
    if (list.length === 1) return list[0];
    if (list.length < 2) return null;
    const rangs = list.map(v => rangImportance(v.fc));
    const meilleur = Math.min(...rangs);
    const retenus = list.filter((v, i) => rangs[i] === meilleur);
    return retenus.length === 1 ? retenus[0] : null;
  }
  const codesPays = new Set('FR AL AD AT BE BA BG BY CH CY CZ DE DK EE ES FI GB GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SK SM TR UA VA XK'.split(' '));
  const nomsPays = {france:'FR', allemagne:'DE', germany:'DE', deutschland:'DE', italie:'IT', italy:'IT', italia:'IT', suisse:'CH', switzerland:'CH', schweiz:'CH', svizzera:'CH', belgique:'BE', belgium:'BE', espagne:'ES', spain:'ES', luxembourg:'LU', portugal:'PT', autriche:'AT', austria:'AT', 'pays bas':'NL', netherlands:'NL', 'royaume uni':'GB', 'united kingdom':'GB', monaco:'MC', andorre:'AD'};
  const entreesPays = Object.entries(nomsPays);
  function paysMission(m, cote) {
    const pre = cote === 'origin' ? 'from' : 'to', p = m[cote] || {};
    const legacyDriiveMe = String(m.platform || m.plateforme || '').toLowerCase() === 'driiveme' && !p.country_code && !m[pre + '_country_code'];
    for (const raw of [p.country_code, p.country, m[pre + '_country_code'], m[pre + '_country']]) {
      const t = String(raw || '').trim();
      const code = codesPays.has(t.toUpperCase()) ? t.toUpperCase() : nomsPays[norm(t)];
      // Les anciens lecteurs DriiveMe forçaient France, même pour les adresses étrangères.
      if (code === 'FR' && legacyDriiveMe) continue;
      if (code) return code;
    }
    for (const raw of [m[cote + '_address'], p.address, m[pre + '_address']]) {
      const t = norm(raw || '');
      for (const [name, code] of entreesPays) if (t === name || t.endsWith(' ' + name)) return code;
    }
    // Adresse au format allemand (« Hammer Straße 172, 48153 Münster ») : le code postal n'est pas un département.
    if ([m[cote + '_address'], p.address, m[pre + '_address']].some(a => /stra(ß|ss)e\s+\d+[^,]*,\s*\d{5}\b/i.test(String(a || '')))) return 'DE';
    const d = String(m[pre + '_department'] || '').trim().toUpperCase();
    if (codesPays.has(d) && d !== 'FR') return d;
    const nom = m[pre + '_city'] || p.city;
    const suffix = String(nom || '').match(countrySuffix);
    if (suffix) return suffix[1].toUpperCase();
    const postal = postalMission(m,cote);
    // Munich airport: verified municipality/postal pair, independent of partial indexes.
    if (['munchen','munich','muenchen'].includes(normCommune(nom)) && String(postal) === '85356') return 'DE';
    // 23/12/2026 (Laurent : « il y a encore milano ») : l'aéroport de Milan-Malpensa est adressé par
    // DriiveMe sous la ville « Milano », code postal 21010 — code réellement rattaché à la commune de
    // Ferno (vérifié dans le référentiel postal italien, l'aéroport est à ~49 km de Milan elle-même), donc
    // absent de tout index « 21010|milano ». « 21010 » coïncide en plus avec un département français
    // (Côte-d'Or), d'où le from_department erroné et le faux « pays non confirmé » côté paysMissionIncertain.
    if (['milano','milan'].includes(normCommune(nom)) && String(postal) === '21010') return 'IT';
    // 01/01/2027 : adresses DriiveMe sans pays, code postal étranger lu comme un département (48, 31).
    if (normCommune(nom) === 'munster' && String(postal) === '48153') return 'DE';
    if (normCommune(nom) === normCommune('Valle de Elorz Noáin') && String(postal) === '31191') return 'ES';
    // A partial European index cannot establish global uniqueness.
    // Use postal evidence only when no French exact-name candidate exists.
    if (communesFranceChargees && !(indexVilles.get(normCommune(nom)) || []).some(v => DEPARTEMENTS[v.dep])) {
      const inferred = paysEuropeParPostal(nom, postal) || (postal && paysParPostalVoisin.get(normCommune(nom) + '|' + normaliserPostalEurope(postal)));
      if (inferred) return inferred;
      if (!aliasCommune(nom,codeDepartement(d))) {
        const byName = paysEuropeParNom(nom);
        if (byName) return byName;
        const byGps = paysEuropeParGps(nom,paysEuropeNoms.get(normCommune(nom)),p);
        if (byGps) return byGps;
        const byKm = !postal && paysEuropeParDistance(m,cote,nom,paysEuropeNoms.get(normCommune(nom)));
        if (byKm) return byKm;
        // Un index européen complet signalant une ambiguïté prime sur l'index frontalier partiel.
        if (paysEuropeNoms.has(normCommune(nom))) return null;
      }
    }
    // Infer only from a unique indexed foreign country, after the national index is loaded.
    if (communesFranceChargees && villesFrontalieresChargees) {
      const city = normCommune(m[pre + '_city'] || p.city || '');
      const matches = indexVilles.get(city) || [];
      const foreign = new Set(matches.map(v => /^frontaliere_([A-Z]{2})$/i.exec(v.source || '')?.[1]?.toUpperCase()).filter(Boolean));
      if (foreign.size === 1 && !matches.some(v => DEPARTEMENTS[v.dep])) return [...foreign][0];
    }
    return null;
  }
  // Sans pays explicite ni commune française reconnue, un code postal numérique
  // ne suffit pas à attribuer un département français (ex. 70825 en Allemagne).
  function paysMissionIncertain(m,cote) {
    if (!communesFranceChargees || paysMission(m,cote) || communeParPostal(m,cote)) return false;
    const pre = cote === 'origin' ? 'from' : 'to', p = m[cote] || {};
    const nom = m[pre+'_city'] || p.city;
    if (!nom) return false;
    const dep = codeDepartement(m[pre+'_department']) || departementDuCodePostal(postalMission(m,cote));
    return !aliasCommune(nom,dep) && !trouverVille(nom,dep) && !(indexVilles.get(normCommune(nom)) || []).some(v=>DEPARTEMENTS[v.dep]);
  }
  // 01/01/2027 (Laurent : « plus de villes non vérifiées », Brissac-Quincé) : aucune alerte affichée tant que
  // la liste des anciens noms de communes n'est pas chargée. Les calculs gardent le contrôle strict ci-dessus.
  function alerteVilleIncertaine(m,cote) { return aliasesCommunes.size > 0 && paysMissionIncertain(m,cote); }
  // Adresses publiques BAN, extractions départementales 51 et 60 (2026-12-02).
  const indexAdressesHomonymes = new Map();
  let chargementAdressesHomonymes;
  function chargerAdressesHomonymes(fetchFn) {
    return chargementAdressesHomonymes ||= Promise.resolve().then(async () => {
      // 22/12/2026 : voir le commentaire de chargerCommunesFrance plus haut — même correctif de cache.
      const r = await fetchFn('data/adresses-communes-homonymes.json?v=communes-20261222');
      if (!r?.ok) throw new Error('adresses-communes-homonymes.json');
      for (const [commune, adresses] of Object.entries(await r.json())) {
        const index = new Map();
        for (const [numero, suffixe, voie, departement, lat, lng] of adresses) {
          const point = Number.isFinite(lat) && Number.isFinite(lng) ? {lat,lng,precision:'adresse'} : null;
          for (const numeroComplet of [numero + suffixe, [numero, suffixe].filter(Boolean).join(' ')]) {
            const cle = norm(numeroComplet + ' ' + voie);
            if (!index.has(cle)) {
              index.set(cle, {dep:departement, point});
            } else {
              const precedent = index.get(cle);
              if (precedent?.dep !== departement) index.set(cle, null);
              else if (precedent.point?.lat !== point?.lat || precedent.point?.lng !== point?.lng) precedent.point = null;
            }
          }
        }
        indexAdressesHomonymes.set(commune, index);
      }
      return indexAdressesHomonymes.size;
    }).catch(err => { chargementAdressesHomonymes = null; throw err; });
  }

  function adresseHomonyme(m, cote) {
    const pre = cote === 'origin' ? 'from' : 'to';
    const p = m[cote] || {};
    const index = indexAdressesHomonymes.get(normCommune(m[pre + '_city'] || p.city));
    return index?.get(norm(p.street || String(m[cote + '_address'] || '').split(',')[0]));
  }

  function pointAdresseHomonyme(m, cote) {
    const adresse = adresseHomonyme(m, cote);
    return adresse?.point && adresse.dep === departementMission(m,cote) ? adresse.point : null;
  }

  function departementMission(m, cote) {
    const pre = cote === 'origin' ? 'from' : 'to';
    const pays = paysMission(m, cote); if ((pays && pays !== 'FR') || paysMissionIncertain(m,cote)) return null;
    const parPostal = communeParPostal(m, cote); if (parPostal) return parPostal.dep;
    const nom = m[pre + '_city'] || m[cote]?.city;
    const indique = codeDepartement(m[pre + '_department']) || departementDuCodePostal(postalMission(m,cote));
    // Un nom officiel unique (INSEE) prime sur un département postal erroné.
    if (communesFranceChargees) {
      const matches = (indexVilles.get(normCommune(nom)) || []).filter(v => DEPARTEMENTS[v.dep] && v.codesInsee?.length);
      if (matches.length === 1 && matches[0].codeInsee && !aliasCommune(nom, indique)) return matches[0].dep;
      if (matches.length > 1 && !aliasCommune(nom, indique)) {
        const p = m[cote] || {};
        const postalDep = departementDuCodePostal(postalMission(m,cote));
        const postaux = matches.filter(v => v.dep === postalDep);
        const point = p.lat != null && p.lng != null && p.lat !== '' && p.lng !== '' &&
          Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) &&
          Math.abs(Number(p.lat)) <= 90 && Math.abs(Number(p.lng)) <= 180 &&
          !(Number(p.lat) === 0 && Number(p.lng) === 0) ? {lat:Number(p.lat),lng:Number(p.lng)} : null;
        const distances = point ? matches.map(v => ({v, km:volOiseauKm(point,v)})).filter(x=>Number.isFinite(x.km)).sort((a,b)=>a.km-b.km) : [];
        // Le GPS proche du centre officiel est une preuve de rapprochement, pas une limite communale.
        // Exiger une séparation nette; en cas de contradiction avec le code postal, ne pas deviner.
        const gps = distances.length > 1 && distances[0].km <= 3 && distances[1].km - distances[0].km >= 10 ? distances[0].v : null;
        if (gps && postaux.length === 1 && gps.dep !== postaux[0].dep) return null;
        if (gps) return gps.dep;
        if (postaux.length === 1) return postaux[0].dep;
        if (matches.some(v=>v.dep===indique)) return indique;
        // Référentiel BAN local : une voie et un numéro exacts peuvent corriger un code postal hors des communes candidates.
        const depAdresse = point ? null : adresseHomonyme(m,cote)?.dep;
        return matches.some(v=>v.dep===depAdresse) ? depAdresse : null;
      }
    }
    return indique || (trouverVille(nom) || {}).dep || null;
  }
  // Noms abrégés ou anciens que seul le code postal désigne sans ambiguïté (vérifiés le 25/12/2026).
  const COMMUNES_PAR_POSTAL = Object.freeze({
    'saint martin|51520': {nom:'Saint-Martin-sur-le-Pré', dep:'51'},
    'saint aignan de grand lieu|44860': {nom:'Saint-Aignan-Grandlieu', dep:'44'}
  });
  // 29/12/2026 (Laurent : « on ne doit plus avoir de villes à vérifier ») : le code postal désigne la commune quand le
  // nom écrit par la plateforme est mal orthographié, allongé ou celui d'un quartier.
  let codesPostauxFrance = null, communesParInsee = null;
  async function chargerCodesPostauxFrance(fetchFn) {
    if (codesPostauxFrance) return;
    const r = await fetchFn('data/codes-postaux-france.json?v=postaux-20261229');
    if (!r || !r.ok) throw new Error('codes-postaux-france.json');
    const j = await r.json();
    if (!j || Array.isArray(j) || Object.keys(j).length < 5000) throw new Error('codes-postaux-france.json invalide ou tronqué');
    codesPostauxFrance = j;
  }
  const mots = s => normCommune(s).split(/[^a-z0-9]+/).filter(Boolean);
  const soude = s => mots(s).join('').replace(/([a-z])\1+/g, '$1');
  const contient = (grand, petit) => petit.length > 0 && petit.every(x => grand.includes(x));
  function communeParCodePostal(m, cote) {
    const pre = cote === 'origin' ? 'from' : 'to';
    const nom = m[pre + '_city'] || m[cote]?.city, cp = postalMission(m, cote);
    const codes = codesPostauxFrance?.[cp];
    if (!nom || !codes || !communesFranceChargees) return null;
    if (!communesParInsee) {
      communesParInsee = new Map();
      for (const v of VILLES) for (const code of v.codesInsee || (v.codeInsee ? [v.codeInsee] : [])) communesParInsee.set(String(code), v);
    }
    const communes = codes.map(code => communesParInsee.get(String(code))).filter(Boolean);
    const exactes = communes.filter(v => v.n === normCommune(nom));
    if (exactes.length) return exactes.length === 1 ? exactes[0] : null;
    const homonymes = (indexVilles.get(normCommune(nom)) || []).filter(v => DEPARTEMENTS[v.dep]);
    // Un nom officiel unique prime sur un code postal erroné ; un nom ancien officiel garde sa propre règle.
    if (homonymes.length === 1 || homonymes.some(v => v.dep === departementDuCodePostal(cp)) || aliasCommune(nom, departementDuCodePostal(cp))) return null;
    const voulu = soude(nom);
    const proches = communes.filter(v => {
      const s = soude(v.nom);
      return s === voulu || (voulu.length >= 6 && distanceLevenshtein(s, voulu) <= 1) || contient(mots(nom), mots(v.nom)) || contient(mots(v.nom), mots(nom));
    });
    if (proches.length === 1) return proches[0];
    // Nom de quartier (La Plaine-Saint-Denis) : le code postal ne couvre qu'une commune.
    // Seulement pour un nom à la française : un code allemand à 5 chiffres peut coïncider avec un code français.
    return !proches.length && !homonymes.length && communes.length === 1 && /^(?:l[ae]s? |l['’])|\bsainte?\b/i.test(String(nom).replace(/-/g, ' ')) ? communes[0] : null;
  }
  function communeParPostal(m, cote) {
    const pre = cote === 'origin' ? 'from' : 'to';
    const connue = COMMUNES_PAR_POSTAL[normCommune(m[pre + '_city'] || m[cote]?.city) + '|' + postalMission(m, cote)];
    if (connue) return connue;
    const pays = paysMission(m, cote);
    return pays && pays !== 'FR' ? null : communeParCodePostal(m, cote);
  }
  function communeMissionAmbigue(m, cote) {
    if (!communesFranceChargees || communeParPostal(m, cote)) return false;
    const pre = cote === 'origin' ? 'from' : 'to';
    const nom = m[pre + '_city'] || m[cote]?.city;
    const matches = indexVilles.get(normCommune(nom)) || [];
    return matches.filter(v => DEPARTEMENTS[v.dep] && v.codesInsee?.length).length > 1
      && !departementMission(m, cote);
  }
  // Coordonnées : GPS fourni par la plateforme > ville connue > chef-lieu du département. précision indiquée.
  // V138 : points GPS d'adresses cherchés via le service officiel d'adresses (api-adresse.data.gouv.fr), gardés sur l'appareil. Précision : 'adresse' | 'rue' | 'ville'.
  const POINTS = {};
  const adresseDe = (m, cote) => {
    const p = m[cote] || {}, pre = cote === 'origin' ? 'from' : 'to';
    const v = String(m[pre + '_city'] || p.city || '').trim(), d = m[pre + '_department'] || '';
    const mail = m.mail_info?.[cote === 'origin' ? 'depart' : 'arrivee']?.adresse;
    const candidates = [m[cote + '_address'], p.address, p.street, m[pre + '_address'], mail]
      .filter(value => typeof value === 'string')
      .map(value => value.replace(/\\+(?=['’])/g, '').replace(/\b[0-9a-f]{16,}\b/gi, '').replace(/^[\s,;:\-–]+/, '').trim())
      .filter(Boolean);
    const city = norm(v);
    const a = candidates.find(value => !city || norm(value).replace(/\b(?:\d{5}|\d{2})\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim() !== city) || '';
    const cp = String(p.postal_code || (/\b(\d{5})\b/.exec(a) || [])[1] || '').trim();
    // User-confirmed Ayvens site: apply only when the street and operator (or confirmed mission) agree.
    const operator = norm([m[cote + '_name'],m[pre + '_name'],p.name,p.label,p.company,p.address,m.provider,m.prestataire,m.client,m.customer,m.company,...candidates].filter(x=>typeof x==='string').join(' '));
    const missionIds = [m.id,m.mission_id,m.external_id,m.platform_id,m.reference,m.number,m.mission_number,m.platform_mission_id];
    const confirmedMission = missionIds.some(id=>/^(?:hiflow[-_: ]?)?1300971$/i.test(String(id||'')));
    const unnumbered = /^(?:chemin du charbonnier)(?:\s+(?:69200|69800))?(?:\s+saint priest)?$/.test(norm(a).replace(/[^a-z0-9]+/g,' ').trim());
    if (city === 'saint priest' && unnumbered && (/\bayvens\b/.test(operator)||confirmedMission))
      return {a:'75 chemin du Charbonnier, 69800 Saint-Priest',v,cp:'69800',d};
    return { a, v, cp, d };
  };
  const cleAdresse = (m, cote) => { const x = adresseDe(m, cote); return x.v ? ['geo-v6', paysMission(m,cote) || '', x.a, x.cp || x.d, x.v].map(y => String(y).toLowerCase()).join('|') : ''; };
  // 05/12/2026 (Laurent, concession BYD « 453 Rue des Epinettes » à Chambéry : source Hiflow sans numéro —
  // « il faudrait systématiquement faire une recherche internet pour trouver l'adresse exacte ») : nom
  // d'enseigne/client brut (pas la chaîne « operator » ci-dessus, trop normalisée/concaténée pour servir de
  // requête de recherche), utilisé en dernier recours par Nominatim quand l'IGN ne trouve qu'une rue ou une ville.
  const nomEntreprise = (m, cote) => {
    const pre = cote === 'origin' ? 'from' : 'to', p = m[cote] || {};
    const brut = [m.client, m.customer, m.company, p.company, p.name, p.label, m[cote + '_name'], m[pre + '_name']]
      .find(v => typeof v === 'string' && v.trim());
    return brut ? brut.trim() : '';
  };
  // Nominatim (OpenStreetMap) : seul service gratuit sans clé qui connaît les enseignes/commerces (l'IGN ne
  // géocode que les adresses postales). Réservé au dernier recours (voir l'appel dans chercherPoint) pour
  // respecter sa politique d'usage ; appelé depuis le navigateur (fetchFn = u => fetch(u)), le Referer envoyé
  // automatiquement par le navigateur identifie l'appli comme la politique de Nominatim le demande.
  async function chercherPointEnseigne(nom, x, fetchFn) {
    if (!nom || !x.v) return null;
    try {
      const r = await fetchFn('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent([nom, x.v].filter(Boolean).join(' ')));
      if (!r || !r.ok) return null;
      const j = await r.json(), f = Array.isArray(j) && j[0];
      if (!f) return null;
      const lat = parseFloat(f.lat), lng = parseFloat(f.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      if (['boundary', 'place'].includes(f.class) || f.type === 'administrative') return null;
      const a = f.address || {};
      if (![a.city, a.town, a.village, a.municipality].some(v => v && texteProche(norm(v), norm(x.v)))) return null;
      return { lat, lng, precision: 'adresse' };
    } catch (_) { return null; }
  }
  async function chercherPoint(m, cote, fetchFn) {
    if (paysMissionIncertain(m,cote)) {
      try { await chargerPaysEuropeMission(m,cote,fetchFn); } catch (_) {}
    }
    const cle = cleAdresse(m, cote); if (!cle) return null;
    if (paysMissionIncertain(m,cote)) return {cle,trouve:false};
    const x = adresseDe(m, cote);
    const ayvens = pointAyvensVerifie(m,cote); if (ayvens) return {cle,trouve:true,point:ayvens};
    // Réutiliser le point d’entrée local avant toute requête géocodeur.
    const local = pointAdresseHomonyme(m,cote);
    if (local) {
      const point = coordonnees(m,cote);
      if (point?.precision === 'adresse' && point.lat === local.lat && point.lng === local.lng) return {cle,trouve:true,point};
    }
    // V243 : pays limitrophes (Suisse, Italie, Espagne, Belgique, Allemagne, Luxembourg, Monaco, Andorre) : le service français ne les connaît pas → recherche de la commune par son nom.
    const pays = paysMission(m,cote);
    if (!pays || pays === 'FR') {
      // Requêtes de plus en plus larges (« se rapprocher au mieux », demande du 17/11/2026 : « Aéroport De Genève – Secteur France
      // Route Douanière, 01210 Ferney-Voltaire » n'était pas trouvée) : 1) adresse complète ; 2) sans nom de lieu avant « – » ou « , » ;
      // 3) la voie seule avec code postal et commune ; 4) la commune seule. La précision rendue dit ce qui a vraiment été trouvé.
      const sansLieu = String(x.a || '').replace(/(\b\d{1,4}(?:\s*(?:bis|ter))?)\s*[,–—-]\s*(?=(?:rue|avenue|route|chemin|boulevard|bd|impasse|allée|allee|place|quai|faubourg)\b)/gi, '$1 ').split(/\s[–—-]\s/).pop().replace(/^secteur\s+\S+\s+/i, '').replace(/\(.*?\)/g, ' ').trim();
      const voie = sansLieu.replace(/^.*?\b((?:route|rue|avenue|chemin|boulevard|bd|impasse|allée|allee|place|quai|zone|zi|za|rond-point)\b.*)$/i, '$1');
      const essais = [];
      const ajoute = (q, commune) => { if (q && !essais.some(e => e.q === q)) essais.push({ q, commune: !!commune }); };
      ajoute([x.a, x.cp || (x.a ? '' : x.d), x.v].filter(Boolean).join(' '), !x.a);
      if (x.a) { ajoute([sansLieu, x.cp, x.v].filter(Boolean).join(' ')); ajoute([voie, x.cp, x.v].filter(Boolean).join(' ')); ajoute([x.cp, x.v].filter(Boolean).join(' '), true); }
      // 28/11/2026 (Laurent : trajet piéton vers « 43 Rue des Epinettes » alors que la bonne adresse est
      // « 453 Rue des Epinettes », Chambéry 73) : quand le numéro est séparé du nom de la voie par une virgule
      // ou un tiret (« 453, Rue des Epinettes », format fréquent des plateformes) au lieu d'une simple espace,
      // cette extraction ne trouvait aucun numéro — et la vérification stricte du numéro renvoyé par le
      // géocodeur (quelques lignes plus bas) était alors purement et simplement sautée, laissant passer
      // n'importe quelle adresse plausible de la bonne rue, même avec un numéro différent de celui demandé.
      const numero = sansLieu.match(/\b(\d{1,4})(?:\s*(bis|ter))?(?:\s*[,–—-]\s*|\s+)(?:rue|avenue|route|chemin|boulevard|bd|impasse|allée|allee|place|quai|faubourg)\b/i);
      const numDemande = numero ? (numero[1] + (numero[2] || '')).toLowerCase() : '';
      const numeroOK = p => String(p.housenumber || '').toLowerCase().replace(/\s/g, '') === numDemande;
      const communeCompatible = p => {
        const communes = [p.city, p.municipality, p.oldcity].filter(Boolean);
        return !communes.length || communes.some(v => texteProche(norm(v), norm(x.v)));
      };
      if (numero && x.cp) essais.push({ q: [sansLieu.replace(/\b\d{5}\b/g, ''), x.v].filter(Boolean).join(' '), commune: false, sansCP: true });
      if (numero) {
        const mots = norm(sansLieu.replace(/\b\d{5}\b/g, '')).replace(/\bd\s+(?=\w)/g, '').trim();
        const q = [mots, x.v].filter(Boolean).join(' ');
        if (!essais.some(e => e.q === q && e.sansCP)) essais.push({q, commune:false, sansCP:true});
      }
      let meilleur = null;
      for (const es of essais) {
        // V279 : ancien service (api-adresse.data.gouv.fr) décommissionné fin janvier 2026, remplacé par l'IGN
        // (data.geopf.fr/geocodage) — même moteur, mêmes paramètres et même format de réponse GeoJSON (iso-fonctionnel).
        const r = await fetchFn('https://data.geopf.fr/geocodage/search?limit=1&q=' + encodeURIComponent(es.q) + (x.cp && !es.sansCP ? '&postcode=' + encodeURIComponent(x.cp) : '') + (es.commune ? '&type=municipality' : ''));
        if (!r || !r.ok) throw new Error('service adresses');
        const j = await r.json(), f = j && j.features && j.features[0];
        if (f && f.geometry && f.properties && f.properties.score >= 0.5) {
          const t = f.properties.type, [lng, lat] = f.geometry.coordinates;
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          const precision = t === 'housenumber' ? 'adresse' : t === 'street' || t === 'locality' ? 'rue' : 'ville';
          const point = { lat, lng, precision };
          if (precision !== 'ville' && !communeCompatible(f.properties)) continue;
          if (numero && precision === 'adresse' && !numeroOK(f.properties)) continue;
          if (numero && precision !== 'adresse') continue;
          if (numero && f.properties.street) {
            const motsVoie = v => norm(v).replace(/\b(?:d|de|du|des|la|le|les|l)\b/g,' ').replace(/\s+/g,' ').trim();
            const demandee = motsVoie(sansLieu.slice(numero.index + numero[0].indexOf(numero[1]) + numero[1].length).replace(/^\s*(?:bis|ter)\b/i,'').replace(/^\s*[,\-–—]\s*/,'').split(/\b\d{5}\b|,/)[0]);
            const trouvee = motsVoie(f.properties.street);
            if (demandee && trouvee && !texteProche(demandee, trouvee) && !demandee.startsWith(trouvee+' ')) continue;
          }
          if (precision === 'adresse' || !x.a) return { cle, trouve: true, point };
          if (!meilleur || (meilleur.precision === 'ville' && precision === 'rue')) meilleur = point;
        }
      }
      if (numero) {
        const motsVoie = v => norm(v).replace(/\b(?:d|de|du|des|la|le|les|l)\b/g,' ').replace(/\s+/g,' ').trim();
        const rue = sansLieu.slice(numero.index + numero[0].indexOf(numero[1]) + numero[1].length).replace(/^\s*(?:bis|ter)\b/i,'').replace(/^\s*[,\-–—]\s*/,'').split(/\b\d{5}\b|,/)[0].trim();
        const communeOK = p => [p.city,p.municipality,p.oldcity].some(v => v && texteProche(norm(v), norm(x.v)));
        const voieOK = v => !!v && texteProche(motsVoie(v), motsVoie(rue));
        const base = 'https://data.geopf.fr/geocodage/search?limit=5&q=';
        const rv = await fetchFn(base + encodeURIComponent([motsVoie(rue),x.v].join(' ')) + '&type=street');
        if (rv && rv.ok) {
          const jv = await rv.json();
          for (const v of (jv.features || [])) {
            const p = v.properties || {}, nom = p.name || p.street;
            if (p.type !== 'street' || !voieOK(nom) || !communeOK(p)) continue;
            const num = numero[0].match(/^\d{1,4}\s*(?:bis|ter)?/i)[0].trim();
            const rn = await fetchFn(base + encodeURIComponent([num,nom,p.postcode,p.city].filter(Boolean).join(' ')) + '&type=housenumber');
            if (!rn || !rn.ok) continue;
            const jn = await rn.json();
            for (const f of (jn.features || [])) {
              const a = f.properties || {};
              if (a.type !== 'housenumber' || a.score < 0.5 || norm(a.housenumber || '').replace(/\s/g,'') !== norm(num).replace(/\s/g,'') || !voieOK(a.street) || !communeOK(a)) continue;
              const [lng,lat] = f.geometry?.coordinates || [];
              if (Number.isFinite(lat) && Number.isFinite(lng)) return {cle,trouve:true,point:{lat,lng,precision:'adresse'}};
            }
          }
        }
      }
      if (numero) {
        // Fallback: nearest numbered address on the same verified street and commune.
        const normVoie = v => norm(v || '').replace(/\b(?:d|de|du|des|la|le|les|l)\b/g,' ').replace(/\s+/g,' ').trim();
        const rue = sansLieu.slice(numero.index + numero[0].indexOf(numero[1]) + numero[1].length).replace(/^\s*(?:bis|ter)\b/i,'').replace(/^\s*[,\-–—]\s*/,'').split(/\b\d{5}\b|,/)[0].trim();
        const communeOK = p => [p.city,p.municipality,p.oldcity].some(v=>v&&texteProche(norm(v),norm(x.v)));
        const candidats=[];
        for(const q of [[rue,x.cp,x.v],[numero[1],rue,x.cp,x.v]]) {
          const res=await fetchFn('https://data.geopf.fr/geocodage/search?limit=20&type=housenumber&q='+encodeURIComponent(q.filter(Boolean).join(' ')));
          if(!res?.ok)continue;
          for(const f of ((await res.json()).features||[])){
            const p=f.properties||{}, [lng,lat]=f.geometry?.coordinates||[];
            const n=/^\d+/.exec(String(p.housenumber||''));
            if(p.type!=='housenumber'||!(p.score>=0.5)||!n||!communeOK(p)||!texteProche(normVoie(p.street),normVoie(rue))||!Number.isFinite(lat)||!Number.isFinite(lng))continue;
            if(x.cp&&String(p.postcode||'')!==String(x.cp))continue;
            candidats.push({lat,lng,precision:'rue',ecart:Math.abs(Number(n[0])-Number(numero[1]))});
          }
        }
        candidats.sort((a,b)=>a.ecart-b.ecart);
        // 05/12/2026 : un candidat « le plus proche » peut être à des centaines de numéros d'écart (adresse
        // différente plus loin sur une rue très longue, ou simplement un mauvais numéro renvoyé par le
        // géocodeur) — ce n'est alors plus un voisin vérifié mais un résultat inventé. Plafond raisonnable pour
        // un repli « numéro voisin » (quelques portes d'écart), confirmé par les régressions existantes
        // (geo-nearest-number.test.cjs : écart 2 accepté ; geo-numero-virgule.test.cjs : écart 410 rejeté).
        const ECART_MAX_VOISIN = 20;
        if(candidats.length && candidats[0].ecart <= ECART_MAX_VOISIN){const {lat,lng,precision}=candidats[0];return {cle,trouve:true,point:{lat,lng,precision}};}
        const res=await fetchFn('https://data.geopf.fr/geocodage/search?limit=10&type=street&q='+encodeURIComponent([rue,x.cp,x.v].filter(Boolean).join(' ')));
        if(res?.ok)for(const f of ((await res.json()).features||[])){
          const p=f.properties||{},[lng,lat]=f.geometry?.coordinates||[];
          if(p.type==='street'&&p.score>=0.5&&communeOK(p)&&texteProche(normVoie(p.street||p.name),normVoie(rue))&&(!x.cp||String(p.postcode)===String(x.cp))&&Number.isFinite(lat)&&Number.isFinite(lng))return {cle,trouve:true,point:{lat,lng,precision:'rue'}};
        }
        return {cle,trouve:false};
      }
      // A street without house number must also be searched without an inconsistent postcode.
      if (x.a && x.cp && (!meilleur || meilleur.precision === 'ville')) {
        const rue = voie.split(/\b\d{5}\b|,/)[0].trim();
        if (/^(?:route|rue|avenue|chemin|boulevard|bd|impasse|allée|allee|place|quai|faubourg)\b/i.test(rue)) {
          const normaliseVoie = v => norm(v).replace(/\b(?:d|de|du|des|la|le|les|l)\b/g,' ').replace(/\s+/g,' ').trim();
          const response = await fetchFn('https://data.geopf.fr/geocodage/search?limit=5&type=street&q=' + encodeURIComponent([rue,x.v].join(' ')));
          if (response?.ok) {
            const j = await response.json();
            for (const f of (j.features || [])) {
              const p = f.properties || {};
              if (p.type !== 'street' || !(p.score >= 0.5) || ![p.city,p.municipality,p.oldcity].some(v=>v&&texteProche(norm(v),norm(x.v)))) continue;
              if (!texteProche(normaliseVoie(p.name || p.street || ''), normaliseVoie(rue))) continue;
              const [lng,lat] = f.geometry?.coordinates || [];
              if (Number.isFinite(lat) && Number.isFinite(lng)) return {cle,trouve:true,point:{lat,lng,precision:'rue'}};
            }
          }
        }
      }
      // 05/12/2026 (Laurent, « oui Nominatim ») : si l'IGN n'a trouvé qu'une rue ou une ville (jamais un numéro
      // exact — le cas 'adresse' est déjà retourné plus haut) et que la mission a un nom d'enseigne/client connu,
      // tenter Nominatim sur ce nom avant de se contenter de l'estimation IGN : une recherche d'enseigne peut
      // trouver le point exact du commerce alors que l'IGN ne connaît que les adresses postales.
      if (!meilleur || meilleur.precision !== 'adresse') {
        const nomEntr = nomEntreprise(m, cote);
        if (nomEntr) {
          const pointEnseigne = await chercherPointEnseigne(nomEntr, x, fetchFn);
          if (pointEnseigne) return { cle, trouve: true, point: pointEnseigne };
        }
      }
      if (meilleur) return { cle, trouve: true, point: meilleur };
      if (codeDepartement(x.d)) return { cle, trouve: false };   // département français connu : pas de recherche à l'étranger
    }
    if (!x.v) return { cle, trouve: false };
    const r2 = await fetchFn('https://geocoding-api.open-meteo.com/v1/search?count=10&language=fr&format=json&name=' + encodeURIComponent(x.v));
    if (!r2 || !r2.ok) throw new Error('service communes');
    const j2 = await r2.json();
    const l = ((j2 && j2.results) || []).filter(e => Number.isFinite(e.latitude) && Number.isFinite(e.longitude) && texteProche(norm(e.name), norm(x.v)) && (!pays || String(e.country_code || '').toUpperCase() === pays));
    const e = l.length === 1 ? l[0] : null;
    return e ? { cle, trouve: true, point: { lat: e.latitude, lng: e.longitude, precision: 'ville' } } : { cle, trouve: false };
  }
  // Vrai si le point (lat,lng) est (à 400 m près) le centre de la commune de la mission alors qu'une adresse de rue est indiquée.
  function centreCommune(m, cote, lat, lng) {
    const x = adresseDe(m, cote); if (!x.a || x.a.length < 4) return false;
    const pre = cote === 'origin' ? 'from' : 'to', v = trouverVille(m[pre + '_city'] || (m[cote] && m[cote].city), departementMission(m, cote));
    if (!v || !Number.isFinite(v.lat) || !Number.isFinite(v.lng)) return false;
    const R = 6371, rad = z => z * Math.PI / 180, dLat = rad(lat - v.lat), dLng = rad(lng - v.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(v.lat)) * Math.cos(rad(lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h))) < 0.4;
  }
  // Demande de Laurent (18/11/2026) : toute mission « Aéroport de Genève – Secteur France » ou à Ferney-Voltaire utilise
  // le point GPS du parking des loueurs (P21) donné par lui : 46.237722, 6.117667. Prioritaire sur tout autre point.
  // Même point GPS (parking P21) pour prendre en charge et pour livrer. L'entrée des retours (46.232278, 6.110413) n'est pas utilisée.
  const GENEVE_SECTEUR_FRANCE = { lat: 46.237722, lng: 6.117667 };
  const estSecteurFranceGeneve = (m, cote) => {
    const p = (m && m[cote]) || {}, pre = cote === 'origin' ? 'from' : 'to';
    const t = norm([m && m[cote + '_address'], p.address, p.street, p.name, p.label, m && m[pre + '_city'], p.city, m && m[pre + '_name']].filter(x => typeof x === 'string').join(' '));
    return /ferney[\s-]*voltaire/.test(t) || (/secteur\s+france/.test(t) && /geneve/.test(t));
  };
  // IGN verified 2026-12-02, workflow 46895545840, exact house number 75.
  function pointAyvensVerifie(m,cote) {
    const x=adresseDe(m,cote);
    const address=norm(x.a).replace(/[^a-z0-9]+/g,' ').trim();
    if(norm(x.v).trim()==='saint priest' && /^75 chemin du charbonnier(?: 69800)?(?: saint priest)?$/.test(address))
      return {lat:45.691022,lng:4.907942,precision:'adresse'};
    return null;
  }
  // 23/12/2026 (Laurent, mission 5408704, Sallanches : « j'ai déjà marché à pied de la gare de Sallanches
  // jusqu'à la prise en charge donc ça se fait » — alors que l'app ne proposait que le centre-ville comme
  // point d'arrivée, à 2,5 km à vol d'oiseau de la gare, gonflant la marche calculée à 6,1 km) : vérifié
  // directement auprès du service officiel (data.geopf.fr/geocodage, le même que celui utilisé ci-dessous)
  // que « 1490 Avenue Andrée Lasquin, 74700 Sallanches » EXISTE bien et se géocode précisément (numéro 1490
  // trouvé, score 0,86, 45.95236/6.634926) — mais sous le nom « Avenue Andre Lasquin » (sans le deuxième
  // « e » qu'a « Andrée » après le retrait de l'accent par norm()) : le contrôle strict de concordance de
  // voie rejetait donc ce candidat pourtant correct, et l'app retombait sur le centre de la commune.
  // Depuis, texteProche() (définie en haut du fichier, près de norm()) tolère ce genre d'écart d'un
  // caractère partout où une voie est comparée dans chercherPoint() — ce point exact reste ici en filet de
  // sécurité (comme pour Ayvens ci-dessus), indépendant du cache POINTS et de tout nouvel appel réseau.
  function pointSallanchesLasquinVerifie(m,cote) {
    const x=adresseDe(m,cote);
    const address=norm(x.a).replace(/[^a-z0-9]+/g,' ').trim();
    if(norm(x.v).trim()==='sallanches' && /^1490 avenue andre{1,2} lasquin(?: 74700)?(?: sallanches)?$/.test(address))
      return {lat:45.95236,lng:6.634926,precision:'adresse'};
    return null;
  }
  // 28/12/2026 (lenteur) : pendant un même lot de calculs, le point d'une mission n'est cherché qu'une fois.
  let memoPoints = null;
  function avecMemo(memo, fn) { const avant = memoPoints; memoPoints = memo; try { return fn(); } finally { memoPoints = avant; } }
  function coordonnees(m, cote) {
    if (!memoPoints || !m || typeof m !== 'object') return pointDe(m, cote);
    let e = memoPoints.get(m); if (!e) memoPoints.set(m, e = {});
    if (!(cote in e)) e[cote] = pointDe(m, cote);
    return e[cote] && { ...e[cote] };
  }
  function pointDe(m, cote) {
    const ayvens = pointAyvensVerifie(m,cote); if (ayvens) return ayvens;
    const sallanchesLasquin = pointSallanchesLasquinVerifie(m,cote); if (sallanchesLasquin) return sallanchesLasquin;
    if (estSecteurFranceGeneve(m, cote)) return { lat: GENEVE_SECTEUR_FRANCE.lat, lng: GENEVE_SECTEUR_FRANCE.lng, precision: 'gps' };
    const p = m[cote]; const pre = cote === 'origin' ? 'from' : 'to';
    if (p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && p.lat !== null && p.lng !== null && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(Number(p.lat) === 0 && Number(p.lng) === 0)) {
      // V307 : adresse numérotée trouvée par le service officiel à plus de 150 m du GPS de la plateforme (ex. 1040 route de Bellegarde, Epagny) : le point officiel est retenu.
      // GPS fourni par la plateforme mais qui n'est que le centre de la commune (adresse de rue connue ailleurs dans la commune) :
      // un point d'adresse trouvé par le service officiel est alors préféré.
      const cache = POINTS[cleAdresse(m, cote)];
      // A verified full address takes priority even when the platform point is nearby.
      if (cache?.precision === 'adresse' && Number.isFinite(cache.lat) && Number.isFinite(cache.lng)) return { lat: cache.lat, lng: cache.lng, precision: 'adresse' };
      if (cache && ((cache.precision === 'adresse' || cache.precision === 'rue') && centreCommune(m, cote, Number(p.lat), Number(p.lng)) || (['adresse','rue'].includes(cache.precision) && volOiseauKm(cache, { lat: Number(p.lat), lng: Number(p.lng) }) * 1000 > (cache.precision==='adresse'?150:400)))) return { lat: cache.lat, lng: cache.lng, precision: cache.precision };
      // 23/11/2026 (Laurent : arrivée GPS jamais détectée à une livraison Albertville) : certaines plateformes (Hiflow)
      // donnent pour « destination » le centre de la commune, même quand une adresse de rue précise est fournie à côté
      // (deux missions avec des rues différentes à Albertville partageaient exactement le même point). Faute d'un
      // meilleur point mis en cache (adresse/rue), ce centre-ville était jusqu'ici étiqueté « gps » (point exact) :
      // le suivi d'arrivée appliquait alors le rayon serré (300 m) autour d'un point qui peut être à plus de 300 m
      // de la vraie adresse, et l'arrivée n'était jamais détectée. On le requalifie en « ville » (rayon large,
      // 800 m) quand il n'a rien de plus qu'un centre de commune, sans toucher aux coordonnées elles-mêmes.
      if (!(cache && (cache.precision === 'adresse' || cache.precision === 'rue')) && centreCommune(m, cote, Number(p.lat), Number(p.lng))) {
        return { lat: Number(p.lat), lng: Number(p.lng), precision: 'ville' };
      }
      return { lat: Number(p.lat), lng: Number(p.lng), precision: 'gps' };
    }
    const pt = POINTS[cleAdresse(m, cote)];
    const local = pointAdresseHomonyme(m,cote);
    if (local && !['adresse','gps'].includes(pt?.precision)) return {...local};
    if (pt) return { lat: pt.lat, lng: pt.lng, precision: pt.precision };
    const pays = paysMission(m, cote);
    if (pays && pays !== 'FR') {
      const nom = m[pre + '_city'] || (p && p.city);
      const postal = p?.postal_code || cpDans(m[cote + '_address']);
      if (verifierCodePostalEurope(nom, pays, postal) === false) return null;
      // Plusieurs homonymes (Caselle…) : la localité du code postal qui porte ce nom les départage.
      const v = accorderAuPostal(trouverVilleEurope(nom, pays, postal) || villeDuPostalEurope(nom, pays, postal), pays, postal)
        || (!postal && homonymeParDistance(m, cote, nom, pays));
      return v ? {lat:v.lat, lng:v.lng, precision:'ville'} : null;
    }
    const connue = communeParPostal(m, cote), ville = connue && trouverVille(connue.nom, connue.dep);
    if (ville) return { lat: ville.lat, lng: ville.lng, precision: 'ville' };
    if (paysMissionIncertain(m,cote)) return null;
    const dep = departementMission(m, cote);
    const v = trouverVille(m[pre + '_city'] || (p && p.city), dep); if (v) return { lat: v.lat, lng: v.lng, precision: 'ville' };
    // 29/11/2026 (Laurent, suite à Cluses/Publier absentes de la liste statique V : « on cherchera plutôt
    // l'adresse geocodée de ville à ville sans adresse pour qu'on soit sûr ») : avant de retomber sur le centre
    // du DÉPARTEMENT (bien trop grossier : un simple chef-lieu peut se trouver, par coïncidence, tout près ou
    // très loin du point réel), on vérifie le cache d'un géocodage VILLE SEULE (nom de commune, sans adresse de
    // rue — chercherVille ci-dessous), rempli en tâche de fond par l'appli pour toute commune non couverte par
    // la liste statique. Ne dépend ni de la présence d'une adresse de rue ni de son succès de géocodage.
    const cv = POINTS[cleVille(m[pre + '_city'] || (p && p.city), dep)]; if (cv) return { lat: cv.lat, lng: cv.lng, precision: cv.precision };
    if (dep && DEPARTEMENTS[dep]) return { lat: DEPARTEMENTS[dep].lat, lng: DEPARTEMENTS[dep].lng, precision: 'departement' };
    return null;
  }
  // Clé de cache dédiée au géocodage « ville seule » (commune + département, sans adresse de rue) : distincte de
  // cleAdresse() pour ne jamais être confondue avec un point d'adresse précise, même pour la même commune.
  const cleVille = (nom, dep) => { const n = norm(nom); return n ? ['geo-ville-v1', dep || '', n].join('|') : ''; };
  // Géocode une commune SEULE (son nom, éventuellement son département pour lever une ambiguïté d'homonymie),
  // sans aucune adresse de rue — utilisé quand la commune n'est ni dans la liste statique VILLES, ni déjà
  // résolue plus précisément par chercherPoint() (adresse complète). Plus fiable qu'un simple repli département,
  // sans attendre qu'une adresse de rue précise soit elle-même géocodable.
  async function chercherVille(nom, dep, fetchFn) {
    const n = norm(nom); if (!n) return { cle: '', trouve: false };
    const cle = cleVille(nom, dep);
    const q = [String(nom).trim(), dep && DEPARTEMENTS[dep] ? DEPARTEMENTS[dep].nom : ''].filter(Boolean).join(' ');
    const r = await fetchFn('https://data.geopf.fr/geocodage/search?limit=1&type=municipality&q=' + encodeURIComponent(q));
    if (!r || !r.ok) throw new Error('service communes');
    const j = await r.json(), f = j && j.features && j.features[0];
    if (f && f.geometry && f.properties && f.properties.score >= 0.5) {
      const [lng, lat] = f.geometry.coordinates;
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { cle, trouve: true, point: { lat, lng, precision: 'ville' } };
    }
    return { cle, trouve: false };
  }
  function volOiseauKm(a, b) {
    if (!a || !b) return null;
    const R = 6371, rad = x => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  const COEF_ROUTE = 1.25;   // estimation : distance routière ≈ 1,25 × vol d'oiseau (moyenne française)
  function routeKm(a, b) { const d = volOiseauKm(a, b); return d == null ? null : Math.round(d * COEF_ROUTE); }

  // Villes supplémentaires tirées des missions reçues (GPS si fourni, sinon rattachement au département).
  function villesDesMissions(missions) {
    const out = [], deja = new Set(VILLES.map(v => v.n + '|' + v.dep));
    for (const m of missions || []) for (const cote of ['origin', 'destination']) {
      const nom = m[(cote === 'origin' ? 'from' : 'to') + '_city']; if (!nom) continue;
      const pays = paysMission(m,cote), dep = departementMission(m, cote); if (aliasCommune(nom, dep)) continue; const k = norm(nom) + '|' + (pays && pays !== 'FR' ? pays : dep); if (deja.has(k)) continue; deja.add(k);
      const c = coordonnees(m, cote);
      out.push({ nom, dep, pays: pays && pays !== 'FR' ? pays : null, lat: c ? c.lat : null, lng: c ? c.lng : null, n: normCommune(nom), source: 'missions', precision: c ? c.precision : null });
    }
    return out;
  }

  // Suggestions : à partir de 3 lettres (ou d'un numéro de département). Villes, départements, régions.
  function suggestions(texte, options = {}) {
    const max = options.max || 8;
    const qualified = /^(.+?)\s*\(\s*(\d{2,3}|2[AB])\s*\)\s*$/i.exec(String(texte || '').trim());
    const wantedDep = qualified ? codeDepartement(qualified[2]) : null;
    const q = normCommune(qualified && wantedDep ? qualified[1] : texte);
    const numero = /^(\d{1,3}|2a|2b)$/i.test(String(texte || '').trim());
    if (!numero && !q.length) return [];
    const shortExact = !numero && q.length < 3;
    const types = wantedDep ? ['ville'] : options.types || ['ville', 'departement', 'region'];
    const res = [];
    const score = n => { if (n === q) return 0; if (shortExact) return -1; if (n.startsWith(q)) return 1; if (n.split(' ').some(w => w.startsWith(q))) return 2; if (n.includes(q)) return 3; return -1; };
    if (types.includes('region')) for (const [code, nom] of Object.entries(REGIONS)) { const s = score(norm(nom)); if (s >= 0 && !numero) res.push({ type: 'region', code, libelle: nom, detail: 'région', s: s + 0.2 }); }
    if (types.includes('departement')) for (const d of Object.values(DEPARTEMENTS)) {
      const s = numero ? (d.code.toLowerCase() === String(texte).trim().toLowerCase().padStart(d.code.length === 3 ? 3 : 2, '0') ? 0 : -1) : score(norm(d.nom));
      if (s >= 0) res.push({ type: 'departement', code: d.code, libelle: d.nom + ' (' + d.code + ')', detail: 'département · ' + REGIONS[d.region], s: s + 0.1 });
    }
    if (types.includes('ville') && !numero) for (const v of (wantedDep ? (indexVilles.get(normCommune(qualified[1])) || []) : VILLES.concat(options.villes || []))) {
      if (wantedDep && v.dep !== wantedDep) continue;
      const alias = aliasCommune(v.nom, v.dep);
      // A merged commune may retain its own name (e.g. Annecy): hide only obsolete names.
      if (alias && !v.codeInsee && (normCommune(alias.actuel) !== normCommune(v.nom) || String(alias.parentDep) !== String(v.dep))) continue;
      const pays = v.pays || /^frontaliere_([A-Z]{2})$/i.exec(v.source || '')?.[1]?.toUpperCase() || null;
      const s = score(normCommune(v.nom)); if (s >= 0) res.push({ type: 'ville', nom: v.nom, dep: v.dep, pays, codeInsee: v.codeInsee || null, lat: v.lat, lng: v.lng, libelle: v.nom + ((pays || v.dep) ? ' (' + (pays || v.dep) + ')' : ''), detail: 'ville' + (pays ? ' · ' + pays : v.dep && DEPARTEMENTS[v.dep] ? ' · ' + DEPARTEMENTS[v.dep].nom : ''), s: s + 0.3 });
    }
    if (types.includes('ville') && !numero && !wantedDep) for (const [pays, index] of indexEurope) {
      const ids = new Set();
      for (const [key, entries] of index) {
        const rank = score(key); if (rank < 0) continue;
        for (const v of entries) {
          if (ids.has(v.id)) continue;
          ids.add(v.id);
          res.push({type:'ville', nom:v.nom, dep:'', pays, geonamesId:v.id, lat:v.lat, lng:v.lng, libelle:v.nom+' ('+pays+')', detail:'ville · '+pays, s:rank+0.3});
        }
      }
    }
    res.sort((a, b) => a.s - b.s || a.libelle.localeCompare(b.libelle, 'fr'));
    const vus = new Set(); const out = [];
    for (const r of res) { const k = r.type + '|' + r.libelle; if (vus.has(k)) continue; vus.add(k); delete r.s; out.push(r); if (out.length >= max) break; }
    return out;
  }

  // zone : { type:'ville', nom, dep, lat, lng } | { type:'departement', code } | { type:'region', code } ; cote : 'depart' | 'arrivee' | 'tous'
  // rayonKm (villes) : 0 = ville exacte ; sinon distance estimée autour de la ville (si coordonnées connues).
  function correspondCote(m, zone, cote, rayonKm) {
    const c = cote === 'depart' ? 'origin' : 'destination', pre = cote === 'depart' ? 'from' : 'to';
    if (zone.type === 'departement') return departementMission(m, c) === zone.code;
    if (zone.type === 'region') { const d = departementMission(m, c); return !!(d && DEPARTEMENTS[d]?.region === zone.code); }
    if (zone.type === 'ville') {
      const raw = m[pre + '_city'] || (m[c] && m[c].city);
      if (zone.pays) {
        if (paysMission(m, c) !== zone.pays) return false;
        const v = trouverVilleEurope(raw, zone.pays);
        if (zone.geonamesId && v) return String(zone.geonamesId) === String(v.id);
        return norm(raw) === norm(zone.nom) && !zone.geonamesId;
      }
      const paysM = paysMission(m,c);
      if (paysM && paysM !== 'FR' && zone.dep && DEPARTEMENTS[zone.dep]) return false;
      const depM = departementMission(m, c);
      const alias = aliasCommune(raw, depM);
      if (alias && norm(alias.actuel) === norm(zone.nom) && (!zone.dep || zone.dep === alias.parentDep)) return true;
      if (zone.codeInsee && alias) return String(zone.codeInsee) === String(alias.parentCode);
      const commune = trouverVille(raw, depM);
      if (zone.codeInsee && commune?.codeInsee && rayonKm <= 0) return String(zone.codeInsee) === commune.codeInsee;
      const nomM = norm(raw);
      if (nomM && nomM === norm(zone.nom)) { const d = departementMission(m, c); if (!zone.dep || !d || d === zone.dep) return true; }
      // V246 (demande de Laurent) : une ville non répertoriée ou sans point GPS précis ne doit pas disparaître silencieusement
      // du filtre « Ville + rayon » — on la garde (comme le fait déjà le filtre « distance depuis ma position »), le badge
      // de précision (mentionGps) indiquant ensuite qu'elle est approximative ou inconnue.
      if (rayonKm > 0 && zone.lat != null) { const p = coordonnees(m, c); if (!p || p.precision === 'departement') return true; return routeKm(zone, p) <= rayonKm; }
      return false;
    }
    return false;
  }
  function correspond(m, zone, cote, rayonKm) {
    if (cote === 'depart' || cote === 'arrivee') return correspondCote(m, zone, cote, rayonKm);
    return correspondCote(m, zone, 'depart', rayonKm) || correspondCote(m, zone, 'arrivee', rayonKm);
  }
  // Plusieurs zones : une mission est gardée si elle correspond à AU MOINS une zone de départ (s'il y en a)
  // ET à au moins une zone d'arrivée (s'il y en a) ET à au moins une zone « départ ou arrivée » (s'il y en a).
  function filtrer(missions, zones, rayonKm) {
    if (!zones || !zones.length) return missions.slice();
    const groupes = ['depart', 'arrivee', 'tous'].map(c => zones.filter(z => (z.cote || 'tous') === c)).map((l, i) => [['depart', 'arrivee', 'tous'][i], l]).filter(([, l]) => l.length);
    return missions.filter(m => groupes.every(([c, l]) => l.some(z => correspond(m, z, c, rayonKm || 0))));
  }
  function libelleZone(z) {
    if (z.type === 'departement') return DEPARTEMENTS[z.code] ? DEPARTEMENTS[z.code].nom + ' (' + z.code + ')' : z.code;
    if (z.type === 'region') return REGIONS[z.code] || z.code;
    return z.nom + ((z.pays || z.dep) ? ' (' + (z.pays || z.dep) + ')' : '');
  }
  // Départ la veille : distance à vol d'oiseau à 130 km/h de moyenne, plus une heure d'accès — en dessous de ce
  // temps aucun transport ne peut arriver. Renvoie les champs à ajouter à la recherche « Aller », sinon rien.
  function departVeille(de, a, limiteIso, margeMinutes = 0) {
    const limite = Date.parse(limiteIso || ''), lat = p => Number(p?.lat), lng = p => Number(p?.lng ?? p?.lon);
    if (!Number.isFinite(limite) || ![lat(de), lng(de), lat(a), lng(a)].every(Number.isFinite)) return {};
    const heureParis = t => Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(new Date(t)).map(x => [x.type, x.value]));
    const h = heureParis(limite), disponible = Number(h.hour) * 60 + Number(h.minute) - (margeMinutes || 0) - 300;
    const necessaire = volOiseauKm({lat:lat(de), lng:lng(de)}, {lat:lat(a), lng:lng(a)}) / 130 * 60 + 60;
    if (!(necessaire > disponible)) return {};
    // La veille à 05:00, heure de Paris.
    const midi = Date.parse(`${h.year}-${h.month}-${h.day}T12:00:00Z`) - 86400000;
    const v = heureParis(midi), depart = midi - (Number(v.hour) * 60 + Number(v.minute) - 300) * 60000;
    return { earliestDeparture: new Date(depart).toISOString(), multiDay: true, maxEarlyArrivalMinutes: 1800, siteCloseMinutes: undefined };
  }
  // 28/12/2026 (Laurent : « pourquoi 9 h alors que la prise en charge commence à 8 h ») : horaires publiés du site
  // (ex. ["08:00-12:00","14:00-18:00"]) pour le jour demandé ; rien n'est supposé quand ils manquent.
  function creneauSite(horaires, iso, cote = 'depart') {
    const t = Date.parse(iso || ''); if (!Number.isFinite(t)) return null;
    const jour = new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', timeZone: 'Europe/Paris' });
    const plages = horaires?.[cote]?.jours?.[jour];
    if (!Array.isArray(plages)) return null;
    const lues = plages.map(p => /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(String(p).trim())).filter(Boolean);
    if (!lues.length) return null;
    const ouvre = Math.min(...lues.map(x => +x[1] * 60 + +x[2])), ferme = Math.max(...lues.map(x => +x[3] * 60 + +x[4]));
    return ferme > ouvre ? { ouvre, ferme } : null;
  }
  const api = { chargerCodesPostauxFrance, creneauSite, departVeille, avecMemo, chargerAdressesHomonymes, communeMissionAmbigue, paysMissionIncertain, alerteVilleIncertaine, chargerPaysEuropeMission, verifierGpsEurope, chargerCodesPostauxEurope, verifierCodePostalEurope, chargerCommunesEurope, trouverVilleEurope, paysMission, chargerAliasesCommunes, aliasCommune, POINTS, adresseDe, cleAdresse, cleVille, chercherVille, centreCommune, chercherPoint, REGIONS, DEPARTEMENTS, VILLES, norm, codeDepartement, departementDuCodePostal, trouverVille, departementMission, coordonnees, estSecteurFranceGeneve, volOiseauKm, routeKm, COEF_ROUTE, villesDesMissions, suggestions, correspond, filtrer, libelleZone, chargerVillesFrontalieres, chargerCommunesFrance, distanceLevenshtein, texteProche };
  root.CPGeo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
