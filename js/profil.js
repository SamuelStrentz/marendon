// Profil métabolique : même logique que le tableur (Mifflin-St Jeor, NEAT par les pas, EAT, EPOC 10 %, TEF 10 %).
import { tous, un, executer } from './db.js';
import { fmt, el, dateIso } from './util.js';

export const MESURES = [
  ['poids', 'Poids', 'kg'], ['cou', 'Cou', 'cm'], ['epaules', 'Épaules', 'cm'], ['poitrine', 'Poitrine', 'cm'],
  ['tour_taille', 'Taille', 'cm'], ['bourrelet', 'Bourrelet', 'cm'], ['hanches', 'Bassin', 'cm'], ['cuisse', 'Cuisse', 'cm'],
];
const CLES_MESURES = MESURES.map(m => m[0]);
const NUM = ['taille', 'pas', 'kcal_pas', 'course_km', 'kcal_km', 'sport_kcal', 'poids_cible', 'rythme', 'prot_kg', 'lip_kg', ...CLES_MESURES];

export function lireProfil() {
  const p = {};
  for (const { cle, valeur } of tous('SELECT cle, valeur FROM profil')) {
    p[cle] = NUM.includes(cle) ? (valeur === '' || valeur == null ? null : Number(valeur)) : valeur;
  }
  p.avec_tef = p.avec_tef === '1';
  p.chambreur = p.chambreur === '1';
  return p;
}

export function enregistrer(cle, valeur) {
  executer('INSERT INTO profil(cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur', [cle, valeur ?? '']);
  if (CLES_MESURES.includes(cle)) {
    // Historique : une valeur par jour et par mesure
    const jour = dateIso(new Date());
    const v = parseFloat(String(valeur).replace(',', '.'));
    if (v > 0) executer('INSERT INTO mesure(date, cle, valeur) VALUES (?, ?, ?) ON CONFLICT(date, cle) DO UPDATE SET valeur = excluded.valeur', [jour, cle, v]);
    else executer('DELETE FROM mesure WHERE date = ? AND cle = ?', [jour, cle]);
  }
}

// Première ouverture après la mise à jour : on amorce l'historique avec les valeurs déjà saisies
function amorcerHistorique() {
  if (un('SELECT COUNT(*) AS n FROM mesure').n) return;
  const jour = dateIso(new Date());
  for (const { cle, valeur } of tous('SELECT cle, valeur FROM profil')) {
    const v = parseFloat(valeur);
    if (CLES_MESURES.includes(cle) && v > 0) executer('INSERT OR IGNORE INTO mesure(date, cle, valeur) VALUES (?, ?, ?)', [jour, cle, v]);
  }
}

// Objectif d'un jour donné : si tu saisis tes activités, elles remplacent la moyenne « sport » du profil
// Pas saisis pour le jour : ils remplacent les pas habituels du profil dans le calcul du NEAT
export function objectifDuJour(res, p, kcalActivites, modeReel, pasReels = null) {
  if (!res?.objectif) return null;
  const avecPas = pasReels != null;
  if (!modeReel && !avecPas) return { objectif: res.objectif, prot: res.prot, lip: res.lip, gluc: res.gluc, ajuste: false };
  const neat = avecPas ? pasReels * res.kcal_pas : res.neat;
  let depense = res.bmr + neat + (modeReel ? kcalActivites * 1.1 : res.eat + res.epoc);     // activités : + EPOC 10 %
  if (p.avec_tef) depense *= 1.1;
  const objectif = Math.round(depense - res.deficit);
  return { objectif, prot: res.prot, lip: res.lip, gluc: Math.max(0, Math.round((objectif - res.prot * 4 - res.lip * 9) / 4)),
    ajuste: true, modeReel, sport: modeReel ? Math.round(kcalActivites) : null, pas: avecPas ? pasReels : null, ecartPas: avecPas ? Math.round(neat - res.neat) : 0 };
}

// Estimé (profil) et réalisé (pas et activités saisis) sur les 30 derniers jours
export function estimeRealise(p, res) {
  const d = new Date(); d.setDate(d.getDate() - 29);
  const debut = dateIso(d);
  const pas = un("SELECT COUNT(*) AS n, AVG(valeur) AS moy FROM mesure WHERE cle = 'pas' AND date >= ?", [debut]);
  const act = un('SELECT COUNT(*) AS n, COALESCE(SUM(kcal), 0) AS kcal, COUNT(DISTINCT date) AS jours FROM activite WHERE date >= ?', [debut]);
  return {
    joursPas: pas.n, pasEstime: p.pas || 0, pasReel: pas.n ? Math.round(pas.moy) : null,
    neatEstime: res.neat ?? null, neatReel: pas.n && res.kcal_pas ? Math.round(pas.moy * res.kcal_pas) : null,
    nbActivites: act.n, sportEstime: res.eat != null ? Math.round(res.eat + res.epoc) : null, sportReel: act.n ? Math.round(act.kcal * 1.1 / 30) : null,
  };
}

