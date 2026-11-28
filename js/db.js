// Base SQLite (sql.js) gardée en mémoire et sauvegardée dans IndexedDB après chaque modification.
const IDB_NOM = 'marendon';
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
  db.exec('PRAGMA foreign_keys = ON');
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
