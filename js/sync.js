// Synchronisation entre la base SQLite du téléphone et Firestore.
// Firestore garde la copie de référence (macroc_users/{uid}/…), SQLite reste le moteur de calcul.
//
// Collections :
//   jours/{AAAA-MM-JJ}  : un document par jour — repas cochés, éléments consommés, activités, mesures
//   aliments/{clé}      : produits scannés (ean:…), aliments perso (perso:…) et recettes (recette:…)
//   reglages/profil     : le profil métabolique
//
// Chaque élément consommé garde sa clé d'aliment (ciqual:…, ean:…, bk:…, perso:…, recette:…),
// son code Ciqual ou son EAN quand ils existent, son nom affiché et sa quantité : de quoi l'envoyer à Reflex plus tard.
import * as db from './db.js';
import { store } from './store.js';

export const COLS = ['aliments', 'reglages', 'jours'];   // ordre d'application : les jours citent les aliments
const SOURCES_PERSO = ['off', 'perso', 'recette'];
const CLE_MIGRATION = 'macroc.migration';   // uid du compte qui a reçu les données de ce téléphone
const CLE_SALE = 'macroc.sale';             // modifications faites sans synchro active

let backend = store.local();
let etat = 'local';          // local | attente | actif
let uidCompte = null;
let foyerActuel = null;
let distant = vide();        // documents reçus de Firestore (bruts)
let connu = vide();          // empreinte de ce que Firestore contient, par document
let recu = {};               // collection → { serveur: bool }
const sales = new Set();     // collections modifiées sur le téléphone, pas encore envoyées
const ignores = new Set();   // 'jours/AAAA-MM-JJ' : un aliment manque encore, on n'y touche pas
let planifie = false;
let surDistantCb = () => {};

function vide() { return Object.fromEntries(COLS.map((c) => [c, new Map()])); }

// ---------- Outils ----------
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}
const hex = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

export function cleAliment(a) {
  if (a.source === 'ciqual') return 'ciqual:' + a.code_source;
  if (a.cle) return a.cle;
  if (a.source === 'off') return 'ean:' + a.code_source;
  const code = String(a.code_source ?? a.id);
  return code.startsWith(a.source + ':') ? code : a.source + ':' + code;
}

// Code-barres d'un aliment : produit Open Food Facts, ou fiche créée après un scan inconnu
export function eanDe(a) {
  if (a.source === 'off' && a.code_source) return String(a.code_source);
  if (a.source === 'perso' && /^\d{8,14}$/.test(a.code_source || '')) return String(a.code_source);
  return null;
}

let colsAliment = null;
function colonnesAliment() {
  colsAliment ??= db.tous("SELECT name FROM pragma_table_info('aliment')").map((c) => c.name).filter((c) => !['id', 'favori', 'cle'].includes(c));
  return colsAliment;
}
const CHAMPS = {
  jours: ['date', 'repas', 'items', 'activites', 'mesures', 'envoisReflex'],
  reglages: ['valeurs'],
};
const champs = (col) => (col === 'aliments' ? [...colonnesAliment(), 'nutriments', 'qualifs', 'portions', 'recette'] : CHAMPS[col]);
function projeter(col, data) {
  const p = {};
  for (const c of champs(col)) p[c] = data?.[c] ?? null;
  return p;
}

// Donne une clé stable aux lignes qui n'en ont pas encore (une seule fois, gardée dans la base)
export function assignerCles() {
  let n = 0;
  for (const t of ['journal', 'activite']) {
    for (const { id } of db.tous(`SELECT id FROM ${t} WHERE uid IS NULL`)) { db.brut(`UPDATE ${t} SET uid = ? WHERE id = ?`, [hex(), id]); n++; }
  }
  for (const a of db.tous("SELECT id, source, code_source FROM aliment WHERE cle IS NULL AND source IN ('off', 'perso', 'recette')")) {
    const cle = a.source === 'off' && a.code_source ? 'ean:' + a.code_source : a.source + ':' + hex();
    db.brut('UPDATE aliment SET cle = ? WHERE id = ?', [cle, a.id]);
    n++;
  }
  if (n) db.sauver();
}

