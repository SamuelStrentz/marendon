// Requêtes : recherche d'aliments, journal, totaux et micronutriments.
import { tous, un, executer, dernierId } from './db.js';
import { normaliser, dateIso } from './util.js';

export const REPAS = [
  { cle: 'petit_dej', nom: 'Petit-déjeuner', ico: '<svg viewBox="0 0 24 24"><path d="M3 17h18M6 17a6 6 0 0 1 12 0M12 4v3M4.6 9.6l2 1.4M19.4 9.6l-2 1.4"/></svg>' },
  { cle: 'dejeuner', nom: 'Déjeuner', ico: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>' },
  { cle: 'diner', nom: 'Dîner', ico: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>' },
  { cle: 'extra', nom: 'Extra', ico: '<svg viewBox="0 0 24 24"><path d="M12 7c-1-2.5-4.5-3-6-.5S5 13 7.5 17s3.5 3.5 4.5 3.5 2-.5 4.5-3.5 3-8 1.5-10.5S13 4.5 12 7z"/><path d="M12 7c0-2 1-3.5 3-4"/></svg>' },
  { cle: 'beuverie', nom: 'Beuverie', ico: '<svg viewBox="0 0 24 24"><path d="M7 3h10l-1 7a4 4 0 0 1-8 0L7 3zM12 14v6M8.5 21h7"/></svg>' },
];

const MACROS = ['kcal', 'proteines', 'glucides', 'sucres', 'lipides', 'ags', 'fibres', 'sel', 'alcool'];
const sommeMacros = MACROS.map(c => `COALESCE(SUM(a.${c} * j.grammes / 100), 0) AS ${c}`).join(', ');

// ---------- Journal ----------
export function itemsRepas(date, repas) {
  return tous(`SELECT j.id, j.grammes, j.libelle_portion, a.id AS aliment_id, a.nom, a.nom_court, a.source, a.marque, a.par_portion, a.alcool * j.grammes / 100 AS alcool,
      a.kcal * j.grammes / 100 AS kcal, a.proteines * j.grammes / 100 AS proteines,
      a.glucides * j.grammes / 100 AS glucides, a.lipides * j.grammes / 100 AS lipides
    FROM journal j JOIN aliment a ON a.id = j.aliment_id
    WHERE j.date = ? AND j.repas = ? ORDER BY j.id`, [date, repas]);
}

export function totauxRepas(date) {
  const lignes = tous(`SELECT j.repas, COUNT(*) AS n, ${sommeMacros}
    FROM journal j JOIN aliment a ON a.id = j.aliment_id WHERE j.date = ? GROUP BY j.repas`, [date]);
  const parRepas = Object.fromEntries(lignes.map(l => [l.repas, l]));
  const actifs = etatsRepas(date);
  const jour = Object.fromEntries(MACROS.map(c => [c, 0]));
  for (const l of lignes) if (actifs[l.repas]) for (const c of MACROS) jour[c] += l[c];
  return { parRepas, actifs, jour };
}

export function totalRepas(date, repas) {
  return un(`SELECT COUNT(*) AS n, ${sommeMacros} FROM journal j JOIN aliment a ON a.id = j.aliment_id
    WHERE j.date = ? AND j.repas = ?`, [date, repas]);
}

export function etatsRepas(date) {
  const etats = Object.fromEntries(REPAS.map(r => [r.cle, true]));
  for (const l of tous('SELECT repas, actif FROM journee_repas WHERE date = ?', [date])) etats[l.repas] = !!l.actif;
  return etats;
}
export function basculerRepas(date, repas, actif) {
  executer(`INSERT INTO journee_repas(date, repas, actif) VALUES (?, ?, ?)
    ON CONFLICT(date, repas) DO UPDATE SET actif = excluded.actif`, [date, repas, actif ? 1 : 0]);
}

// Journée entière mise de côté (repas dehors impossibles à chiffrer) : exclue des stats et des recommandations
export const JOUR_COMPTE = "j.date NOT IN (SELECT date FROM journee_repas WHERE repas = 'journee' AND actif = 0)";
export function journeeComptee(date) {
  return (un("SELECT actif FROM journee_repas WHERE date = ? AND repas = 'journee'", [date])?.actif ?? 1) === 1;
}
export function basculerJournee(date, compter) { basculerRepas(date, 'journee', compter); }

// Pas du jour (gardés avec les mesures du jour)
export function pasDuJour(date) {
  return un("SELECT valeur FROM mesure WHERE date = ? AND cle = 'pas'", [date])?.valeur ?? null;
}
export function enregistrerPas(date, pas) {
  executer("DELETE FROM mesure WHERE date = ? AND cle = 'pas'", [date]);
  if (pas > 0) executer("INSERT INTO mesure(date, cle, valeur) VALUES (?, 'pas', ?)", [date, Math.round(pas)]);
}

export function ajouter(date, repas, alimentId, grammes, libelle = null) {
  executer('INSERT INTO journal(date, repas, aliment_id, grammes, libelle_portion, ajout) VALUES (?, ?, ?, ?, ?, ?)',
    [date, repas, alimentId, grammes, libelle, new Date().toISOString()]);
}
export function modifier(id, grammes, libelle = null) {
  executer('UPDATE journal SET grammes = ?, libelle_portion = ? WHERE id = ?', [grammes, libelle, id]);
}
export function supprimer(id) {
  executer('DELETE FROM journal WHERE id = ?', [id]);
}

// ---------- Micronutriments ----------
// repas = null → toute la journée (repas actifs seulement)
export function micros(date, repas = null) {
  let filtre = 'j.date = ?';
  const params = [date];
  if (repas) { filtre += ' AND j.repas = ?'; params.push(repas); }
  else {
    const actifs = Object.entries(etatsRepas(date)).filter(([, v]) => v).map(([k]) => k);
    if (!actifs.length) return { lignes: [], nItems: 0, nScannes: 0 };
    filtre += ` AND j.repas IN (${actifs.map(() => '?').join(',')})`;
    params.push(...actifs);
  }
  const { nItems, nScannes } = un(`SELECT COUNT(*) AS nItems, COALESCE(SUM(a.source = 'off'), 0) AS nScannes
    FROM journal j JOIN aliment a ON a.id = j.aliment_id WHERE ${filtre}`, params);
  const lignes = tous(`SELECT n.code, n.nom, n.unite, n.ar, n.categorie, n.sens, n.mini, n.maxi, n.echelle,
      SUM(an.valeur * j.grammes / 100) AS total, COUNT(DISTINCT j.id) AS couverts
    FROM journal j
    JOIN aliment_nutriment an ON an.aliment_id = j.aliment_id
    JOIN nutriment n ON n.id = an.nutriment_id
    WHERE ${filtre} AND n.categorie IN ('mineral', 'vitamine') OR (${filtre} AND n.code IN ('fibres', 'sucres', 'ags', 'sel', 'cholesterol', 'omega3', 'retinol'))
    GROUP BY n.id ORDER BY n.ordre`, [...params, ...params]);
  return { lignes, nItems, nScannes };
}

// ---------- Recherche ----------
// Recherche en deux temps : le catalogue (simplifié, tes aliments, Burger King…), puis le reste de la table Ciqual
export function rechercher(texte, exclure = 0) {
  const mots = normaliser(texte).split(/\s+/).filter(m => m.length > 0);
  if (!mots.length) return { principaux: [], ciqual: [] };
  const bitMois = 1 << new Date().getMonth();
  const conds = mots.map(() => 'nom_recherche LIKE ?').join(' AND ');
  const params = mots.map(m => `%${m}%`);
  const principaux = tous(`SELECT id, nom, nom_court, kcal, saison, source, marque, famille, groupe, par_portion
    FROM aliment
    WHERE kcal IS NOT NULL AND id <> ? AND visible = 1 AND ${conds}
    ORDER BY favori DESC, (source = 'recette') DESC, (source = 'off') DESC, (nom_court IS NOT NULL) DESC,
      (instr(nom_recherche, ?) = 1) DESC, ((saison & ?) <> 0) DESC,
      length(COALESCE(nom_court, nom)) LIMIT 40`,
    [exclure, ...params, mots[0], bitMois]);
  const ciqual = tous(`SELECT id, nom, nom_court, kcal, saison, source, marque, famille, par_portion
    FROM aliment
    WHERE kcal IS NOT NULL AND visible = 0 AND source = 'ciqual' AND ${conds}
    ORDER BY (instr(nom_recherche, ?) = 1) DESC, length(nom) LIMIT 40`,
    [...params, mots[0]]);
  return { principaux, ciqual };
}

export function recents(repas) {
  return tous(`SELECT a.id, COALESCE(a.nom_court, a.nom) AS nom, a.kcal,
      (SELECT grammes FROM journal j2 WHERE j2.aliment_id = a.id AND j2.repas = ? ORDER BY j2.id DESC LIMIT 1) AS grammes,
      (SELECT libelle_portion FROM journal j2 WHERE j2.aliment_id = a.id AND j2.repas = ? ORDER BY j2.id DESC LIMIT 1) AS libelle
    FROM journal j JOIN aliment a ON a.id = j.aliment_id
    WHERE j.repas = ? GROUP BY a.id ORDER BY MAX(j.id) DESC LIMIT 12`, [repas, repas, repas]);
}

export function aliment(id) {
  return un('SELECT * FROM aliment WHERE id = ?', [id]);
}
export function portions(id) {
  return tous('SELECT libelle, grammes FROM portion WHERE aliment_id = ? ORDER BY ordre', [id]);
}
export function suggestions(repas) {
  return tous(`SELECT s.aliment_id, s.nom, s.categorie, s.libelle, s.grammes, a.kcal
    FROM suggestion s JOIN aliment a ON a.id = s.aliment_id WHERE s.repas = ? ORDER BY s.ordre`, [repas]);
}
export function deSaison(saison) {
  return !!(saison & (1 << new Date().getMonth()));
}

// ---------- Open Food Facts ----------
// unités OFF : les _100g sont en g → conversion vers l'unité du nutriment
const OFF = {
  kcal: ['energy-kcal_100g', 1], proteines: ['proteins_100g', 1], glucides: ['carbohydrates_100g', 1],
  sucres: ['sugars_100g', 1], lipides: ['fat_100g', 1], ags: ['saturated-fat_100g', 1], fibres: ['fiber_100g', 1],
  sel: ['salt_100g', 1], alcool: ['alcohol_100g', 0.789], amidon: ['starch_100g', 1],
  sodium: ['sodium_100g', 1000], calcium: ['calcium_100g', 1000], fer: ['iron_100g', 1000],
  magnesium: ['magnesium_100g', 1000], potassium: ['potassium_100g', 1000], phosphore: ['phosphorus_100g', 1000],
  zinc: ['zinc_100g', 1000], vit_c: ['vitamin-c_100g', 1000], vit_d: ['vitamin-d_100g', 1e6], vit_a: ['vitamin-a_100g', 1e6],
  vit_b1: ['vitamin-b1_100g', 1000], vit_b2: ['vitamin-b2_100g', 1000], vit_b6: ['vitamin-b6_100g', 1000],
  vit_b9: ['vitamin-b9_100g', 1e6], vit_b12: ['vitamin-b12_100g', 1e6], iode: ['iodine_100g', 1e6],
};

export function alimentParCode(ean) {
  // produit Open Food Facts, ou fiche créée à la main après un scan inconnu
  return un("SELECT * FROM aliment WHERE source IN ('off', 'perso') AND code_source = ? ORDER BY source = 'off' DESC, visible DESC LIMIT 1", [ean]);
}

export async function importerOff(ean) {
  const champs = 'product_name,product_name_fr,brands,nutriments,serving_quantity,quantity';
  const rep = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(ean)}.json?fields=${champs}`);
  if (!rep.ok && rep.status !== 404) throw new Error('Open Food Facts ne répond pas');
  const data = await rep.json();
  if (data.status !== 1 || !data.product) return null;
  const p = data.product;
  const n = p.nutriments || {};
  const val = code => {
    const [cle, facteur] = OFF[code];
    let v = n[cle];
    if (code === 'kcal' && v == null && n['energy_100g'] != null) v = n['energy_100g'] / 4.184;
    return v == null || v === '' || isNaN(v) ? null : Number(v) * facteur;
  };
  if (val('kcal') == null) return { incomplet: true, nom: p.product_name_fr || p.product_name, marque: (p.brands || '').split(',')[0].trim() || null };
  const nom = (p.product_name_fr || p.product_name || `Produit ${ean}`).trim();
  const marque = (p.brands || '').split(',')[0].trim() || null;
  const macros = ['kcal', 'proteines', 'glucides', 'sucres', 'lipides', 'ags', 'fibres', 'sel', 'alcool'];
  executer(`INSERT INTO aliment(nom, nom_court, nom_recherche, source, code_source, marque, famille, visible, ${macros.join(',')}, date_maj)
    VALUES (?, ?, ?, 'off', ?, ?, 'Produits scannés', 1, ${macros.map(() => '?').join(',')}, ?)`,
    [nom, nom, normaliser(`${nom} ${marque ?? ''}`), ean, marque, ...macros.map(c => val(c) ?? (c === 'alcool' ? 0 : null)), dateIso(new Date())]);
  const id = dernierId();
  for (const code of Object.keys(OFF)) {
    const v = val(code);
    if (v == null) continue;
    executer(`INSERT INTO aliment_nutriment(aliment_id, nutriment_id, valeur)
      SELECT ?, id, ? FROM nutriment WHERE code = ?`, [id, v, code]);
  }
  const portion = Number(p.serving_quantity);
  if (portion > 0) executer('INSERT INTO portion(aliment_id, libelle, grammes, ordre) VALUES (?, ?, ?, 0)', [id, '1 portion', portion]);
  return aliment(id);
}

// ---------- Recettes ----------
export function listeRecettes() {
  return tous(`SELECT a.id, a.nom, a.kcal, a.proteines, a.glucides, a.lipides, r.portions,
      COALESCE(NULLIF(r.poids_cuit, 0), r.poids_cru) AS base,
      (SELECT COUNT(*) FROM recette_ingredient ri WHERE ri.recette_id = a.id) AS n
    FROM recette r JOIN aliment a ON a.id = r.aliment_id WHERE a.visible = 1 ORDER BY r.maj DESC`);
}

export function lireRecette(id) {
  const r = un(`SELECT a.id, a.nom, r.portions, r.poids_cuit FROM recette r JOIN aliment a ON a.id = r.aliment_id WHERE a.id = ?`, [id]);
  if (!r) return null;
  r.ingredients = tous(`SELECT ri.aliment_id AS alimentId, ri.grammes, COALESCE(a.nom_court, a.nom) AS nom, a.par_portion,
      a.kcal, a.proteines, a.glucides, a.lipides
    FROM recette_ingredient ri JOIN aliment a ON a.id = ri.aliment_id WHERE ri.recette_id = ? ORDER BY ri.ordre`, [id]);
  return r;
}

const MACROS_RECETTE = ['kcal', 'proteines', 'glucides', 'sucres', 'lipides', 'ags', 'fibres', 'sel', 'alcool'];

export function enregistrerRecette(r) {
  const poidsCru = r.ingredients.reduce((s, i) => s + i.grammes, 0);
  const base = r.poids_cuit > 0 ? r.poids_cuit : poidsCru;
  const maintenant = new Date().toISOString();
  let id = r.id;
  if (id) {
    executer('UPDATE aliment SET nom = ?, nom_court = ?, nom_recherche = ?, date_maj = ? WHERE id = ?',
      [r.nom, r.nom, normaliser(r.nom + ' recette'), maintenant.slice(0, 10), id]);
    executer('UPDATE recette SET portions = ?, poids_cuit = ?, poids_cru = ?, maj = ? WHERE aliment_id = ?',
      [r.portions, r.poids_cuit || null, poidsCru, maintenant, id]);
  } else {
    executer(`INSERT INTO aliment(nom, nom_court, nom_recherche, source, famille, visible, date_maj)
      VALUES (?, ?, ?, 'recette', 'Mes recettes', 1, ?)`, [r.nom, r.nom, normaliser(r.nom + ' recette'), maintenant.slice(0, 10)]);
    id = dernierId();
    executer('INSERT INTO recette(aliment_id, portions, poids_cuit, poids_cru, maj) VALUES (?, ?, ?, ?, ?)',
      [id, r.portions, r.poids_cuit || null, poidsCru, maintenant]);
  }
  executer('DELETE FROM recette_ingredient WHERE recette_id = ?', [id]);
  r.ingredients.forEach((i, k) => executer('INSERT INTO recette_ingredient(recette_id, aliment_id, grammes, ordre) VALUES (?, ?, ?, ?)', [id, i.alimentId, i.grammes, k]));

  // Valeurs pour 100 g du plat (cuit si pesé, sinon somme des ingrédients crus)
  executer(`UPDATE aliment SET ${MACROS_RECETTE.map(c => `${c} = (SELECT SUM(COALESCE(a.${c}, 0) * ri.grammes) / ? FROM recette_ingredient ri JOIN aliment a ON a.id = ri.aliment_id WHERE ri.recette_id = ?)`).join(', ')} WHERE id = ?`,
    [...MACROS_RECETTE.flatMap(() => [base, id]), id]);
  executer('DELETE FROM aliment_nutriment WHERE aliment_id = ?', [id]);
  executer(`INSERT INTO aliment_nutriment(aliment_id, nutriment_id, valeur)
    SELECT ?, an.nutriment_id, SUM(an.valeur * ri.grammes) / ?
    FROM recette_ingredient ri JOIN aliment_nutriment an ON an.aliment_id = ri.aliment_id
    WHERE ri.recette_id = ? GROUP BY an.nutriment_id`, [id, base, id]);

  // Portions proposées à la saisie
  executer('DELETE FROM portion WHERE aliment_id = ?', [id]);
  const p = base / r.portions;
  const portions = [['1 portion', p], ['½ portion', p / 2]];
  if (r.portions >= 2) portions.push(['2 portions', p * 2]);
  portions.push(['Plat entier', base]);
  portions.forEach(([lib, g], k) => executer('INSERT INTO portion(aliment_id, libelle, grammes, ordre) VALUES (?, ?, ?, ?)', [id, lib, Math.round(g), k]));
  return id;
}

export function supprimerRecette(id) {
  const utilise = un('SELECT COUNT(*) AS n FROM journal WHERE aliment_id = ?', [id]).n
    + un('SELECT COUNT(*) AS n FROM recette_ingredient WHERE aliment_id = ?', [id]).n;
  if (utilise) {
    // Déjà dans le journal : on la masque pour garder l'historique juste
    executer('UPDATE aliment SET visible = 0 WHERE id = ?', [id]);
    return;
  }
  for (const t of ['recette_ingredient WHERE recette_id', 'recette WHERE aliment_id', 'portion WHERE aliment_id', 'aliment_nutriment WHERE aliment_id', 'aliment WHERE id']) {
    executer(`DELETE FROM ${t} = ?`, [id]);
  }
}

// ---------- Activités ----------
export function activites(date) {
  return tous('SELECT * FROM activite WHERE date = ? ORDER BY id', [date]);
}
export function kcalActivites(date) {
  return un('SELECT COALESCE(SUM(kcal), 0) AS k FROM activite WHERE date = ?', [date]).k;
}
// Dès qu'une activité a été saisie dans les 14 jours précédents, on bascule en « vraies séances »
export function modeReel(date) {
  const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() - 14);
  return un('SELECT COUNT(*) AS n FROM activite WHERE date BETWEEN ? AND ?', [dateIso(d), date]).n > 0;
}
export function enregistrerActivite(a) {
  if (a.id) executer('UPDATE activite SET type = ?, duree_min = ?, distance_km = ?, kcal = ?, kcal_saisi = ? WHERE id = ?',
    [a.type, a.duree_min, a.distance_km, a.kcal, a.kcal_saisi, a.id]);
  else executer('INSERT INTO activite(date, type, duree_min, distance_km, kcal, kcal_saisi, ajout) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [a.date, a.type, a.duree_min, a.distance_km, a.kcal, a.kcal_saisi, new Date().toISOString()]);
}
export function supprimerActivite(id) {
  executer('DELETE FROM activite WHERE id = ?', [id]);
}

// Estimation : d'abord tes séances passées avec les calories de la montre, sinon la théorie
const MET = { course: 9.8, natation: 7 };          // Compendium des activités physiques
const ALLURE = { course: 10, natation: 2.5 };      // km/h par défaut si une seule donnée est connue
export function estimerActivite(type, duree, distance, poids, kcalKmProfil) {
  const hist = un(`SELECT COUNT(*) AS n, SUM(kcal) AS k, SUM(distance_km) AS km, SUM(duree_min) AS min,
      SUM(CASE WHEN distance_km > 0 THEN kcal END) AS k_km, SUM(CASE WHEN duree_min > 0 THEN kcal END) AS k_min
    FROM (SELECT * FROM activite WHERE type = ? AND kcal_saisi = 1 ORDER BY date DESC LIMIT 10)`, [type]);
  const allure = hist.km > 0 && hist.min > 0 ? hist.km / (hist.min / 60) : ALLURE[type];
  if (!(duree > 0) && distance > 0) duree = distance / allure * 60;
  if (!(distance > 0) && duree > 0) distance = duree / 60 * allure;
  if (!(duree > 0)) return null;
  if (hist.n && type === 'course' && hist.km > 0 && distance > 0) {
    const kKm = hist.k_km / hist.km;
    return { kcal: Math.round(distance * kKm), base: `Basé sur tes ${hist.n} dernière${hist.n > 1 ? 's' : ''} course${hist.n > 1 ? 's' : ''} (${Math.round(kKm)} kcal/km)` };
  }
  if (hist.n && hist.min > 0) {
    const kMin = hist.k_min / hist.min;
    return { kcal: Math.round(duree * kMin), base: `Basé sur tes ${hist.n} dernière${hist.n > 1 ? 's' : ''} séance${hist.n > 1 ? 's' : ''} (${(Math.round(kMin * 10) / 10).toString().replace('.', ',')} kcal/min)` };
  }
  if (type === 'course' && distance > 0 && kcalKmProfil > 0) {
    return { kcal: Math.round(distance * kcalKmProfil), base: `Estimation théorique (${Math.round(kcalKmProfil)} kcal/km selon ton profil)` };
  }
  if (!(poids > 0)) return null;
  return { kcal: Math.round(MET[type] * poids * duree / 60), base: `Estimation théorique (${type === 'course' ? 'course' : 'nage'} à allure modérée)` };
}

// ---------- Aliments perso ----------
const CHAMPS_PERSO = ['kcal', 'proteines', 'glucides', 'sucres', 'lipides', 'ags', 'fibres', 'sel'];
export function enregistrerAlimentPerso(f) {
  const vals = CHAMPS_PERSO.map(c => f[c] ?? null);
  let id = f.id;
  const recherche = normaliser(`${f.nom} ${f.marque ?? ''}`);
  if (id) {
    executer(`UPDATE aliment SET nom = ?, nom_court = ?, nom_recherche = ?, marque = ?, plaisir = ?, date_maj = ?, ${CHAMPS_PERSO.map(c => `${c} = ?`).join(', ')} WHERE id = ?`,
      [f.nom, f.nom, recherche, f.marque, f.plaisir ? 1 : 0, dateIso(new Date()), ...vals, id]);
  } else {
    // fiche créée après un scan inconnu : on garde le code-barres pour la reconnaître la fois suivante
    executer(`INSERT INTO aliment(nom, nom_court, nom_recherche, source, code_source, cle, marque, famille, visible, plaisir, date_maj, alcool, ${CHAMPS_PERSO.join(',')})
      VALUES (?, ?, ?, 'perso', ?, ?, ?, 'Mes aliments', 1, ?, ?, 0, ${CHAMPS_PERSO.map(() => '?').join(',')})`,
      [f.nom, f.nom, recherche, f.ean || null, f.ean ? 'ean:' + f.ean : null, f.marque, f.plaisir ? 1 : 0, dateIso(new Date()), ...vals]);
    id = dernierId();
  }
  executer('DELETE FROM aliment_nutriment WHERE aliment_id = ?', [id]);
  CHAMPS_PERSO.forEach(c => {
    if (f[c] != null) executer('INSERT INTO aliment_nutriment(aliment_id, nutriment_id, valeur) SELECT ?, id, ? FROM nutriment WHERE code = ?', [id, f[c], c]);
  });
  executer('DELETE FROM portion WHERE aliment_id = ?', [id]);
  if (f.portion_g > 0) executer('INSERT INTO portion(aliment_id, libelle, grammes, ordre) VALUES (?, ?, ?, 0)', [id, f.portion_lib || '1 portion', f.portion_g]);
  return id;
}
export function supprimerAlimentPerso(id) {
  const utilise = un('SELECT (SELECT COUNT(*) FROM journal WHERE aliment_id = ?) + (SELECT COUNT(*) FROM recette_ingredient WHERE aliment_id = ?) AS n', [id, id]).n;
  if (utilise) { executer('UPDATE aliment SET visible = 0 WHERE id = ?', [id]); return; }
  for (const t of ['portion', 'aliment_nutriment']) executer(`DELETE FROM ${t} WHERE aliment_id = ?`, [id]);
  executer('DELETE FROM aliment WHERE id = ?', [id]);
}

// ---------- Partage de recettes ----------
// Format autonome : chaque ingrédient Ciqual est désigné par son code, les autres embarquent leurs valeurs.
export const FORMAT_RECETTES = 'lo-marendon/recettes';   // identifiant historique, gardé pour la compatibilité des partages

function valeursAliment(id) {
  return Object.fromEntries(tous(`SELECT n.code, an.valeur FROM aliment_nutriment an JOIN nutriment n ON n.id = an.nutriment_id
    WHERE an.aliment_id = ?`, [id]).map(l => [l.code, Math.round(l.valeur * 10000) / 10000]));
}

export function exporterRecettes(ids) {
  const vues = new Set();
  const recettes = [];
  const ajouter = id => {
    if (vues.has(id)) return;
    vues.add(id);
    const r = lireRecette(id);
    if (!r) return;
    const ingredients = r.ingredients.map(i => {
      const a = aliment(i.alimentId);
      const ref = { source: a.source, nom: a.nom_court || a.nom };
      if (a.source === 'ciqual') ref.code = a.code_source;
      else if (a.source === 'recette') ajouter(a.id);          // la sous-recette part avec
      else {
        if (a.source === 'off' || a.source === 'bk') ref.code = a.code_source;
        if (a.par_portion) ref.par_portion = 1;
        ref.marque = a.marque;
        ref.plaisir = a.plaisir ? 1 : 0;
        ref.valeurs = valeursAliment(a.id);
        const p = portions(a.id)[0];
        if (p) ref.portion = { libelle: p.libelle, grammes: p.grammes };
      }
      return { grammes: i.grammes, aliment: ref };
    });
    recettes.push({ nom: r.nom, portions: r.portions, poids_cuit: r.poids_cuit || null, ingredients });
  };
  ids.forEach(ajouter);
  return { format: FORMAT_RECETTES, version: 1, exporte_le: new Date().toISOString(), recettes };
}

function creerAlimentImporte(ref) {
  const v = ref.valeurs || {};
  const macros = ['kcal', 'proteines', 'glucides', 'sucres', 'lipides', 'ags', 'fibres', 'sel', 'alcool'];
  executer(`INSERT INTO aliment(nom, nom_court, nom_recherche, source, code_source, marque, famille, visible, plaisir, par_portion, date_maj, ${macros.join(',')})
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ${macros.map(() => '?').join(',')})`,
    [ref.nom, ref.nom, normaliser(`${ref.nom} ${ref.marque ?? ''}`), ref.source, ref.code ?? null, ref.marque ?? null,
     ref.source === 'off' ? 'Produits scannés' : 'Mes aliments', ref.plaisir ? 1 : 0, ref.par_portion ? 1 : 0, dateIso(new Date()),
     ...macros.map(c => v[c] ?? (c === 'alcool' ? 0 : null))]);
  const id = dernierId();
  for (const [code, valeur] of Object.entries(v)) {
    if (typeof valeur === 'number' && isFinite(valeur)) executer('INSERT INTO aliment_nutriment(aliment_id, nutriment_id, valeur) SELECT ?, id, ? FROM nutriment WHERE code = ?', [id, valeur, code]);
  }
  if (ref.portion?.grammes > 0) executer('INSERT INTO portion(aliment_id, libelle, grammes, ordre) VALUES (?, ?, ?, 0)', [id, String(ref.portion.libelle || '1 portion'), ref.portion.grammes]);
  return id;
}

function nomLibre(nom) {
  let essai = nom, k = 2;
  while (un("SELECT 1 AS x FROM aliment WHERE source = 'recette' AND visible = 1 AND nom = ?", [essai])) essai = `${nom} (${k++})`;
  return essai;
}

export function importerRecettes(donnees) {
  if (donnees?.format !== FORMAT_RECETTES || !Array.isArray(donnees.recettes)) throw new Error("Ce fichier n'est pas un partage de recettes Macroc");
  const parNom = {};          // recettes créées par cet import (pour les sous-recettes)
  const importees = [];
  const manquants = new Set();
  for (const r of donnees.recettes) {
    const ingredients = [];
    for (const ing of r.ingredients || []) {
      const ref = ing.aliment || {};
      let id = null;
      if (ref.source === 'ciqual') id = un("SELECT id FROM aliment WHERE source = 'ciqual' AND code_source = ?", [String(ref.code)])?.id;
      else if (ref.source === 'recette') id = parNom[ref.nom] ?? un("SELECT id FROM aliment WHERE source = 'recette' AND visible = 1 AND nom = ?", [ref.nom])?.id;
      else if (ref.source === 'bk' && ref.code) id = un("SELECT id FROM aliment WHERE source = 'bk' AND code_source = ?", [String(ref.code)])?.id ?? creerAlimentImporte({ ...ref, source: 'perso', code: null });
      else if (ref.source === 'off' && ref.code) id = un("SELECT id FROM aliment WHERE source = 'off' AND code_source = ?", [String(ref.code)])?.id ?? creerAlimentImporte(ref);
      else if (ref.nom) id = un("SELECT id FROM aliment WHERE source = 'perso' AND visible = 1 AND lower(nom) = lower(?)", [ref.nom])?.id ?? creerAlimentImporte({ ...ref, source: 'perso' });
      const g = Number(ing.grammes);
      if (id && g > 0) {
        const a = aliment(id);
        ingredients.push({ alimentId: id, grammes: g, kcal: a.kcal, proteines: a.proteines, glucides: a.glucides, lipides: a.lipides });
      } else manquants.add(ref.nom || '?');
    }
    if (!ingredients.length) continue;
    const nom = nomLibre(String(r.nom || 'Recette importée').slice(0, 80));
    const id = enregistrerRecette({ id: null, nom, portions: Math.max(1, Number(r.portions) || 1), poids_cuit: Number(r.poids_cuit) || null, ingredients });
    parNom[r.nom] = id;
    importees.push(nom);
  }
  return { importees, manquants: [...manquants] };
}

// ---------- D'où vient un nutriment dans un repas ----------
// repas = null : toute la journée (repas comptés seulement)
export function contributeurs(date, repas, code) {
  const nut = un('SELECT code, nom, unite, ar FROM nutriment WHERE code = ?', [code]);
  const repasVises = repas ? [repas] : Object.entries(etatsRepas(date)).filter(([, v]) => v).map(([k]) => k);
  if (!repasVises.length) return { nut, lignes: [], total: 0, sansDonnee: 0 };
  const filtre = `j.date = ? AND j.repas IN (${repasVises.map(() => '?').join(',')})`;
  const lignes = tous(`SELECT j.id, j.repas, COALESCE(a.nom_court, a.nom) AS nom, j.grammes, j.libelle_portion, a.par_portion, SUM(an.valeur * j.grammes / 100) AS valeur
    FROM journal j JOIN aliment a ON a.id = j.aliment_id
    JOIN aliment_nutriment an ON an.aliment_id = a.id JOIN nutriment n ON n.id = an.nutriment_id AND n.code = ?
    WHERE ${filtre} GROUP BY j.id ORDER BY valeur DESC`, [code, date, ...repasVises]);
  const nItems = un(`SELECT COUNT(*) AS n FROM journal j WHERE ${filtre}`, [date, ...repasVises]).n;
  return { nut, lignes, total: lignes.reduce((s, l) => s + l.valeur, 0), sansDonnee: nItems - lignes.length };
}
