// Base SQLite (sql.js) gardée en mémoire et sauvegardée dans IndexedDB après chaque modification.
const IDB_NOM = 'marendon';   // nom historique : ne pas changer, sinon les données déjà saisies seraient perdues
const VERSION_BASE = 5;   // à augmenter quand data/base.db change
const IDB_STORE = 'fichiers';
const CLE_DB = 'base';

let SQL = null;
let db = null;
let minuteur = null;
let surEcritureCb = null;

function idb() {
  return new Promise((ok, ko) => {
    const req = indexedDB.open(IDB_NOM, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => ok(req.result);
    req.onerror = () => ko(req.error);
  });
}
async function idbLire(cle) {
  const base = await idb();
  return new Promise((ok, ko) => {
    const r = base.transaction(IDB_STORE).objectStore(IDB_STORE).get(cle);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}
async function idbEcrire(cle, valeur) {
  const base = await idb();
  return new Promise((ok, ko) => {
    const tx = base.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(valeur, cle);
    tx.oncomplete = () => ok();
    tx.onerror = () => ko(tx.error);
  });
}

export async function ouvrir(onEtape) {
  SQL = await initSqlJs({ locateFile: f => 'lib/' + f });
  const enregistree = await idbLire(CLE_DB);
  if (enregistree) {
    db = new SQL.Database(new Uint8Array(enregistree));
  } else {
    onEtape?.('Installation de la table Ciqual…');
    const rep = await fetch('data/base.db');
    if (!rep.ok) throw new Error('Base introuvable');
    db = new SQL.Database(new Uint8Array(await rep.arrayBuffer()));
    await sauverMaintenant();
  }
  const version = +(un("SELECT valeur FROM meta WHERE cle = 'version_base'")?.valeur ?? 0);
  if (version < VERSION_BASE) {
    onEtape?.('Mise à jour de la base…');
    await mettreAJourBase();
  }
  preparerSync();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  return db;
}

export function tous(sql, params = []) {
  const st = db.prepare(sql);
  st.bind(params);
  const lignes = [];
  while (st.step()) lignes.push(st.getAsObject());
  st.free();
  return lignes;
}
export function un(sql, params = []) {
  return tous(sql, params)[0] ?? null;
}
export function executer(sql, params = []) {
  db.run(sql, params);
  sauver();
  surEcritureCb?.(sql);
}
// Prévenu de chaque modification faite par l'appli (la synchro s'en sert pour savoir quoi envoyer)
export function surEcriture(cb) { surEcritureCb = cb; }
// Écriture directe, sans prévenir la synchro (données reçues du serveur)
export function brut(sql, params = []) { db.run(sql, params); }
export function transaction(fn) {
  db.exec('BEGIN');
  try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  sauver();
}

// Clés stables pour la synchro : les identifiants numériques changent d'un téléphone à l'autre
function preparerSync() {
  const ajouter = (table, col, type = 'TEXT') => {
    if (!tous(`SELECT name FROM pragma_table_info('${table}') WHERE name = ?`, [col]).length) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  };
  ajouter('journal', 'uid');
  ajouter('activite', 'uid');
  ajouter('aliment', 'cle');
  // Repas envoyés à Reflex (marque gardée dans le document du jour)
  db.exec(`CREATE TABLE IF NOT EXISTS envoi_reflex (
    date TEXT NOT NULL, repas TEXT NOT NULL, demande TEXT, envoye TEXT, statut TEXT, items TEXT, maj TEXT,
    PRIMARY KEY (date, repas))`);
  ajouter('envoi_reflex', 'pour', 'INTEGER');   // 2 = envoyé en double (repas partagé à deux)
}
export function dernierId() {
  return un('SELECT last_insert_rowid() AS id').id;
}

export function sauver() {
  clearTimeout(minuteur);
  minuteur = setTimeout(sauverMaintenant, 250);
}
export async function sauverMaintenant() {
  clearTimeout(minuteur);
  await idbEcrire(CLE_DB, db.export());
}

// Remplace les données de référence (Ciqual, suggestions) sans toucher au journal, au profil,
// aux produits scannés ni aux recettes. Les identifiants Ciqual restent identiques d'une version à l'autre.
async function mettreAJourBase() {
  const rep = await fetch('data/base.db', { cache: 'reload' });
  const ref = new SQL.Database(new Uint8Array(await rep.arrayBuffer()));
  const lire = sql => { const r = ref.exec(sql)[0]; return r ? r.values.map(v => Object.fromEntries(r.columns.map((c, i) => [c, v[i]]))) : []; };
  const inserer = (table, lignes, conflit = '') => {
    if (!lignes.length) return;
    const cols = Object.keys(lignes[0]);
    const st = db.prepare(`INSERT ${conflit} INTO ${table}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
    for (const l of lignes) st.run(cols.map(c => l[c]));
    st.free();
  };
  db.exec('BEGIN');
  try {
    // 1. Nouvelles tables et index
    const existants = new Set(tous("SELECT name FROM sqlite_master").map(l => l.name));
    for (const { name, sql } of lire("SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND type IN ('table', 'index') ORDER BY type DESC")) {
      if (!existants.has(name)) db.exec(sql);
    }
    // Colonnes ajoutées aux tables existantes
    for (const { name } of lire("SELECT name FROM sqlite_master WHERE type = 'table'")) {
      if (!existants.has(name)) continue;
      const presentes = new Set(tous(`SELECT name FROM pragma_table_info('${name}')`).map(c => c.name));
      for (const col of lire(`SELECT name, type FROM pragma_table_info('${name}')`)) {
        if (!presentes.has(col.name)) db.exec(`ALTER TABLE ${name} ADD COLUMN ${col.name} ${col.type}`);
      }
    }
    db.exec('DROP TABLE IF EXISTS boisson');
    // 2. Données de référence
    db.exec('DELETE FROM nutriment');
    inserer('nutriment', lire('SELECT * FROM nutriment'));
    // 2a. Ciqual : mêmes identifiants d'une version à l'autre
    const cols = lire("SELECT name FROM pragma_table_info('aliment') WHERE name NOT IN ('favori')").map(l => l.name);
    const st = db.prepare(`INSERT INTO aliment(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
      ON CONFLICT(id) DO UPDATE SET ${cols.filter(c => c !== 'id').map(c => `${c} = excluded.${c}`).join(', ')}`);
    for (const l of lire(`SELECT ${cols.join(',')} FROM aliment WHERE source = 'ciqual'`)) st.run(cols.map(c => l[c]));
    st.free();
    db.exec("DELETE FROM aliment_nutriment WHERE aliment_id IN (SELECT id FROM aliment WHERE source = 'ciqual')");
    inserer('aliment_nutriment', lire("SELECT * FROM aliment_nutriment WHERE aliment_id IN (SELECT id FROM aliment WHERE source = 'ciqual')"));
    db.exec("DELETE FROM portion WHERE aliment_id IN (SELECT id FROM aliment WHERE source = 'ciqual')");
    inserer('portion', lire("SELECT aliment_id, libelle, grammes, ordre FROM portion WHERE aliment_id IN (SELECT id FROM aliment WHERE source = 'ciqual')"));

    // 2b. Autres référentiels (Burger King…) : retrouvés par leur code, car leurs identifiants
    // peuvent déjà être pris chez toi par tes produits scannés, aliments perso ou recettes
    const sansId = cols.filter(c => c !== 'id');
    for (const l of lire(`SELECT ${cols.join(',')} FROM aliment WHERE source NOT IN ('ciqual', 'off', 'perso', 'recette')`)) {
      let local = un('SELECT id FROM aliment WHERE source = ? AND code_source = ?', [l.source, l.code_source])?.id;
      if (local) db.run(`UPDATE aliment SET ${sansId.map(c => `${c} = ?`).join(', ')} WHERE id = ?`, [...sansId.map(c => l[c]), local]);
      else {
        db.run(`INSERT INTO aliment(${sansId.join(',')}) VALUES (${sansId.map(() => '?').join(',')})`, sansId.map(c => l[c]));
        local = un('SELECT last_insert_rowid() AS id').id;
      }
      db.run('DELETE FROM aliment_nutriment WHERE aliment_id = ?', [local]);
      for (const n of lire(`SELECT nutriment_id, valeur, qualif FROM aliment_nutriment WHERE aliment_id = ${l.id}`)) {
        db.run('INSERT INTO aliment_nutriment(aliment_id, nutriment_id, valeur, qualif) VALUES (?, ?, ?, ?)', [local, n.nutriment_id, n.valeur, n.qualif]);
      }
      db.run('DELETE FROM portion WHERE aliment_id = ?', [local]);
      for (const p of lire(`SELECT libelle, grammes, ordre FROM portion WHERE aliment_id = ${l.id}`)) {
        db.run('INSERT INTO portion(aliment_id, libelle, grammes, ordre) VALUES (?, ?, ?, ?)', [local, p.libelle, p.grammes, p.ordre]);
      }
    }
    db.exec('DELETE FROM suggestion');
    inserer('suggestion', lire('SELECT * FROM suggestion'));
    db.exec('DELETE FROM meta');
    inserer('meta', lire('SELECT * FROM meta'));
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    ref.close();
  }
  await sauverMaintenant();
}

export function exporter() {
  return new Blob([db.export()], { type: 'application/x-sqlite3' });
}

export async function importer(fichier) {
  const octets = new Uint8Array(await fichier.arrayBuffer());
  const test = new SQL.Database(octets);
  const tables = test.exec("SELECT name FROM sqlite_master WHERE type='table'")[0]?.values.flat() ?? [];
  if (!['aliment', 'journal', 'profil'].every(t => tables.includes(t))) {
    test.close();
    throw new Error("Ce fichier n'est pas une base Macroc");
  }
  db.close();
  db = test;
  preparerSync();
  await sauverMaintenant();
}