// ---------- SQLite → documents ----------
export function construire(cols = COLS) {
  assignerCles();
  const res = {};
  const cles = new Map(db.tous('SELECT id, source, code_source, cle FROM aliment').map((a) => [a.id, cleAliment(a)]));

  if (cols.includes('jours')) {
    const jours = new Map();
    const jour = (d) => {
      if (!jours.has(d)) jours.set(d, { date: d, repas: {}, items: [], activites: [], mesures: {} });
      return jours.get(d);
    };
    for (const r of db.tous(`SELECT j.uid, j.date, j.repas, j.aliment_id, j.grammes, j.libelle_portion, j.ajout,
        a.nom, a.nom_court, a.source, a.code_source, a.par_portion
      FROM journal j JOIN aliment a ON a.id = j.aliment_id ORDER BY j.date, j.id`)) {
      jour(r.date).items.push({
        id: r.uid, repas: r.repas, aliment: cles.get(r.aliment_id), nom: r.nom_court || r.nom,
        ciqual: r.source === 'ciqual' ? String(r.code_source) : null,
        ean: eanDe(r),
        quantite: r.par_portion ? Math.round(r.grammes) / 100 : r.grammes,
        unite: r.par_portion ? 'portion' : 'g',
        grammes: r.grammes, libelle: r.libelle_portion ?? null, ajout: r.ajout ?? null,
      });
    }
    for (const r of db.tous('SELECT date, repas, actif FROM journee_repas ORDER BY date, repas')) jour(r.date).repas[r.repas] = !!r.actif;
    for (const r of db.tous('SELECT uid, date, type, duree_min, distance_km, kcal, kcal_saisi, ajout FROM activite ORDER BY date, id')) {
      jour(r.date).activites.push({ id: r.uid, type: r.type, duree_min: r.duree_min, distance_km: r.distance_km, kcal: r.kcal, kcal_saisi: r.kcal_saisi, ajout: r.ajout ?? null });
    }
    for (const r of db.tous('SELECT date, cle, valeur FROM mesure ORDER BY date, cle')) jour(r.date).mesures[r.cle] = r.valeur;
    // Marques « envoyé à Reflex » : seulement quand il y en a, pour ne pas réécrire tous les jours
    for (const r of db.tous('SELECT date, repas, demande, envoye, statut, items, maj, pour FROM envoi_reflex ORDER BY date, repas')) {
      const j = jour(r.date);
      j.envoisReflex ??= {};
      j.envoisReflex[r.repas] = { demande: r.demande, envoye: r.envoye, statut: r.statut, items: JSON.parse(r.items || '[]'), maj: r.maj ?? null, ...(r.pour > 1 ? { pour: r.pour } : {}) };
    }
    res.jours = jours;
  }

  if (cols.includes('aliments')) {
    const cols2 = colonnesAliment();
    const docs = new Map();
    const parId = new Map();
    for (const a of db.tous(`SELECT id, cle, ${cols2.join(', ')} FROM aliment WHERE source IN ('off', 'perso', 'recette')`)) {
      const d = {};
      for (const c of cols2) d[c] = a[c];
      Object.assign(d, { nutriments: {}, qualifs: {}, portions: [], recette: null });
      docs.set(cles.get(a.id), d);
      parId.set(a.id, d);
    }
    const dans = "IN (SELECT id FROM aliment WHERE source IN ('off', 'perso', 'recette'))";
    for (const n of db.tous(`SELECT an.aliment_id, n.code, an.valeur, an.qualif FROM aliment_nutriment an JOIN nutriment n ON n.id = an.nutriment_id WHERE an.aliment_id ${dans}`)) {
      const d = parId.get(n.aliment_id);
      d.nutriments[n.code] = n.valeur;
      if (n.qualif) d.qualifs[n.code] = n.qualif;
    }
    for (const p of db.tous(`SELECT aliment_id, libelle, grammes FROM portion WHERE aliment_id ${dans} ORDER BY aliment_id, ordre, id`)) {
      parId.get(p.aliment_id).portions.push({ libelle: p.libelle, grammes: p.grammes });
    }
    for (const r of db.tous('SELECT aliment_id, portions, poids_cuit, poids_cru, maj FROM recette')) {
      const d = parId.get(r.aliment_id);
      if (d) d.recette = { portions: r.portions, poids_cuit: r.poids_cuit, poids_cru: r.poids_cru, maj: r.maj ?? null, ingredients: [] };
    }
    for (const i of db.tous('SELECT recette_id, aliment_id, grammes FROM recette_ingredient ORDER BY recette_id, ordre, id')) {
      const d = parId.get(i.recette_id);
      if (d?.recette && cles.has(i.aliment_id)) d.recette.ingredients.push({ aliment: cles.get(i.aliment_id), grammes: i.grammes });
    }
    res.aliments = docs;
  }

  if (cols.includes('reglages')) {
    const valeurs = Object.fromEntries(db.tous('SELECT cle, valeur FROM profil').map((p) => [p.cle, p.valeur]));
    res.reglages = new Map(Object.keys(valeurs).length ? [['profil', { valeurs }]] : []);
  }
  return res;
}

