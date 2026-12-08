// Couche de stockage : même API en mode local et en mode Firebase (Firestore, hors ligne natif).
// Mode local : tout reste dans la base SQLite du téléphone (IndexedDB), rien n'est envoyé.
// Mode Firebase : chaque collection vit sous macroc_users/{uid}/…, la base SQLite sert de moteur de calcul.

class LocalBackend {
  constructor() { this.mode = 'local'; }
  chemin(col) { return ['local', col]; }
  listen() { /* rien à écouter : la base locale est déjà la référence */ }
  async commit() { /* rien à envoyer */ }
  stop() {}
}

class FirebaseBackend {
  constructor(fs, db, base) { this.mode = 'firebase'; this.fs = fs; this.db = db; this.base = base; this.chemins = {}; this.unsubs = []; this.pending = false; }
  // Une collection peut vivre ailleurs que sous macroc_users/{uid} (ex. catalogue partagé du foyer)
  definirChemin(col, chemin) { this.chemins[col] = chemin; }
  chemin(col) { return this.chemins[col] ?? [...this.base, col]; }
  listen(col, cb) {
    const { collection, onSnapshot } = this.fs;
    const un = onSnapshot(collection(this.db, ...this.chemin(col)), { includeMetadataChanges: true }, (snap) => {
      const m = new Map();
      snap.forEach((d) => m.set(d.id, d.data()));
      this.pending = snap.metadata.hasPendingWrites;
      cb(m, snap.metadata);
    }, (err) => { console.error('Firestore', col, err); window.dispatchEvent(new CustomEvent('macroc-erreur', { detail: err.message })); });
    this.unsubs.push(un);
  }
  // Écritures groupées (500 opérations max par batch Firestore). On n'attend pas le serveur :
  // hors ligne, Firestore garde les écritures et les envoie au retour du réseau.
  commit(ops) {
    const { writeBatch, doc } = this.fs;
    const envois = [];
    for (let i = 0; i < ops.length; i += 450) {
      const b = writeBatch(this.db);
      for (const op of ops.slice(i, i + 450)) {
        const ref = doc(this.db, ...this.chemin(op.col), op.id);
        if (op.type === 'set') b.set(ref, op.data); else b.delete(ref);
      }
      envois.push(b.commit().catch((e) => { console.error(e); window.dispatchEvent(new CustomEvent('macroc-erreur', { detail: e.message })); }));
    }
    return Promise.all(envois);
  }
  stop() { this.unsubs.forEach((u) => u()); this.unsubs = []; }

  // Accès ponctuels hors de macroc_users (lien avec Reflex), chemins complets depuis la racine
  async lireDoc(chemin) {
    const s = await this.fs.getDoc(this.fs.doc(this.db, ...chemin));
    return s.exists() ? s.data() : null;
  }
  async lireCollection(chemin) {
    const s = await this.fs.getDocs(this.fs.collection(this.db, ...chemin));
    const r = [];
    s.forEach((d) => r.push({ id: d.id, ...d.data() }));
    return r;
  }
  // Crée un document à identifiant aléatoire ; `ecrit` se résout quand le serveur l'a reçu
  creerDoc(chemin, data) {
    const ref = this.fs.doc(this.fs.collection(this.db, ...chemin));
    return { id: ref.id, ecrit: this.fs.setDoc(ref, data) };
  }
  supprimerDoc(chemin) { return this.fs.deleteDoc(this.fs.doc(this.db, ...chemin)); }
}

export const store = {
  local() { return new LocalBackend(); },
  firebase(fs, db, base) { return new FirebaseBackend(fs, db, base); },
};
