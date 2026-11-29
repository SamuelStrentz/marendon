// Base SQLite (sql.js) gardée en mémoire et sauvegardée dans IndexedDB après chaque modification.
const IDB_NOM = 'marendon';
const VERSION_BASE = 4;   // à augmenter quand data/base.db change
const IDB_STORE = 'fichiers';
const CLE_DB = 'base';

let SQL = null;
let db = null;
let minuteur = null;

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
    const cols = lire("SELECT name FROM pragma_table_info('aliment') WHERE name NOT IN ('favori')").map(l => l.name);
    const st = db.prepare(`INSERT INTO aliment(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
      ON CONFLICT(id) DO UPDATE SET ${cols.filter(c => c !== 'id').map(c => `${c} = excluded.${c}`).join(', ')}`);
    for (const l of lire(`SELECT ${cols.join(',')} FROM aliment`)) st.run(cols.map(c => l[c]));
    st.free();
    db.exec("DELETE FROM aliment_nutriment WHERE aliment_id IN (SELECT id FROM aliment WHERE source = 'ciqual')");
    inserer('aliment_nutriment', lire('SELECT * FROM aliment_nutriment'));
    db.exec("DELETE FROM portion WHERE aliment_id IN (SELECT id FROM aliment WHERE source = 'ciqual')");
    inserer('portion', lire('SELECT aliment_id, libelle, grammes, ordre FROM portion'));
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
    throw new Error("Ce fichier n'est pas une base Lo Marendon!");
  }
  db.close();
  db = test;
  await sauverMaintenant();
}