export function age(naissance, ref = new Date()) {
  if (!naissance) return null;
  const n = new Date(naissance + 'T00:00:00');
  if (isNaN(n)) return null;
  let a = ref.getFullYear() - n.getFullYear();
  const m = ref.getMonth() - n.getMonth();
  if (m < 0 || (m === 0 && ref.getDate() < n.getDate())) a--;
  return a;
}

const r = (x, d = 0) => (x == null || !isFinite(x)) ? null : Math.round(x * 10 ** d) / 10 ** d;

export function calculer(p) {
  const res = { age: age(p.naissance) };
  const { taille, poids, sexe } = p;
  const complet = taille > 0 && poids > 0 && res.age != null && (sexe === 'H' || sexe === 'F');
  res.complet = complet;
  if (!(taille > 0 && poids > 0)) return res;

  res.imc = r(poids / (taille * taille) * 10000, 1);
  if (!complet) return res;

  res.bmr_mifflin = r(10 * poids + 6.25 * taille - 5 * res.age + (sexe === 'H' ? 5 : -161));

  // Masse grasse (US Navy, cm)
  const { cou, tour_taille, hanches } = p;
  let mg = null;
  if (sexe === 'H' && cou > 0 && tour_taille > cou) {
    mg = 495 / (1.0324 - 0.19077 * Math.log10(tour_taille - cou) + 0.15456 * Math.log10(taille)) - 450;
  } else if (sexe === 'F' && cou > 0 && tour_taille > 0 && hanches > 0 && tour_taille + hanches > cou) {
    mg = 495 / (1.29579 - 0.35004 * Math.log10(tour_taille + hanches - cou) + 0.22100 * Math.log10(taille)) - 450;
  }
  if (mg != null && mg > 2 && mg < 70) {
    res.mg = r(mg, 1);
    res.masse_maigre = r(poids * (1 - mg / 100), 1);
    res.bmr_katch = r(370 + 21.6 * res.masse_maigre);
  }
  res.bmr_ref = (p.bmr_ref === 'katch' && res.bmr_katch) ? 'katch' : 'mifflin';
  res.bmr = res.bmr_ref === 'katch' ? res.bmr_katch : res.bmr_mifflin;

  // Activité
  res.kcal_pas = p.kcal_pas > 0 ? p.kcal_pas : r(poids * 0.00055, 3);
  res.kcal_km = p.kcal_km > 0 ? p.kcal_km : r(poids * 1.05);
  res.neat = r((p.pas || 0) * res.kcal_pas);
  res.eat = r(((p.course_km || 0) * res.kcal_km + (p.sport_kcal || 0)) / 7);
  res.epoc = r(res.eat * 0.1);
  res.tdae = res.neat + res.eat + res.epoc;
  res.tdee = res.bmr + res.tdae;
  res.tef = r(res.tdee * 0.1);
  res.tdee_tef = res.tdee + res.tef;
  // PAL au sens FAO/OMS : dépense totale (effet thermique des aliments compris) ÷ métabolisme de base
  res.pal = r(res.tdee_tef / res.bmr, 2);
  res.eau = sexe === 'H' ? 2.5 : 2.0;

  // Objectif
  res.depense_ref = p.avec_tef ? res.tdee_tef : res.tdee;
  const rythme = p.rythme ?? 0;
  res.deficit = r(rythme * 7700 / 7);
  res.objectif = r(res.depense_ref - res.deficit);
  const poidsRef = p.poids_cible > 0 ? p.poids_cible : poids;
  const protKg = p.prot_kg > 0 ? p.prot_kg : 1.8;
  const lipKg = p.lip_kg > 0 ? p.lip_kg : 0.9;
  res.prot = r(protKg * poidsRef);
  res.lip = r(lipKg * poidsRef);
  res.gluc = Math.max(0, r((res.objectif - res.prot * 4 - res.lip * 9) / 4));
  if (p.poids_cible > 0 && rythme > 0 && poids > p.poids_cible) {
    res.semaines = Math.ceil((poids - p.poids_cible) / rythme);
    const d = new Date(); d.setDate(d.getDate() + res.semaines * 7);
    res.date_cible = d;
  }
  return res;
}

export function niveauImc(imc) {
  if (imc < 18.5) return 'Maigreur';
  if (imc < 25) return 'Corpulence normale';
  if (imc < 30) return 'Surpoids';
  if (imc < 35) return 'Obésité modérée';
  if (imc < 40) return 'Obésité sévère';
  return 'Obésité morbide';
}
// Repères FAO/OMS/UNU (2001)
export function niveauPal(pal) {
  if (pal < 1.4) return 'Inactif';
  if (pal < 1.7) return 'Légèrement actif';
  if (pal < 2) return 'Actif';
  return 'Très actif';
}