// ---------- Documents → SQLite ----------
function indexCles() {
  return new Map(db.tous('SELECT id, source, code_source, cle FROM aliment').map((a) => [cleAliment(a), a.id]));
}

function appliquerAliments(changes, supprimes) {
  const cols = colonnesAliment();
  let index = indexCles();
  for (const [cle, d] of changes) {
    const id = index.get(cle);
    const vals = cols.map((c) => d[c] ?? null);
    if (id) db.brut(`UPDATE aliment SET ${cols.map((c) => `${c} = ?`).join(', ')}, cle = ? WHERE id = ?`, [...vals, cle, id]);
    else db.brut(`INSERT INTO aliment(${cols.join(', ')}, cle) VALUES (${cols.map(() => '?').join(', ')}, ?)`, [...vals, cle]);
  }
  index = indexCles();
  const nutr = new Map(db.tous('SELECT id, code FROM nutriment').map((n) => [n.code, n.id]));
  for (const [cle, d] of changes) {
    const id = index.get(cle);
    db.brut('DELETE FROM aliment_nutriment WHERE aliment_id = ?', [id]);
    for (const [code, v] of Object.entries(d.nutriments || {})) {
      if (nutr.has(code) && v != null) db.brut('INSERT INTO aliment_nutriment(aliment_id, nutriment_id, valeur, qualif) VALUES (?, ?, ?, ?)', [id, nutr.get(code), v, d.qualifs?.[code] ?? null]);
    }
    db.brut('DELETE FROM portion WHERE aliment_id = ?', [id]);
    (d.portions || []).forEach((p, k) => db.brut('INSERT INTO portion(aliment_id, libelle, grammes, ordre) VALUES (?, ?, ?, ?)', [id, p.libelle, p.grammes, k]));
    db.brut('DELETE FROM recette_ingredient WHERE recette_id = ?', [id]);
    db.brut('DELETE FROM recette WHERE aliment_id = ?', [id]);
    if (d.recette) {
      const r = d.recette;
      db.brut('INSERT INTO recette(aliment_id, portions, poids_cuit, poids_cru, maj) VALUES (?, ?, ?, ?, ?)', [id, r.portions ?? 1, r.poids_cuit ?? null, r.poids_cru ?? null, r.maj ?? null]);
      (r.ingredients || []).forEach((i, k) => {
        const ali = index.get(i.aliment);
        if (ali) db.brut('INSERT INTO recette_ingredient(recette_id, aliment_id, grammes, ordre) VALUES (?, ?, ?, ?)', [id, ali, i.grammes, k]);
      });
    }
  }
  for (const cle of supprimes) {
    const id = index.get(cle);
    if (!id || !SOURCES_PERSO.includes(db.un('SELECT source FROM aliment WHERE id = ?', [id])?.source)) continue;
    const utilise = db.un('SELECT (SELECT COUNT(*) FROM journal WHERE aliment_id = ?) + (SELECT COUNT(*) FROM recette_ingredient WHERE aliment_id = ?) AS n', [id, id]).n;
    if (utilise) { db.brut('UPDATE aliment SET visible = 0 WHERE id = ?', [id]); continue; }
    for (const t of ['recette_ingredient WHERE recette_id', 'recette WHERE aliment_id', 'portion WHERE aliment_id', 'aliment_nutriment WHERE aliment_id', 'aliment WHERE id']) db.brut(`DELETE FROM ${t} = ?`, [id]);
  }
}

