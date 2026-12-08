// Recommandations : moyennes des derniers jours complets, comparées à l'objectif et aux apports de référence.
// Ton bienveillant : on signale, on propose des aliments que tu manges déjà, on ne juge pas.
import { tous, un } from './db.js';
import { dateIso } from './util.js';
import { JOUR_COMPTE } from './nutrition.js';

export const JOURS_MINI = 3;
const FENETRE = 14;

function joursComplets(aujourdhui) {
  const fin = new Date(aujourdhui + 'T12:00:00'); fin.setDate(fin.getDate() - 1);
  const debut = new Date(fin); debut.setDate(debut.getDate() - (FENETRE - 1));
  // Un jour compte s'il a au moins 2 repas saisis et 800 kcal (sinon il est probablement incomplet)
  return tous(`SELECT j.date, SUM(a.kcal * j.grammes / 100) AS kcal, SUM(a.proteines * j.grammes / 100) AS prot,
      SUM(a.glucides * j.grammes / 100) AS gluc, SUM(a.lipides * j.grammes / 100) AS lip,
      SUM(COALESCE(a.sucres, 0) * j.grammes / 100) AS sucres, SUM(COALESCE(a.fibres, 0) * j.grammes / 100) AS fibres,
      SUM(COALESCE(a.sel, 0) * j.grammes / 100) AS sel, SUM(a.plaisir) AS plaisir,
      COUNT(DISTINCT CASE WHEN j.repas <> 'beuverie' THEN j.repas END) AS nrepas
    FROM journal j JOIN aliment a ON a.id = j.aliment_id
    LEFT JOIN journee_repas jr ON jr.date = j.date AND jr.repas = j.repas
    WHERE j.date BETWEEN ? AND ? AND COALESCE(jr.actif, 1) = 1 AND ${JOUR_COMPTE}
    GROUP BY j.date
    HAVING COUNT(DISTINCT CASE WHEN j.repas <> 'beuverie' THEN j.repas END) >= 2 AND SUM(a.kcal * j.grammes / 100) >= 800`, [dateIso(debut), dateIso(fin)]);
}

const moyenne = (jours, c) => jours.reduce((s, j) => s + (j[c] || 0), 0) / jours.length;

// Familles où piocher des idées : on ne conseille pas du beurre pour la vitamine A ni des lardons pour les protéines
const FAMILLES_SAINES = ['Fruits', 'Légumes', 'Légumineuses', 'Féculents', 'Oléagineux', 'Poissons & œufs', 'Laitages', 'Viandes', 'Pains', 'Fromages'];
const FAMILLES = {
  proteines: ['Viandes', 'Poissons & œufs', 'Laitages', 'Légumineuses', 'Fromages'],
  omega3: ['Oléagineux', 'Poissons & œufs', 'Matières grasses'],
  fibres: ['Fruits', 'Légumes', 'Légumineuses', 'Féculents', 'Pains', 'Oléagineux'],
};
// Part minimale de l'énergie apportée par le nutriment (protéines : au moins 30 % des calories)
const DENSITE = { proteines: 0.3 * 25 };   // g pour 100 kcal

function familles(code) {
  return FAMILLES[code] ?? FAMILLES_SAINES.filter(f => f !== 'Fromages');
}

