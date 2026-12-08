// Envoi de repas à Reflex : Reflex les reçoit comme une demande de sortie de stock.
// Lecture du foyer dans reflex_users/{uid}, écriture dans reflex_foyers/{foyer}/demandes/{id}.
import { tous, un, executer } from './db.js';
import { REPAS } from './nutrition.js';
import { assignerCles, eanDe } from './sync.js';

export const STATUTS = { attente: 'en attente', validee: 'validé', refusee: 'refusé' };
const nomRepas = (cle) => REPAS.find((r) => r.cle === cle)?.nom ?? cle;
const arrondi = (x) => Math.round(x * 10) / 10;

// ---------- Ce qui peut être envoyé ----------
export function repasDesJours(dates) {
  assignerCles();
  const res = new Map(dates.map((d) => [d, new Map()]));
  const lignes = tous(`SELECT j.uid, j.date, j.repas, j.grammes, j.libelle_portion, a.nom, a.nom_court, a.source, a.par_portion, a.kcal * j.grammes / 100 AS kcal
    FROM journal j JOIN aliment a ON a.id = j.aliment_id
    WHERE j.date IN (${dates.map(() => '?').join(',')}) ORDER BY j.id`, dates);
  for (const l of lignes) {
    const jour = res.get(l.date);
    if (!jour.has(l.repas)) jour.set(l.repas, []);
    jour.get(l.repas).push(l);
  }
  const envois = envoisDe(dates);
  return dates.map((date) => ({
    date,
    repas: REPAS.filter((r) => res.get(date).has(r.cle)).map((r) => ({
      cle: r.cle, nom: r.nom, items: res.get(date).get(r.cle), envoi: envois.get(date + '|' + r.cle) ?? null,
    })),
  }));
}

export function envoisDe(dates) {
  const m = new Map();
  for (const e of tous(`SELECT * FROM envoi_reflex WHERE date IN (${dates.map(() => '?').join(',')})`, dates)) m.set(e.date + '|' + e.repas, e);
  return m;
}

// ---------- Lignes de la demande ----------
// Volume lu dans le format choisi : « 25 cl », « 2 × 33 cl », « 50 cl »…
function volumeMl(libelle) {
  const m = /^(?:([\d.,]+)\s*×\s*)?(\d+(?:[.,]\d+)?)\s*(ml|cl|l)\b/i.exec((libelle || '').trim());
  if (!m) return null;
  const n = m[1] ? parseFloat(m[1].replace(',', '.')) : 1;
  const v = parseFloat(m[2].replace(',', '.')) * { ml: 1, cl: 10, l: 1000 }[m[3].toLowerCase()];
  return n * v;
}

// Une quantité d'un aliment → lignes Reflex (une recette donne ses ingrédients au prorata)
function lignesAliment(alimentId, grammes, libelle, profondeur = 0) {
  const a = un('SELECT id, nom, nom_court, source, code_source, groupe, par_portion FROM aliment WHERE id = ?', [alimentId]);
  if (!a) return [];
  if (a.source === 'recette' && profondeur < 4) {
    const r = un('SELECT poids_cuit, poids_cru FROM recette WHERE aliment_id = ?', [a.id]);
    const ings = tous('SELECT aliment_id, grammes FROM recette_ingredient WHERE recette_id = ? ORDER BY ordre, id', [a.id]);
    const base = r?.poids_cuit > 0 ? r.poids_cuit : (r?.poids_cru || ings.reduce((s, i) => s + i.grammes, 0));
    if (!base || !ings.length) return [];
    return ings.flatMap((i) => lignesAliment(i.aliment_id, i.grammes * grammes / base, null, profondeur + 1));
  }
  const ligne = {
    nom: a.nom_court || a.nom,
    ciqual: a.source === 'ciqual' ? String(a.code_source) : null,
    ean: eanDe(a),
  };
  if (a.par_portion) return [{ ...ligne, quantite: arrondi(grammes / 100), unite: 'portion' }];
  const ml = volumeMl(libelle);
  if (ml) return [{ ...ligne, quantite: arrondi(ml), unite: 'ml' }];
  if (/boisson|eaux/i.test(a.groupe || '') && libelle) return [{ ...ligne, quantite: arrondi(grammes), unite: 'ml' }];
  return [{ ...ligne, quantite: arrondi(grammes), unite: 'g' }];
}