// ---------- Interface ----------
let auChangement = () => {};

export function initProfil(onChange) {
  auChangement = onChange;
  amorcerHistorique();
  const form = document.getElementById('form-profil');
  const p = lireProfil();

  for (const input of form.querySelectorAll('input[name]')) {
    const v = p[input.name];
    if (input.type === 'checkbox') input.checked = !!v;
    else if (v != null) input.value = v;
    const evt = input.type === 'checkbox' ? 'change' : 'input';
    input.addEventListener(evt, () => {
      enregistrer(input.name, input.type === 'checkbox' ? (input.checked ? '1' : '0') : input.value.trim());
      rafraichir();
    });
  }
  for (const seg of form.querySelectorAll('.segment')) {
    const nom = seg.dataset.name;
    const defaut = { rythme: '0', bmr_ref: 'mifflin' }[nom];
    marquer(seg, p[nom] != null ? String(p[nom]) : defaut);
    seg.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      marquer(seg, b.dataset.v);
      enregistrer(nom, b.dataset.v);
      rafraichir();
    });
  }
  rafraichir();
}

function marquer(seg, v) {
  for (const b of seg.children) b.classList.toggle('actif', b.dataset.v === v);
}

function rafraichir() {
  const p = lireProfil();
  const res = calculer(p);
  // Estimations affichées en grisé quand le champ est vide
  const form = document.getElementById('form-profil');
  form.kcal_pas.placeholder = res.kcal_pas ? fmt(res.kcal_pas, 3) : '';
  form.kcal_km.placeholder = res.kcal_km ? fmt(res.kcal_km) : '';
  const katch = form.querySelector('[data-name=bmr_ref] [data-v=katch]');
  katch.disabled = !res.bmr_katch;
  if (!res.bmr_katch && p.bmr_ref === 'katch') marquer(katch.parentNode, 'mifflin');
  afficherResultats(p, res);
  afficherResumes(p, res);
  afficherEstimeRealise(p, res);
  auChangement(res, p);
}

function tuile(sigle, valeur, unite, def, large = false) {
  return `<div class="tuile${large ? ' large' : ''}"><div class="sigle">${sigle}</div><div class="v">${valeur ?? '—'}${valeur != null && unite ? ` <small>${unite}</small>` : ''}</div>${def ? `<div class="def">${def}</div>` : ''}</div>`;
}

function afficherResultats(p, res) {
  const zone = document.getElementById('resultats');
  if (!res.complet) {
    zone.innerHTML = `<p class="vide">Renseigne ta date de naissance, ton sexe, ta taille et ton poids pour lancer le calcul.</p>`;
    return;
  }
  let obj = `<div class="objectif">
    <div class="grand">${fmt(res.objectif)} <small>kcal / jour</small></div>
    <p>${res.deficit > 0 ? `Dépense ${fmt(res.depense_ref)} kcal − déficit ${fmt(res.deficit)} kcal` : 'Maintien du poids'}</p>
    <div class="repartition">
      <div><b>${fmt(res.prot)} g</b>protéines</div>
      <div><b>${fmt(res.gluc)} g</b>glucides</div>
      <div><b>${fmt(res.lip)} g</b>lipides</div>
    </div>
    ${res.date_cible ? `<p style="margin-top:10px">${fmt(p.poids_cible, 1)} kg visés vers ${res.date_cible.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })} (≈ ${res.semaines} semaines)</p>` : ''}
  </div>`;
  if (res.objectif < res.bmr) obj += `<p class="note">L'objectif passe sous ton métabolisme de base (${fmt(res.bmr)} kcal). Un rythme plus doux est plus facile à tenir.</p>`;

  zone.innerHTML = `    ${obj}
    <div class="tuiles">
      ${tuile('IMC', fmt(res.imc, 1), '', niveauImc(res.imc))}
      ${tuile('ÂGE', res.age, 'ans', '')}
      ${tuile('BMR', fmt(res.bmr), 'kcal', res.bmr_ref === 'katch' ? 'Métabolisme de base (Katch-McArdle)' : 'Métabolisme de base (Mifflin-St Jeor)')}
      ${tuile('PAL', fmt(res.pal, 2), '', `${niveauPal(res.pal)} · 1,4 → 1,69 léger, 1,7 → 1,99 actif, 2+ très actif`)}
      ${tuile('NEAT', fmt(res.neat), 'kcal', `Activité hors sport (${fmt(p.pas || 0)} pas)`)}
      ${tuile('EAT', fmt(res.eat), 'kcal', 'Sport, moyenne par jour')}
      ${tuile('EPOC', fmt(res.epoc), 'kcal', 'Dépense post-effort (10 % de l\'EAT)')}
      ${tuile('TDAE', fmt(res.tdae), 'kcal', 'Dépense liée à l\'activité')}
      ${tuile('TDEE', fmt(res.tdee), 'kcal', 'Dépense totale journalière')}
      ${tuile('TEF', fmt(res.tef), 'kcal', 'Effet thermique des aliments (10 %)')}
      ${tuile('TDEE + TEF', fmt(res.tdee_tef), 'kcal', '', true)}
      ${res.mg != null ? tuile('MASSE GRASSE', fmt(res.mg, 1), '%', `Masse maigre ${fmt(res.masse_maigre, 1)} kg`) : ''}
      ${res.bmr_katch ? tuile('BMR KATCH', fmt(res.bmr_katch), 'kcal', 'Selon la masse maigre') : ''}
      ${tuile('EAU', fmt(res.eau, 1), 'L / jour', 'Apport total conseillé (EFSA)', res.mg == null)}
    </div>`;
}