// Aliments que tu manges souvent, classés par richesse dans le nutriment pour 100 kcal
function favorisRiches(code, seuil, dates) {
  if (!dates.length) return [];
  const fams = familles(code);
  return tous(`SELECT COALESCE(a.nom_court, a.nom) AS nom, COUNT(*) AS n
    FROM journal j JOIN aliment a ON a.id = j.aliment_id
    JOIN aliment_nutriment an ON an.aliment_id = a.id JOIN nutriment nu ON nu.id = an.nutriment_id AND nu.code = ?
    WHERE j.date >= ? AND ${JOUR_COMPTE} AND an.valeur >= ? AND an.valeur * 100 / MAX(a.kcal, 20) >= ?
      AND (a.famille IN (${fams.map(() => '?').join(',')}) OR a.source IN ('off', 'perso'))
    GROUP BY a.id HAVING COUNT(*) >= 2 ORDER BY an.valeur / MAX(a.kcal, 20) DESC LIMIT 3`, [code, dates[0], seuil, DENSITE[code] ?? 0, ...fams]).map(x => x.nom);
}
// À défaut, des aliments du catalogue (de saison en priorité)
function catalogueRiches(code, n = 3) {
  const bitMois = 1 << new Date().getMonth();
  const fams = familles(code);
  return tous(`SELECT a.nom_court AS nom FROM aliment a
    JOIN aliment_nutriment an ON an.aliment_id = a.id JOIN nutriment nu ON nu.id = an.nutriment_id AND nu.code = ?
    WHERE a.visible = 1 AND a.source = 'ciqual' AND a.famille IN (${fams.map(() => '?').join(',')})
      AND a.nom_court NOT IN ('Persil', 'Basilic', 'Ail', 'Échalote')
    ORDER BY ((a.saison & ?) <> 0 OR a.saison = 0) DESC, an.valeur / MAX(a.kcal, 20) DESC LIMIT ?`, [code, ...fams, bitMois, n]).map(x => x.nom);
}
function idees(code, seuil, dates) {
  const fav = favorisRiches(code, seuil, dates);
  return fav.length >= 2 ? { titre: 'Tu en manges déjà', aliments: fav } : { titre: 'Idées', aliments: [...new Set([...fav, ...catalogueRiches(code)])].slice(0, 3) };
}

function principauxContributeurs(col, dates) {
  return tous(`SELECT COALESCE(a.nom_court, a.nom) AS nom, SUM(a.${col} * j.grammes / 100) AS total
    FROM journal j JOIN aliment a ON a.id = j.aliment_id WHERE j.date IN (${dates.map(() => '?').join(',')})
    GROUP BY a.id ORDER BY total DESC LIMIT 3`, dates).map(x => x.nom);
}