// selection : [{ date, repas, uids: [...] }]
export function construireDemande(selection, user, pour = 1) {
  const repas = [];
  const lignes = [];
  for (const s of selection) {
    const repasId = `${s.date}_${s.repas}`;
    repas.push({ id: repasId, nom: nomRepas(s.repas), date: s.date });
    const items = tous(`SELECT aliment_id, grammes, libelle_portion FROM journal WHERE uid IN (${s.uids.map(() => '?').join(',')}) ORDER BY id`, s.uids);
    // un même aliment présent plusieurs fois dans le repas : une seule ligne
    const cumul = new Map();
    for (const it of items) {
      for (const l of lignesAliment(it.aliment_id, it.grammes, it.libelle_portion)) {
        const k = [l.ciqual, l.ean, l.nom, l.unite].join('|');
        if (cumul.has(k)) cumul.get(k).quantite = arrondi(cumul.get(k).quantite + l.quantite);
        else cumul.set(k, { repasId, ...l });
      }
    }
    // repas partagé : les quantités sont multipliées (pour 2 = on a mangé pareil à deux)
    lignes.push(...[...cumul.values()].filter((l) => l.quantite > 0).map((l) => ({ ...l, quantite: arrondi(l.quantite * pour) })));
  }
  const nomAuteur = (user.displayName || '').trim().split(/\s+/)[0] || (user.email || '').split('@')[0] || 'Macroc';
  return { source: 'macroc', auteur: user.uid, nomAuteur, date: new Date().toISOString(), statut: 'attente', repas, lignes };
}

// ---------- Firestore ----------
export async function lireFoyer(backend, uid) {
  const u = await backend.lireDoc(['reflex_users', uid]);
  return u?.foyer || null;
}

const delai = (ms) => new Promise((ok) => setTimeout(() => ok('delai'), ms));

export async function envoyer({ backend, user, foyer, selection, pour = 1 }) {
  const demande = construireDemande(selection, user, pour);
  if (!demande.lignes.length) throw new Error('Rien à envoyer dans ces repas');
  const { id, ecrit } = backend.creerDoc(['reflex_foyers', foyer, 'demandes'], demande);
  // Refus du serveur : on s'arrête. Pas de réseau : Firestore enverra la demande plus tard.
  const recu = await Promise.race([ecrit.then(() => 'ok'), delai(8000)]);
  const maintenant = new Date().toISOString();
  for (const s of selection) {
    executer(`INSERT INTO envoi_reflex(date, repas, demande, envoye, statut, items, maj, pour) VALUES (?, ?, ?, ?, 'attente', ?, ?, ?)
      ON CONFLICT(date, repas) DO UPDATE SET demande = excluded.demande, envoye = excluded.envoye, statut = 'attente', items = excluded.items, maj = excluded.maj, pour = excluded.pour`,
    [s.date, s.repas, id, maintenant, JSON.stringify(s.uids), maintenant, pour > 1 ? pour : null]);
  }
  if (recu !== 'ok') return { id, lignes: demande.lignes.length, horsLigne: true, notif: false };
  const noms = [...new Set(demande.repas.map((r) => r.nom))].join(', ');
  const n = demande.lignes.length;
  const notif = await notifier({ backend, user, foyer, corps: `${demande.nomAuteur} : ${noms} · ${n} aliment${n > 1 ? 's' : ''}${pour > 1 ? ' · pour 2' : ''}` }).catch((e) => { console.warn('Notification', e); return false; });
  return { id, lignes: n, horsLigne: false, notif };
}

// Notification à tout le foyer via le relais Cloudflare de Reflex (gratuit)
async function notifier({ backend, user, foyer, corps }) {
  const f = await backend.lireDoc(['reflex_foyers', foyer]);
  const relais = f?.notifs?.relais;
  if (!relais) return false;
  const abos = await backend.lireCollection(['reflex_foyers', foyer, 'abonnements']);
  if (!abos.length) return false;
  const rep = await fetch(relais.replace(/\/+$/, '') + '/envoyer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: await user.getIdToken(),
      titre: 'Repas à sortir du stock',
      corps,
      url: (f.appUrl || '') + '#demandes',
      abonnements: abos.map((a) => ({ id: a.id, endpoint: a.endpoint, keys: a.keys })),
    }),
  });
  if (!rep.ok) return false;
  const r = await rep.json().catch(() => ({}));
  for (const id of r.expires || []) backend.supprimerDoc(['reflex_foyers', foyer, 'abonnements', id]).catch(() => {});
  return true;
}

// État des demandes lu dans Reflex. Une demande effacée (traitée depuis plus de 30 jours) garde le dernier état connu.
export async function rafraichirStatuts(backend, foyer) {
  const ids = tous("SELECT DISTINCT demande FROM envoi_reflex WHERE demande IS NOT NULL AND COALESCE(statut, 'attente') = 'attente'").map((e) => e.demande);
  let change = false;
  for (const id of ids) {
    const d = await backend.lireDoc(['reflex_foyers', foyer, 'demandes', id]).catch(() => null);
    if (d?.statut && d.statut !== 'attente') {
      executer('UPDATE envoi_reflex SET statut = ?, maj = ? WHERE demande = ?', [d.statut, new Date().toISOString(), id]);
      change = true;
    }
  }
  return change;
}