export function rafraichirProfil() {
  const form = document.getElementById('form-profil');
  const p = lireProfil();
  for (const input of form.querySelectorAll('input[name]')) {
    if (input.type !== 'checkbox' && document.activeElement !== input) input.value = p[input.name] ?? '';
  }
  rafraichir();
}

// Rafraîchit seulement le bloc « Estimé ou réalisé » (après une saisie de pas ou d'activité)
export function rafraichirEstimeRealise() {
  const p = lireProfil();
  afficherEstimeRealise(p, calculer(p));
}

function afficherEstimeRealise(p, res) {
  const zone = document.getElementById('estime-realise');
  if (!zone) return;
  const e = estimeRealise(p, res);
  const ecart = (est, reel) => {
    if (reel == null || !est) return '<span class="ecart">—</span>';
    const pct = Math.round((reel - est) / est * 100);
    return `<span class="ecart ${pct < -10 ? 'moins' : pct > 10 ? 'plus' : ''}">${pct > 0 ? '+' : pct < 0 ? '−' : ''}${fmt(Math.abs(pct))} %</span>`;
  };
  const ligne = (nom, est, reel, unite, aide) => `<div class="er-ligne"><span>${nom}<small>${aide}</small></span>
    <span>${est != null ? fmt(est) : '—'}</span><span>${reel != null ? fmt(reel) : '—'}</span>${ecart(est, reel)}</div>`;
  zone.innerHTML = `<h3 class="sous-titre">Estimé ou réalisé <small>(30 derniers jours)</small></h3>
    <div class="er-ligne er-tete"><span></span><span>Estimé</span><span>Réalisé</span><span>Écart</span></div>
    ${ligne('Pas par jour', e.pasEstime || null, e.pasReel, 'pas', e.joursPas ? `${e.joursPas} jour${e.joursPas > 1 ? 's' : ''} saisi${e.joursPas > 1 ? 's' : ''}` : 'aucun jour saisi')}
    ${ligne('Activité hors sport', e.neatEstime, e.neatReel, 'kcal', 'kcal par jour (NEAT)')}
    ${ligne('Sport', e.sportEstime, e.sportReel, 'kcal', e.nbActivites ? `kcal par jour · ${e.nbActivites} activité${e.nbActivites > 1 ? 's' : ''}` : 'kcal par jour · aucune activité')}
    <p class="aide">Les pas réalisés sont la moyenne des jours où tu les as saisis sur l'accueil. Le sport réalisé répartit tes activités des 30 derniers jours sur 30 jours.</p>`;
}

function afficherResumes(p, res) {
  const t = (id, txt) => { document.getElementById(id).textContent = txt; };
  t('resume-identite', [p.prenom, res.age != null ? `${res.age} ans` : null, p.poids ? `${fmt(p.poids, 1)} kg` : null].filter(Boolean).join(' · ') || 'À compléter');
  t('resume-activite', [p.pas ? `${fmt(p.pas)} pas` : null, p.course_km ? `${fmt(p.course_km)} km/sem` : null].filter(Boolean).join(' · ') || '—');
  const nbMes = MESURES.slice(1).filter(([c]) => p[c] > 0).length;
  t('resume-mensurations', res.mg != null ? `${fmt(res.mg, 1)} % de masse grasse` : nbMes ? `${nbMes} mesure${nbMes > 1 ? 's' : ''}` : 'Optionnel');
  t('resume-objectif', p.poids_cible ? `${fmt(p.poids_cible, 1)} kg · ${p.rythme > 0 ? `−${fmt(p.rythme, 2)} kg/sem` : 'maintien'}` : (p.rythme > 0 ? `−${fmt(p.rythme, 2)} kg/sem` : 'Maintien'));
  t('resume-resultats', res.objectif ? `${fmt(res.objectif)} kcal / jour` : 'À compléter');
}