// objectifDe(date) : objectif de chaque jour (il varie avec les activités saisies)
export function recommandations(aujourdhui, objectifDe) {
  const jours = joursComplets(aujourdhui);
  if (jours.length < JOURS_MINI) return { assez: false, nbJours: jours.length, liste: [] };
  const dates = jours.map(j => j.date).sort();
  const objs = dates.map(objectifDe).filter(Boolean);
  const objectifs = objs.length ? Object.fromEntries(['objectif', 'prot', 'gluc', 'lip'].map(c => [c, Math.round(objs.reduce((s, o) => s + o[c], 0) / objs.length)])) : null;
  const m = c => moyenne(jours, c);
  const liste = [];
  const pct = (v, cible) => Math.round(v / cible * 100);

  if (objectifs) {
    const kcal = m('kcal');
    if (kcal < objectifs.objectif * 0.8) liste.push({ niveau: 2, titre: 'Tu manges nettement sous ton objectif',
      texte: `${Math.round(kcal)} kcal par jour en moyenne pour ${objectifs.objectif} visées. Un écart trop grand fatigue et finit souvent en fringales : un vrai goûter ou une portion de féculents en plus, c'est permis.` });
    else if (kcal > objectifs.objectif * 1.1) liste.push({ niveau: 1, titre: 'Un peu au-dessus de ton objectif',
      texte: `${Math.round(kcal)} kcal par jour en moyenne pour ${objectifs.objectif} visées (${pct(kcal, objectifs.objectif)} %). Ce qui pèse le plus ces derniers jours :`, aliments: principauxContributeurs('kcal', dates), titreAliments: 'Gros contributeurs', reduire: true });

    const prot = m('prot');
    if (prot < objectifs.prot * 0.85) liste.push({ niveau: 2, titre: 'Protéines un peu justes',
      texte: `${Math.round(prot)} g par jour en moyenne pour ${objectifs.prot} g visés (${pct(prot, objectifs.prot)} %). Utile pour garder ton muscle pendant la perte de poids.`, ...versAliments(idees('proteines', 10, dates)) });
    const lip = m('lip');
    if (lip > objectifs.lip * 1.15) liste.push({ niveau: 1, titre: 'Lipides au-dessus de la cible',
      texte: `${Math.round(lip)} g par jour pour ${objectifs.lip} g visés (${pct(lip, objectifs.lip)} %). Les plus gros apports ces derniers jours :`, aliments: principauxContributeurs('lipides', dates), titreAliments: 'À doser', reduire: true });
    else if (lip < objectifs.lip * 0.65) liste.push({ niveau: 1, titre: 'Lipides plutôt bas',
      texte: `${Math.round(lip)} g par jour pour ${objectifs.lip} g visés. Les bonnes graisses restent nécessaires (hormones, vitamines A, D, E).`, ...versAliments(idees('omega3', 0.5, dates)) });
    const gluc = m('gluc');
    if (gluc > objectifs.gluc * 1.15) liste.push({ niveau: 1, titre: 'Glucides au-dessus de la cible',
      texte: `${Math.round(gluc)} g par jour pour ${objectifs.gluc} g visés (${pct(gluc, objectifs.gluc)} %).`, aliments: principauxContributeurs('glucides', dates), titreAliments: 'Les plus gros apports', reduire: true });
  }

  const fibres = m('fibres');
  if (fibres < 25) liste.push({ niveau: 1, titre: 'Pas assez de fibres',
    texte: `${Math.round(fibres)} g par jour, l'Anses conseille au moins 30 g. Elles calent et aident la digestion.`, ...versAliments(idees('fibres', 4, dates)) });

  const plaisir = m('plaisir');
  const sucres = m('sucres');
  if (plaisir >= 1.5 || sucres > 100) liste.push({ niveau: 1, titre: 'Les touches sucrées',
    texte: `${(Math.round(plaisir * 10) / 10).toString().replace('.', ',')} par jour en moyenne, ${Math.round(sucres)} g de sucres au total. Pas besoin de les supprimer : remplacer une sur deux par un yaourt nature et une cuillère de miel suffit déjà.` });

  const sel = m('sel');
  if (sel > 8) liste.push({ niveau: 1, titre: 'Sel élevé',
    texte: `${(Math.round(sel * 10) / 10).toString().replace('.', ',')} g par jour en moyenne (repère : 6 g). Les plus gros apports :`, aliments: principauxContributeurs('sel', dates), titreAliments: 'À surveiller', reduire: true });

  // Alcool sur 7 jours, même quand la beuverie est décochée
  const d7 = new Date(aujourdhui + 'T12:00:00'); d7.setDate(d7.getDate() - 7);
  const alcool = un(`SELECT COALESCE(SUM(a.alcool * j.grammes / 100), 0) AS g, COUNT(DISTINCT CASE WHEN a.alcool > 0 THEN j.date END) AS jours
    FROM journal j JOIN aliment a ON a.id = j.aliment_id WHERE j.date > ? AND j.date <= ? AND ${JOUR_COMPTE}`, [dateIso(d7), aujourdhui]);
  const verres = alcool.g / 10;
  if (verres > 10 || alcool.jours >= 5) liste.push({ niveau: 2, titre: 'Alcool sur 7 jours',
    texte: `Environ ${Math.round(verres)} verres standard sur ${alcool.jours} jour${alcool.jours > 1 ? 's' : ''}. Repères de Santé publique France : 10 verres maximum par semaine, 2 par jour, et des jours sans.` });

  // Micronutriments : les plus loin des apports de référence
  const micros = tous(`SELECT n.code, n.nom, n.ar, SUM(an.valeur * j.grammes / 100) / ? AS moy
    FROM journal j JOIN aliment_nutriment an ON an.aliment_id = j.aliment_id JOIN nutriment n ON n.id = an.nutriment_id
    WHERE j.date IN (${dates.map(() => '?').join(',')}) AND n.ar IS NOT NULL
    GROUP BY n.id`, [jours.length, ...dates])
    .map(x => ({ ...x, pct: Math.round(x.moy / x.ar * 100) }))
    .filter(x => x.pct < 50 && x.code !== 'vit_d')
    .sort((a, b) => a.pct - b.pct).slice(0, 2);
  for (const x of micros) {
    liste.push({ niveau: 0, titre: `${x.nom} : ${x.pct} % des apports conseillés`, texte: '', ...versAliments(idees(x.code, x.ar * 0.15, dates)) });
  }

  liste.sort((a, b) => b.niveau - a.niveau);
  return { assez: true, nbJours: jours.length, liste };
}

function versAliments({ titre, aliments }) {
  return { aliments, titreAliments: titre };
}