function appliquerJours(changes, supprimes) {
  const index = indexCles();
  const ecrire = (date, d) => {
    const anciensJ = new Map(db.tous('SELECT uid, id FROM journal WHERE date = ?', [date]).map((r) => [r.uid, r.id]));
    const anciensA = new Map(db.tous('SELECT uid, id FROM activite WHERE date = ?', [date]).map((r) => [r.uid, r.id]));
    for (const t of ['journal', 'journee_repas', 'activite', 'mesure', 'envoi_reflex']) db.brut(`DELETE FROM ${t} WHERE date = ?`, [date]);
    ignores.delete('jours/' + date);
    if (!d) return;
    for (const it of d.items || []) {
      const ali = index.get(it.aliment);
      if (!ali) { ignores.add('jours/' + date); continue; }
      db.brut('INSERT INTO journal(id, uid, date, repas, aliment_id, grammes, libelle_portion, ajout) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [anciensJ.get(it.id) ?? null, it.id, date, it.repas, ali, it.grammes ?? it.quantite, it.libelle ?? null, it.ajout ?? null]);
    }
    for (const [repas, actif] of Object.entries(d.repas || {})) db.brut('INSERT INTO journee_repas(date, repas, actif) VALUES (?, ?, ?)', [date, repas, actif ? 1 : 0]);
    for (const a of d.activites || []) {
      db.brut('INSERT INTO activite(id, uid, date, type, duree_min, distance_km, kcal, kcal_saisi, ajout) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [anciensA.get(a.id) ?? null, a.id, date, a.type, a.duree_min ?? null, a.distance_km ?? null, a.kcal ?? null, a.kcal_saisi ? 1 : 0, a.ajout ?? null]);
    }
    for (const [cle, v] of Object.entries(d.mesures || {})) if (v != null) db.brut('INSERT INTO mesure(date, cle, valeur) VALUES (?, ?, ?)', [date, cle, v]);
    for (const [repas, e] of Object.entries(d.envoisReflex || {})) {
      if (e) db.brut('INSERT INTO envoi_reflex(date, repas, demande, envoye, statut, items, maj, pour) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [date, repas, e.demande ?? null, e.envoye ?? null, e.statut ?? null, JSON.stringify(e.items || []), e.maj ?? null, e.pour ?? null]);
    }
  };
  for (const [date, d] of changes) ecrire(date, d);
  for (const date of supprimes) ecrire(date, null);
}

function appliquerReglages(changes) {
  const p = changes.get('profil');
  if (!p) return;   // un profil absent du serveur ne vide jamais celui du téléphone
  db.brut('DELETE FROM profil');
  for (const [cle, v] of Object.entries(p.valeurs || {})) db.brut('INSERT INTO profil(cle, valeur) VALUES (?, ?)', [cle, v ?? '']);
}

// Met la base du téléphone dans l'état décrit par `cible` (seuls les documents différents sont réécrits)
function remplacerLocal(cible, cols = COLS) {
  const local = construire(cols);
  let modifie = false;
  db.transaction(() => {
    for (const col of COLS) {
      if (!cols.includes(col) || !cible[col]) continue;
      const changes = new Map();
      for (const [id, d] of cible[col]) {
        if (stable(projeter(col, d)) !== stable(projeter(col, local[col].get(id))) || ignores.has(col + '/' + id)) changes.set(id, d);
      }
      const supprimes = [...local[col].keys()].filter((id) => !cible[col].has(id));
      if (!changes.size && !supprimes.length) continue;
      modifie = true;
      if (col === 'aliments') appliquerAliments(changes, supprimes);
      else if (col === 'jours') appliquerJours(changes, supprimes);
      else appliquerReglages(changes);
    }
  });
  return modifie;
}

// ---------- Envoi ----------
function planifier() {
  if (planifie) return;
  planifie = true;
  queueMicrotask(() => { planifie = false; pousser(); });
}

export function pousser() {
  if (etat !== 'actif' || !sales.size) return Promise.resolve();
  const cols = COLS.filter((c) => sales.has(c));
  sales.clear();
  const local = construire(cols);
  const ops = [];
  for (const col of cols) {
    const K = connu[col];
    for (const [id, d] of local[col]) {
      if (ignores.has(col + '/' + id)) continue;
      const s = stable(projeter(col, d));
      if (K.get(id) === s) continue;
      K.set(id, s);
      // on garde les champs ajoutés par d'autres (ex. marques d'envoi à Reflex)
      ops.push({ type: 'set', col, id, data: { ...(distant[col].get(id) || {}), ...d } });
    }
    for (const id of [...K.keys()]) {
      if (local[col].has(id) || ignores.has(col + '/' + id)) continue;
      if (col === 'reglages') continue;
      K.delete(id);
      ops.push({ type: 'delete', col, id });
    }
  }
  return ops.length ? backend.commit(ops) : Promise.resolve();
}

function colsTouchees(sql) {
  const c = [];
  if (/\b(journal|journee_repas|activite|mesure|envoi_reflex)\b/i.test(sql)) c.push('jours');
  if (/\b(aliment|aliment_nutriment|portion|recette|recette_ingredient)\b/i.test(sql)) c.push('aliments', 'jours');
  if (/\bprofil\b/i.test(sql)) c.push('reglages');
  return c;
}

db.surEcriture((sql) => {
  const cols = colsTouchees(sql);
  if (!cols.length) return;
  if (etat === 'actif') { cols.forEach((c) => sales.add(c)); planifier(); }
  else if (etat === 'attente' || localStorage.getItem(CLE_MIGRATION)) localStorage.setItem(CLE_SALE, '1');
});

// ---------- Réception ----------
function recevoir(col, docs, meta) {
  distant[col] = docs;
  recu[col] = { serveur: (recu[col]?.serveur || !meta?.fromCache) };
  if (etat === 'attente') return tenterDemarrage();
  if (etat !== 'actif') return;
  const empreintes = new Map([...docs].map(([id, d]) => [id, stable(projeter(col, d))]));
  const K = connu[col];
  const pareil = empreintes.size === K.size && [...empreintes].every(([id, s]) => K.get(id) === s);
  if (pareil && !(col === 'aliments' && ignores.size)) return;
  pousser();   // ce qui vient d'être saisi part d'abord
  connu[col] = empreintes;
  const cols = col === 'aliments' && ignores.size ? ['aliments', 'jours'] : [col];
  const cible = { [col]: docs };
  if (cols.includes('jours') && col !== 'jours') cible.jours = distant.jours;
  if (remplacerLocal(cible, cols)) surDistantCb();
}

// Chemin Firestore avec lequel la base du téléphone a été synchronisée, par collection
const cleChemin = (col) => 'macroc.chemin.' + col;
const chemin = (col) => backend.chemin(col).join('/');

function tenterDemarrage() {
  if (!COLS.every((c) => recu[c])) return;
  // Compatibilité 0.8 / 0.9 : un seul repère pour tout le compte
  if (localStorage.getItem(CLE_MIGRATION) === uidCompte) {
    for (const c of COLS) if (!localStorage.getItem(cleChemin(c))) localStorage.setItem(cleChemin(c), ['macroc_users', uidCompte, c].join('/'));
  }
  // Collections jamais synchronisées à cet endroit depuis ce téléphone : on fusionne sans doublon.
  // Exception : les données d'un autre compte (changement de compte) ne sont pas mélangées.
  const fusion = COLS.filter((c) => {
    const avant = localStorage.getItem(cleChemin(c));
    if (avant === chemin(c)) return false;
    return !avant || avant.includes(uidCompte) || avant.startsWith('macroc_foyers/') || chemin(c).startsWith('macroc_foyers/');
  });
  const nouvelles = COLS.filter((c) => localStorage.getItem(cleChemin(c)) !== chemin(c));
  if (nouvelles.some((c) => !recu[c].serveur)) return;   // il faut la réponse du serveur pour fusionner
  const connues = COLS.filter((c) => !nouvelles.includes(c));
  const sale = !!localStorage.getItem(CLE_SALE);
  // Cache Firestore vide (stockage effacé ?) : on attend le serveur plutôt que de vider le téléphone
  if (!sale && connues.length && connues.every((c) => !recu[c].serveur && !distant[c].size)) return;

  const local = construire();
  const cible = {};
  for (const c of COLS) {
    if (fusion.includes(c)) cible[c] = fusionner({ [c]: distant[c] }, { [c]: local[c] })[c];
    else if (sale && connues.includes(c)) cible[c] = local[c];   // modifié sans synchro : le téléphone a raison
    else cible[c] = distant[c];
  }
  remplacerLocal(cible);
  for (const c of COLS) connu[c] = new Map([...distant[c]].map(([id, d]) => [id, stable(projeter(c, d))]));
  etat = 'actif';
  for (const c of COLS) if (fusion.includes(c) || (sale && connues.includes(c))) sales.add(c);
  pousser();
  for (const c of COLS) localStorage.setItem(cleChemin(c), chemin(c));
  localStorage.setItem(CLE_MIGRATION, uidCompte);
  localStorage.removeItem(CLE_SALE);
  surDistantCb();
}

// Fusion sans doublon : `base` est prioritaire, `ajout` complète
export function fusionner(base, ajout) {
  const res = {};
  for (const col of COLS) {
    const m = new Map(base[col] || []);
    for (const [id, d] of ajout[col] || []) {
      const b = m.get(id);
      if (!b) { m.set(id, d); continue; }
      if (col === 'jours') {
        const union = (x = [], y = []) => { const ids = new Set(x.map((e) => e.id)); return [...x, ...y.filter((e) => !ids.has(e.id))]; };
        m.set(id, { ...b, repas: { ...(d.repas || {}), ...(b.repas || {}) }, items: union(b.items, d.items), activites: union(b.activites, d.activites), mesures: { ...(d.mesures || {}), ...(b.mesures || {}) }, envoisReflex: (b.envoisReflex || d.envoisReflex) ? { ...(d.envoisReflex || {}), ...(b.envoisReflex || {}) } : undefined });
      } else if (col === 'reglages') {
        m.set(id, { ...b, valeurs: { ...(d.valeurs || {}), ...(b.valeurs || {}) } });
      }
    }
    res[col] = m;
  }
  return res;
}

// ---------- API ----------
export function surDistant(cb) { surDistantCb = cb; }
export function mode() { return etat === 'local' ? 'local' : 'firebase'; }
export function etatSync() { return etat; }
export function backendActif() { return etat === 'local' ? null : backend; }
export function foyer() { return foyerActuel; }

// Firebase configuré : les modifications sont gardées de côté jusqu'à la connexion
export function attendre() { if (etat === 'local') etat = 'attente'; }

// foyer : code du foyer Reflex. S'il est connu, le catalogue (aliments perso, produits scannés, recettes)
// est partagé avec tout le foyer sous macroc_foyers/{foyer}/aliments.
export function demarrer(b, uid, foyer = null) {
  if (etat === 'actif') pousser();
  backend?.stop?.();
  backend = b;
  uidCompte = uid;
  foyerActuel = foyer;
  if (foyer) backend.definirChemin?.('aliments', ['macroc_foyers', foyer, 'aliments']);
  etat = 'attente';
  distant = vide(); connu = vide(); recu = {}; sales.clear(); ignores.clear();
  for (const col of COLS) backend.listen(col, (docs, meta) => recevoir(col, docs, meta));
}

// Après le remplacement complet de la base (import d'un fichier .db) : tout part vers le serveur
export async function apresRemplacement() {
  colsAliment = null;
  if (etat !== 'actif') { if (etat === 'attente') localStorage.setItem(CLE_SALE, '1'); return; }
  COLS.forEach((c) => sales.add(c));
  await Promise.race([pousser(), new Promise((ok) => setTimeout(ok, 5000))]);
}

// Sauvegarde de secours en JSON (mêmes documents que Firestore)
export function exporterJson() {
  const docs = construire();
  return {
    format: 'macroc/sauvegarde', version: 1, date: new Date().toISOString(),
    ...Object.fromEntries(COLS.map((c) => [c, Object.fromEntries(docs[c])])),
  };
}

// Import JSON : ajoute ce qui manque, sans doublon ni écrasement de ce qui existe déjà
export function importerJson(obj) {
  if (obj?.format !== 'macroc/sauvegarde') throw new Error("Ce fichier n'est pas une sauvegarde Macroc");
  const fichier = Object.fromEntries(COLS.map((c) => [c, new Map(Object.entries(obj[c] || {}))]));
  const local = construire();
  remplacerLocal(fusionner(local, fichier));
  if (etat === 'actif') { COLS.forEach((c) => sales.add(c)); pousser(); }
  else if (etat === 'attente' || localStorage.getItem(CLE_MIGRATION)) localStorage.setItem(CLE_SALE, '1');
  return { jours: fichier.jours.size, aliments: fichier.aliments.size };
}
