import * as db from './db.js';
import * as N from './nutrition.js';
import { initProfil, objectifDuJour, rafraichirProfil, rafraichirEstimeRealise, enregistrer as enregistrerProfil } from './profil.js';
import { recommandations } from './reco.js';
import { initStats, afficherStats } from './stats.js';
import { fmt, el, dateIso, libelleJour, toast } from './util.js';
import { ouvrirScan } from './scan.js';
import { celebrer } from './anim.js';
import * as sync from './sync.js';
import { store } from './store.js';
import * as R from './reflex.js';
import * as Rappels from './rappels.js';
import { lireProfil } from './profil.js';

const VERSION_APPLI = '0.10';
const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
let fbUser = null, signOutFn = null;

const $ = id => document.getElementById(id);
const NB_ECRANS = 4;
const ACCUEIL = 1, PROFIL = 2, STATS = 3;
const etat = {
  date: dateIso(new Date()),
  ecran: ACCUEIL,
  profil: null,        // résultat du calcul métabolique
  p: {},               // valeurs saisies dans le profil
  activite: null,      // activité en cours d'édition
  repas: null,         // repas ouvert
  feuille: null,       // { aliment, libelle, onValider, onSupprimer }
  recette: null,       // brouillon de recette en cours d'édition
};

// ================= Démarrage =================
async function demarrer() {
  try {
    await db.ouvrir(t => { $('chargement-texte').textContent = t; });
  } catch (e) {
    $('chargement-texte').textContent = "Impossible d'ouvrir la base : " + e.message;
    return;
  }
  $('chargement').hidden = true;
  $('app').hidden = false;
  allerA(ACCUEIL, false);
  initProfil((res, p) => { etat.profil = res; etat.p = p; afficherAccueil(); });
  initStats({ objectifDuJour: date => objectifsDe(date), pastille: pastilleNutriment });
  initSwipe();
  initAccueil();
  initRepas();
  initRecettes();
  initFeuille();
  initActivites();
  initAlimentPerso();
  initPesee();
  initDonnees();
  initReflex();
  initRappels();
  sync.surDistant(rafraichirTout);
  window.addEventListener('macroc-erreur', e => toast('Synchro : ' + e.detail));
  const config = await chargerConfig();
  if (config) { sync.attendre(); startFirebase(config); }
  afficherCompte();
  $('version-appli').textContent = 'Macroc version ' + VERSION_APPLI;
  $('bandeau-logo').onclick = () => { if (!etat.repas && $('page-recette').hidden) allerA(ACCUEIL); };
  window.addEventListener('popstate', retourArriere);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') db.sauverMaintenant();
  });
  if ('serviceWorker' in navigator) {
    // Nouvelle version déployée : on recharge une fois pour l'utiliser tout de suite
    const avaitUnSw = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (avaitUnSw && !sessionStorage.getItem('maj')) { sessionStorage.setItem('maj', '1'); location.reload(); }
    });
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

// ================= Compte Google et synchronisation =================
async function chargerConfig() {
  // js/firebase-config.js n'est pas livré avec l'appli : absent ou à null = mode local
  try {
    const { firebaseConfig } = await import('./firebase-config.js');
    if (firebaseConfig && typeof firebaseConfig === 'object' && firebaseConfig.apiKey && firebaseConfig.projectId) return firebaseConfig;
  } catch { /* fichier absent */ }
  return null;
}

async function startFirebase(firebaseConfig) {
  try {
    const [appM, authM, fs] = await Promise.all([
      import(FIREBASE_SDK + 'firebase-app.js'), import(FIREBASE_SDK + 'firebase-auth.js'), import(FIREBASE_SDK + 'firebase-firestore.js'),
    ]);
    const app = appM.initializeApp(firebaseConfig);
    const fdb = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }), ignoreUndefinedProperties: true });
    const auth = authM.getAuth(app);
    authM.getRedirectResult(auth).catch((e) => { $('login-err').textContent = e.message; });
    $('login-btn').onclick = async () => {
      const p = new authM.GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account' });
      try { await authM.signInWithPopup(auth, p); } catch (e) {
        if (/popup/.test(e.code || '')) authM.signInWithRedirect(auth, p); else $('login-err').textContent = e.message;
      }
    };
    signOutFn = () => authM.signOut(auth).then(() => location.reload());
    authM.onAuthStateChanged(auth, (u) => {
      if (u) {
        if (fbUser?.uid !== u.uid) {
          fbUser = u;
          const cleFoyer = 'macroc.foyer.' + u.uid;
          const foyerConnu = localStorage.getItem(cleFoyer) || null;
          const nouveau = () => store.firebase(fs, fdb, ['macroc_users', u.uid]);
          const b = nouveau();
          sync.demarrer(b, u.uid, foyerConnu);
          // Foyer Reflex (même compte Google) : le catalogue de recettes et d'aliments est partagé avec lui
          R.lireFoyer(b, u.uid).then((foyer) => {
            if (foyer === foyerConnu || fbUser?.uid !== u.uid) return;
            if (foyer) localStorage.setItem(cleFoyer, foyer); else localStorage.removeItem(cleFoyer);
            sync.demarrer(nouveau(), u.uid, foyer);
            if (foyer) toast('Catalogue partagé avec ton foyer Reflex');
          }).catch((e) => console.warn('Foyer Reflex', e));
        }
        $('login').hidden = true;
      } else { fbUser = null; $('login').hidden = false; }
      afficherCompte();
    });
  } catch (e) {
    console.error(e);
    if (localStorage.getItem('macroc.migration')) {
      // Déjà synchronisé sur ce téléphone : on continue avec la base locale, la synchro reprendra à la prochaine ouverture
      toast('Synchro indisponible (pas de réseau ?) : tes saisies partiront à la prochaine ouverture');
      return;
    }
    $('login').hidden = false;
    $('login-btn').hidden = true;
    $('login-err').textContent = "Impossible de charger Firebase (pas de réseau ?). Relance l'appli une fois connecté.";
  }
}

function afficherCompte() {
  const fb = sync.mode() === 'firebase';
  $('compte').innerHTML = fb
    ? `<p class="aide">☁️ <b>Synchronisé</b>${fbUser?.email ? ' · ' + fbUser.email.replace(/[<>&]/g, '') : ''}<br>Une copie reste sur le téléphone pour marcher hors ligne.</p>`
    : '<p class="aide">Tout est stocké sur ton téléphone. Exporte la base de temps en temps pour la sauvegarder.</p>';
  $('btn-deconnexion').hidden = !(fb && fbUser);
}

// Données reçues d'un autre appareil : on redessine ce qui est affiché
function rafraichirTout() {
  rafraichirProfil();
  afficherRappels();
  afficherAccueil();
  if (etat.repas) afficherRepas();
  if ($('page-recette').hidden) afficherListeRecettes();
  if (etat.ecran === STATS) afficherStats();
  if (!$('page-reflex').hidden) afficherReflex();
}

// ================= Navigation : recettes ← accueil → profil =================
function allerA(i, anime = true) {
  etat.ecran = i;
  $('app').scrollLeft = 0;
  $('ecrans').classList.toggle('glisse', !anime);
  $('ecrans').style.transform = `translateX(${-100 / NB_ECRANS * i}%)`;
  if (!anime) requestAnimationFrame(() => $('ecrans').classList.remove('glisse'));
  document.querySelectorAll('.point').forEach((p, k) => p.classList.toggle('actif', k === i));
  if (i === STATS) afficherStats();
}

function initSwipe() {
  const zone = $('ecrans');
  let x0 = 0, y0 = 0, dx = 0, suivi = null;
  zone.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; suivi = null;
  }, { passive: true });
  zone.addEventListener('touchmove', e => {
    const t = e.touches[0];
    const ddx = t.clientX - x0, ddy = t.clientY - y0;
    if (suivi === null && (Math.abs(ddx) > 8 || Math.abs(ddy) > 8)) {
      suivi = Math.abs(ddx) > Math.abs(ddy) * 1.3 && !e.target.closest('.recents');
      if (suivi) zone.classList.add('glisse');
    }
    if (!suivi) return;
    dx = ddx;
    if ((etat.ecran === 0 && dx > 0) || (etat.ecran === NB_ECRANS - 1 && dx < 0)) dx /= 4; // résistance aux bords
    zone.style.transform = `translateX(calc(${-100 / NB_ECRANS * etat.ecran}% + ${dx}px))`;
  }, { passive: true });
  zone.addEventListener('touchend', () => {
    if (!suivi) return;
    zone.classList.remove('glisse');
    const seuil = window.innerWidth * 0.2;
    if (dx < -seuil && etat.ecran < NB_ECRANS - 1) allerA(etat.ecran + 1);
    else if (dx > seuil && etat.ecran > 0) allerA(etat.ecran - 1);
    else allerA(etat.ecran);
    suivi = null;
  });
  document.querySelectorAll('.point').forEach(p => p.addEventListener('click', () => allerA(+p.dataset.ecran)));
}

// ================= Accueil =================
function initAccueil() {
  $('jour-prec').onclick = () => changerJour(-1);
  $('jour-suiv').onclick = () => changerJour(1);
  $('jour-libelle').onclick = () => { etat.date = dateIso(new Date()); afficherAccueil(); };
  $('bilan-sous').addEventListener('click', e => { if (e.target.closest('[data-aller-profil]')) allerA(PROFIL); });
  $('vignettes').addEventListener('click', e => {
    const v = e.target.closest('.vignette');
    if (!v) return;
    if (e.target.closest('.pastille')) {
      N.basculerRepas(etat.date, v.dataset.repas, v.classList.contains('eteinte'));
      afficherAccueil();
      return;
    }
    ouvrirRepas(v.dataset.repas);
  });
  $('micros-jour-bloc').addEventListener('toggle', () => { if ($('micros-jour-bloc').open) afficherMicros($('micros-jour'), N.micros(etat.date), true); });
  // Accueil : d'où viennent les calories, macros et micros de la journée
  for (const zone of [$('macros-jour'), $('micros-jour'), $('bilan-sous')]) {
    zone.addEventListener('click', e => {
      const c = e.target.closest('[data-code]');
      if (c) ouvrirTop(c.dataset.code, null);
    });
  }
}

function changerJour(delta) {
  const d = new Date(etat.date + 'T12:00:00');
  d.setDate(d.getDate() + delta);
  etat.date = dateIso(d);
  afficherAccueil();
}

// objectifs : cibles du profil (g/jour). Sans profil, les barres montrent la part de chaque macro dans l'énergie.
function macrosHtml(t, objectifs, afficherObjectif = true, cliquable = false) {
  const kcalMacros = (t.proteines * 4 + t.glucides * 4 + t.lipides * 9) || 1;
  const codes = { p: 'proteines', g: 'glucides', l: 'lipides' };
  const bloc = (cls, nom, val, obj, kcalG) => {
    const pct = obj ? val / obj * 100 : val * kcalG / kcalMacros * 100;
    const trop = obj && pct > 100 ? (pct - 100) / pct * 100 : 0;
    return `<div class="macro ${cls}${cliquable && val > 0 ? ' cliquable" data-code="' + codes[cls] : ''}">${nom}<b>${fmt(val)}${obj && afficherObjectif ? ` <small>/ ${fmt(obj)} g</small>` : ' <small>g</small>'}</b>
      <div class="mini"><i style="width:${trop ? 100 - trop : Math.min(100, pct || 0)}%"></i>${trop ? `<i class="trop" style="width:${trop}%"></i>` : ''}</div></div>`;
  };
  return bloc('p', 'Protéines', t.proteines, objectifs?.prot, 4)
    + bloc('g', 'Glucides', t.glucides, objectifs?.gluc, 4)
    + bloc('l', 'Lipides', t.lipides, objectifs?.lip, 9)
    + (t.alcool >= 0.5 ? `<div class="ligne-alcool">dont alcool : ${fmt(t.alcool)} g (${fmt(t.alcool * 7)} kcal)</div>` : '');
}

// Jauge en deux segments : la part dans l'objectif, puis le dépassement en rouge
function jauge(dans, depasse, valeur, objectif) {
  const total = Math.max(valeur, objectif) || 1;
  dans.style.width = Math.min(valeur, objectif) / total * 100 + '%';
  const trop = Math.max(0, valeur - objectif);
  depasse.style.width = trop / total * 100 + '%';
  depasse.hidden = !trop;
}

function objectifsDe(date) {
  return objectifDuJour(etat.profil, etat.p, N.kcalActivites(date), N.modeReel(date), N.pasDuJour(date));
}
function objectifs() {
  return objectifsDe(etat.date);
}

function afficherAccueil() {
  if ($('app').hidden) return;
  $('jour-libelle').textContent = libelleJour(etat.date);
  const { parRepas, actifs, jour } = N.totauxRepas(etat.date);
  const p = objectifs();

  if (p) {
    const reste = p.objectif - jour.kcal;
    $('total-kcal').textContent = fmt(Math.abs(reste));
    $('total-unite').textContent = reste >= 0 ? 'kcal restantes' : 'kcal en trop';
    $('bilan-total').classList.toggle('depasse', reste < 0);
    $('bilan-sous').innerHTML = `<span class="${jour.kcal > 0 ? 'cliquable-kcal' : ''}" data-code="kcal"><b>${fmt(jour.kcal)}</b> consommées</span> sur <b>${fmt(p.objectif)}</b>`;
    if (p.ajuste) {
      const morceaux = [];
      if (p.modeReel) morceaux.push(p.sport ? `+${fmt(p.sport)} kcal d'activité` : 'jour sans activité saisie');
      if (p.pas != null) morceaux.push(`${fmt(p.pas)} pas (${p.ecartPas >= 0 ? '+' : '−'}${fmt(Math.abs(p.ecartPas))} kcal)`);
      $('bilan-sous').innerHTML += `<span class="ajuste">objectif ajusté : ${morceaux.join(' · ')}</span>`;
    }
    jauge($('jauge-kcal'), $('jauge-depasse'), jour.kcal, p.objectif);
  } else {
    $('total-kcal').textContent = fmt(jour.kcal);
    $('total-unite').textContent = 'kcal consommées';
    $('bilan-total').classList.remove('depasse');
    $('bilan-sous').innerHTML = '<button class="lien" data-aller-profil>Compléter mon profil pour avoir un objectif →</button>';
    jauge($('jauge-kcal'), $('jauge-depasse'), 0, 1);
  }
  $('macros-jour').innerHTML = macrosHtml(jour, p, true, true);
  const comptee = N.journeeComptee(etat.date);
  $('journee-compte').classList.toggle('eteinte', !comptee);
  $('journee-compte').setAttribute('aria-checked', comptee);
  $('journee-texte').textContent = comptee ? 'Journée comptée' : 'Journée non comptée dans les stats';
  document.querySelector('#ecran-accueil .bilan').classList.toggle('exclu', !comptee);

  const envois = R.envoisDe([etat.date]);
  $('vignettes').innerHTML = N.REPAS.map(r => {
    const t = parRepas[r.cle];
    const envoi = envois.get(etat.date + '|' + r.cle);
    const n = t?.n ?? 0;
    const detail = n ? `${n} élément${n > 1 ? 's' : ''} · P ${fmt(t.proteines)} · G ${fmt(t.glucides)} · L ${fmt(t.lipides)}` : (r.cle === 'beuverie' ? 'Aucune boisson' : 'Rien pour le moment');
    return `<button class="vignette ${r.cle}${actifs[r.cle] ? '' : ' eteinte'}" data-repas="${r.cle}">
      <span class="ico">${r.ico}</span>
      <span class="txt"><span class="nom">${r.nom}</span><span class="detail">${envoi ? '<span class="envoye">✓ Reflex</span> · ' : ''}${actifs[r.cle] ? detail : 'Non compté dans le total'}</span></span>
      <span class="kcal">${fmt(t?.kcal ?? 0)} <small>kcal</small></span>
      <span class="pastille" role="switch" aria-checked="${actifs[r.cle]}" aria-label="Compter ${r.nom} dans le total"></span>
    </button>`;
  }).join('');
  $('btn-reflex').hidden = sync.mode() !== 'firebase';
  if ($('micros-jour-bloc').open) afficherMicros($('micros-jour'), N.micros(etat.date), true);
  afficherActivites();
  afficherRecos();
}

function afficherRecos() {
  const aujourdhui = dateIso(new Date());
  const { assez, liste } = recommandations(aujourdhui, objectifsDe);
  $('recos').hidden = !assez || etat.date !== aujourdhui;
  if (!assez) return;
  $('recos-nb').textContent = liste.length || '✓';
  $('recos-nb').classList.toggle('ok', !liste.length);
  $('recos-resume').textContent = liste.length ? liste[0].titre : 'Rien à signaler, tes derniers jours sont équilibrés';
  $('recos-liste').innerHTML = liste.length ? liste.map(r => `<div class="reco niveau-${r.niveau}">
      <b>${el(r.titre)}</b>${r.texte ? `<p>${el(r.texte)}</p>` : ''}
      ${r.aliments?.length ? `<div class="reco-aliments${r.reduire ? ' reduire' : ''}"><small>${el(r.titreAliments)}</small>${r.aliments.map(a => `<span class="puce">${el(a)}</span>`).join('')}</div>` : ''}
    </div>`).join('') + '<p class="couverture">Calculé sur tes derniers jours complets (au moins 2 repas saisis).</p>'
    : '<p class="couverture">Calories, macros, fibres, sel et micronutriments sont dans les clous sur tes derniers jours complets.</p>';
}

// Pastille : vert = bonne dose ; gris = pas encore atteint ; orange = plafond de sécurité dépassé ; rouge = à limiter, dépassé
function pastilleNutriment(l, kcalObjectif, retinol = 0) {
  if (!l.sens) return '';
  let etatP;
  if (l.sens === 'limiter') {
    const max = l.maxi * (l.echelle && kcalObjectif ? kcalObjectif / 2000 : 1);
    etatP = l.total <= max ? 'vert' : 'rouge';
  } else {
    const valeurPlafond = l.code === 'vit_a' ? retinol : l.total;
    const mini = l.mini ?? l.ar;
    if (l.sens === 'plafond' && valeurPlafond > l.maxi) etatP = 'orange';
    else etatP = mini && l.total >= mini ? 'vert' : 'gris';
  }
  const titres = { vert: 'Bonne dose', gris: 'Pas encore atteint', orange: 'Au-dessus du plafond de sécurité', rouge: 'Au-dessus du maximum conseillé' };
  return `<i class="pastille-n ${etatP}" title="${titres[etatP]}"></i>`;
}

function afficherMicros(zone, { lignes, nItems, nScannes }, cliquable = false) {
  if (!nItems) { zone.innerHTML = '<p class="couverture">Rien de saisi.</p>'; return; }
  const retinol = lignes.find(l => l.code === 'retinol')?.total ?? 0;
  lignes = lignes.filter(l => l.code !== 'retinol');
  const kcalObjectif = objectifs()?.objectif;
  const groupes = [
    ['Autres', l => !['mineral', 'vitamine'].includes(l.categorie)],
    ['Minéraux', l => l.categorie === 'mineral'],
    ['Vitamines', l => l.categorie === 'vitamine'],
  ];
  let html = nScannes ? '<p class="couverture">Certains produits scannés ne détaillent pas tous leurs micronutriments : les totaux peuvent être sous-estimés.</p>' : '';
  for (const [titre, f] of groupes) {
    const ls = lignes.filter(f);
    if (!ls.length) continue;
    html += `<div class="micros-groupe"><h4>${titre}</h4>` + ls.map(l => {
      const pct = l.ar ? l.total / l.ar * 100 : null;
      const dec = l.total < 10 ? (l.total < 1 ? 2 : 1) : 0;
      return `<div class="micro${cliquable && l.total > 0 ? ' cliquable" data-code="' + l.code : ''}"><span>${el(l.nom)}</span><span class="val">${pastilleNutriment(l, kcalObjectif, retinol)}${fmt(l.total, dec)} ${l.unite}${pct != null ? ` · ${fmt(pct)} %` : ''}</span>
        ${pct != null ? `<span class="barre"><i style="width:${Math.min(100, pct)}%"></i></span>` : ''}</div>`;
    }).join('') + '</div>';
  }
  html += '<p class="couverture">% des apports de référence (règlement UE 1169/2011). Pastille : <i class="pastille-n vert"></i> bonne dose · <i class="pastille-n gris"></i> pas encore atteint · <i class="pastille-n orange"></i> plafond de sécurité dépassé · <i class="pastille-n rouge"></i> à limiter, maximum dépassé.</p>';
  zone.innerHTML = html;
}

// ================= Recherche (repas et recettes) =================
function badges(a) {
  return (a.source === 'recette' ? '<span class="badge recette">recette</span>' : '')
    + (a.source === 'perso' ? '<span class="badge perso">perso</span>' : '')
    + (a.source === 'bk' ? '<span class="badge bk">BK</span>' : '')
    + (a.source === 'off' ? '<span class="badge off">scanné</span>' : '')
    + (N.deSaison(a.saison) ? '<span class="badge saison">de saison</span>' : '');
}

function brancherRecherche({ champ, zone, masquer, exclure = () => 0, surChoix }) {
  zone.addEventListener('click', e => {
    const c = e.target.closest('[data-creer]');
    if (c) ouvrirAlimentPerso({ nom: champ.value.trim(), ensuite: id => { champ.value = ''; lancer(); surChoix(id, true); } });
  });
  let minuteur;
  const lancer = () => {
    const q = champ.value.trim();
    masquer.forEach(e => { e.hidden = !!q; });
    zone.hidden = !q;
    if (!q) return;
    const { principaux, ciqual } = N.rechercher(q, exclure());
    const ligne = a => `
      <button class="ligne" data-aliment="${a.id}">
        <span class="txt"><span class="nom">${el(a.nom_court || a.nom)}${badges(a)}</span>
          <span class="sec">${el(a.source === 'off' ? (a.marque || 'Open Food Facts') : a.source === 'recette' ? 'Mes recettes' : a.source === 'perso' ? (a.marque || 'Mes aliments') : a.source === 'bk' ? `Burger King · ${a.groupe}` : (a.nom_court ? a.nom : a.famille || ''))}</span></span>
        <span class="droite">${fmt(a.kcal)}<small>${a.par_portion ? 'kcal/portion' : 'kcal/100 g'}</small></span>
      </button>`;
    zone.innerHTML = (principaux.length ? principaux.map(ligne).join('') : '')
      + (ciqual.length ? `<h3 class="sous-titre">Aussi dans Ciqual</h3>${ciqual.map(ligne).join('')}` : '')
      + (!principaux.length && !ciqual.length ? '<p class="vide-liste">Aucun résultat.</p>' : '');
    zone.innerHTML += `<button class="ligne creer" data-creer><span class="txt"><span class="nom">＋ Créer l'aliment « ${el(q)} »</span><span class="sec">Avec les valeurs de l'emballage ou de ta recette</span></span></button>`;
  };
  champ.addEventListener('input', () => { clearTimeout(minuteur); minuteur = setTimeout(lancer, 120); });
  zone.addEventListener('click', e => {
    const l = e.target.closest('[data-aliment]');
    if (l) surChoix(+l.dataset.aliment);
  });
  return { vider: () => { champ.value = ''; lancer(); } };
}

// ================= Page repas =================
let rechercheRepas;

function initRepas() {
  $('page-repas').querySelector('[data-fermer]').onclick = () => history.back();
  rechercheRepas = brancherRecherche({
    champ: $('recherche'), zone: $('resultats-recherche'), masquer: [$('repas-vue')],
    surChoix: (id, remplacer = false) => ouvrirFeuilleRepas({ alimentId: id, remplacer }),
  });
  $('recents').addEventListener('click', e => {
    const b = e.target.closest('[data-aliment]');
    if (b) ouvrirFeuilleRepas({ alimentId: +b.dataset.aliment, grammes: +b.dataset.g || null, libelle: b.dataset.lib || null });
  });
  $('repas-items').addEventListener('click', e => {
    const l = e.target.closest('[data-journal]');
    if (l) ouvrirFeuilleRepas({ alimentId: +l.dataset.aliment, journalId: +l.dataset.journal, grammes: +l.dataset.g, libelle: l.dataset.lib || null });
  });
  $('suggestions').addEventListener('click', e => {
    const f = e.target.closest('.format');
    if (!f) return;
    N.ajouter(etat.date, etat.repas, +f.dataset.aliment, +f.dataset.g, f.dataset.lib);
    celebrerAjout(+f.dataset.aliment);
    afficherRepas();
  });
  $('micros-repas-bloc').addEventListener('toggle', () => { if ($('micros-repas-bloc').open) afficherMicros($('micros-repas'), N.micros(etat.date, etat.repas), true); });
  // Détail du repas : d'où viennent les calories, macros et micros
  for (const zone of [$('repas-macros'), $('micros-repas'), $('repas-kcal')]) {
    zone.addEventListener('click', e => {
      const c = e.target.closest('[data-code]');
      if (c) ouvrirTop(c.dataset.code);
    });
  }
  $('top-fermer').onclick = () => history.back();
  $('btn-scan').onclick = () => ouvrirScan({
    surProduit: a => ouvrirFeuilleRepas({ alimentId: a.id, remplacer: true }),
    surInconnu: ({ ean, nom, marque }) => ouvrirAlimentPerso({ ean, nom, marque, remplacer: true, ensuite: id => ouvrirFeuilleRepas({ alimentId: id, remplacer: true }) }),
  });
}

function ouvrirRepas(cle) {
  etat.repas = cle;
  rechercheRepas.vider();
  $('micros-repas-bloc').open = false;
  $('page-repas').hidden = false;
  $('page-repas').querySelector('.page-contenu').scrollTop = 0;
  history.pushState({ vue: 'repas' }, '');
  afficherRepas();
}

function fermerRepas() {
  $('page-repas').hidden = true;
  etat.repas = null;
  afficherAccueil();
}

function afficherRepas() {
  const r = N.REPAS.find(x => x.cle === etat.repas);
  const t = N.totalRepas(etat.date, etat.repas);
  const items = N.itemsRepas(etat.date, etat.repas);
  $('repas-titre').textContent = r.nom;
  $('repas-kcal').textContent = `${fmt(t.kcal)} kcal · ${libelleJour(etat.date).toLowerCase()}`;
  $('repas-macros').innerHTML = macrosHtml(t, objectifs(), false, true);
  $('repas-kcal').dataset.code = 'kcal';
  $('repas-kcal').classList.toggle('cliquable', t.kcal > 0);

  // Ce qui est déjà dans le repas (pour colorer en vert)
  const dansRepas = new Set(items.map(i => i.aliment_id));
  const nbParFormat = {};
  for (const i of items) { const k = `${i.aliment_id}|${i.libelle_portion}`; nbParFormat[k] = (nbParFormat[k] || 0) + 1; }

  // Suggestions : petit-déjeuner et beuverie
  const sugg = N.suggestions(etat.repas);
  $('suggestions').hidden = !sugg.length;
  if (sugg.length) {
    const parCat = new Map();
    for (const s of sugg) {
      if (!parCat.has(s.categorie)) parCat.set(s.categorie, new Map());
      const cat = parCat.get(s.categorie);
      if (!cat.has(s.nom)) cat.set(s.nom, []);
      cat.get(s.nom).push(s);
    }
    $('suggestions').innerHTML = `<h3 class="sous-titre">${etat.repas === 'beuverie' ? 'Boissons' : 'Les classiques'}</h3>` + [...parCat].map(([cat, noms]) =>
      `<div class="sugg-cat"><h4 class="sous-cat">${el(cat)}</h4>` + [...noms].map(([nom, formats]) =>
        `<div class="sugg"><div class="nom">${el(nom)}</div><div class="formats">` + formats.map(f => {
          const nb = nbParFormat[`${f.aliment_id}|${f.libelle}`] || 0;
          return `<button class="format${nb ? ' pris' : ''}" data-aliment="${f.aliment_id}" data-g="${f.grammes}" data-lib="${el(f.libelle)}">${el(f.libelle)}<small>${fmt(f.kcal * f.grammes / 100)} kcal</small>${nb > 1 ? `<span class="nb">×${nb}</span>` : ''}</button>`;
        }).join('') + '</div></div>').join('') + '</div>').join('');
  }

  // Récents et recettes
  const rec = etat.repas === 'beuverie' ? [] : N.recents(etat.repas);
  const recettes = etat.repas === 'beuverie' ? [] : N.listeRecettes().filter(x => !rec.some(y => y.id === x.id)).slice(0, 8);
  const puce = (id, nom, g, lib) => `<button class="puce${dansRepas.has(id) ? ' pris' : ''}" data-aliment="${id}" data-g="${g ?? ''}" data-lib="${el(lib ?? '')}">${el(nom)}${g ? `<small>${lib && !lib.endsWith(' g') ? el(lib) : fmt(g) + ' g'}</small>` : ''}</button>`;
  $('recents').innerHTML = (rec.length ? `<h3 class="sous-titre">Récents</h3><div class="recents">${rec.map(a => puce(a.id, a.nom, a.grammes, a.libelle)).join('')}</div>` : '')
    + (recettes.length ? `<h3 class="sous-titre">Mes recettes</h3><div class="recents">${recettes.map(a => puce(a.id, a.nom, null, null)).join('')}</div>` : '');

  // Contenu du repas (en vert)
  $('titre-contenu').textContent = etat.repas === 'beuverie' ? 'Consommé' : 'Dans ce repas';
  $('repas-items').innerHTML = items.length ? items.map(i => `
    <button class="ligne ajoute" data-journal="${i.id}" data-aliment="${i.aliment_id}" data-g="${i.grammes}" data-lib="${el(i.libelle_portion ?? '')}">
      <span class="txt"><span class="nom">${el(i.nom_court || i.nom)}${i.source === 'recette' ? '<span class="badge recette">recette</span>' : ''}</span>
        <span class="sec">${i.par_portion ? `${fmt(i.grammes / 100, 2)} portion${i.grammes > 100 ? 's' : ''} · ` : (i.libelle_portion && !i.libelle_portion.endsWith(' g') ? el(i.libelle_portion) + ' · ' : '') + fmt(i.grammes) + ' g · '}P ${fmt(i.proteines)} · G ${fmt(i.glucides)} · L ${fmt(i.lipides)}</span></span>
      <span class="droite">${fmt(i.kcal)}<small>kcal</small></span>
    </button>`).join('') : `<p class="vide-liste">${sugg.length ? 'Choisis dans les classiques plus bas, cherche ou scanne.' : 'Cherche un aliment ou scanne un produit.'}</p>`;
  $('micros-repas-bloc').hidden = !items.length;
  if ($('micros-repas-bloc').open) afficherMicros($('micros-repas'), N.micros(etat.date, etat.repas), true);
}

// Petite fête à l'ajout ; en mode chambreur, on se fait taquiner sur le gras, le sucré et les gros dépassements
function celebrerAjout(alimentId) {
  if (etat.repas === 'beuverie') { celebrer('sante'); return; }
  if (etat.p.chambreur) {
    const a = N.aliment(alimentId);
    const grasOuSucre = a.plaisir || (a.lipides ?? 0) >= 20 || (a.sucres ?? 0) >= 15;
    const o = objectifs();
    const { jour } = N.totauxRepas(etat.date);
    const debordement = o && (jour.lipides > o.lip * 1.5 || jour.glucides > o.gluc * 1.5);
    if (grasOuSucre || debordement) { celebrer('chambre'); return; }
  }
  celebrer('croc');
}

// ================= D'où vient ce nutriment ? =================
// repas = null : depuis l'accueil, toute la journée
function ouvrirTop(code, repas = etat.repas) {
  const { nut, lignes, total, sansDonnee } = N.contributeurs(etat.date, repas, code);
  if (!nut || !lignes.length) return;
  const dec = v => v < 10 ? (v < 1 ? 2 : 1) : 0;
  $('top-titre').textContent = code === 'kcal' ? "D'où viennent les calories" : `D'où vient : ${nut.nom.replace(/^dont /, '')}`;
  $('top-info').textContent = `${fmt(total, dec(total))} ${nut.unite} ${repas ? 'dans ce repas' : 'sur la journée'}`
    + (nut.ar ? ` · ${fmt(total / nut.ar * 100)} % des apports de référence` : '')
    + (sansDonnee > 0 ? ` · ${sansDonnee} aliment${sansDonnee > 1 ? 's' : ''} sans donnée` : '');
  $('top-liste').innerHTML = lignes.map(l => {
    const part = total > 0 ? l.valeur / total * 100 : 0;
    return `<div class="top-ligne"><span>${el(l.nom)}</span>
      <span class="val">${fmt(l.valeur, dec(l.valeur))} ${nut.unite}<small>${fmt(part)} %</small></span>
      <span class="barre"><i style="width:${part}%"></i></span>
      <span class="sec">${repas ? '' : `${N.REPAS.find(r => r.cle === l.repas)?.nom} · `}${l.par_portion ? `${fmt(l.grammes / 100, 2)} portion${l.grammes > 100 ? 's' : ''}` : `${l.libelle_portion && !l.libelle_portion.endsWith(' g') ? el(l.libelle_portion) + ' · ' : ''}${fmt(l.grammes)} g`}</span></div>`;
  }).join('');
  $('voile').hidden = false;
  $('feuille-top').hidden = false;
  history.pushState({ vue: 'top' }, '');
}

function fermerTop() {
  $('voile').hidden = true;
  $('feuille-top').hidden = true;
}

function ouvrirFeuilleRepas({ alimentId, journalId = null, grammes = null, libelle = null, remplacer = false }) {
  ouvrirFeuille({
    alimentId, grammes, libelle, remplacer,
    bouton: journalId ? 'Enregistrer' : 'Ajouter',
    onValider: (g, libelle) => {
      if (journalId) N.modifier(journalId, g, libelle);
      else {
        N.ajouter(etat.date, etat.repas, alimentId, g, libelle);
        rechercheRepas.vider();
        celebrerAjout(alimentId);
      }
      afficherRepas();
    },
    onSupprimer: journalId ? () => { N.supprimer(journalId); afficherRepas(); } : null,
  });
}

// ================= Recettes =================
let rechercheRecette;

function initRecettes() {
  $('btn-nouvelle-recette').onclick = () => ouvrirRecette(null);
  $('btn-partager-recettes').onclick = ouvrirExport;
  $('export-annuler').onclick = () => history.back();
  $('export-tout').onchange = () => {
    $('export-liste').querySelectorAll('input').forEach(c => { c.checked = $('export-tout').checked; });
    majBoutonExport();
  };
  $('export-liste').addEventListener('change', majBoutonExport);
  $('export-valider').onclick = partagerRecettes;
  $('import-recettes').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const { importees, manquants } = N.importerRecettes(JSON.parse(await f.text()));
      afficherListeRecettes();
      if (!importees.length) { toast('Aucune recette importée'); return; }
      celebrer('croc');
      toast(`${importees.length} recette${importees.length > 1 ? 's' : ''} importée${importees.length > 1 ? 's' : ''} : ${importees.join(', ')}`
        + (manquants.length ? ` · ingrédients introuvables : ${manquants.join(', ')}` : ''));
    } catch (err) {
      toast(err instanceof SyntaxError ? "Ce fichier n'est pas lisible" : err.message);
    }
  };
  $('liste-recettes').addEventListener('click', e => {
    const c = e.target.closest('[data-recette]');
    if (c) ouvrirRecette(+c.dataset.recette);
  });
  $('page-recette').querySelector('[data-fermer]').onclick = () => history.back();
  rechercheRecette = brancherRecherche({
    champ: $('rec-recherche'), zone: $('rec-resultats'), masquer: [$('recette-ingredients')],
    exclure: () => etat.recette?.id ?? 0,
    surChoix: (id, remplacer = false) => ouvrirFeuilleIngredient(id, null, remplacer),
  });
  $('rec-scan').onclick = () => ouvrirScan({
    surProduit: a => ouvrirFeuilleIngredient(a.id, null, true),
    surInconnu: ({ ean, nom, marque }) => ouvrirAlimentPerso({ ean, nom, marque, remplacer: true, ensuite: id => ouvrirFeuilleIngredient(id, null, true) }),
  });
  $('recette-ingredients').addEventListener('click', e => {
    const l = e.target.closest('[data-index]');
    if (l) ouvrirFeuilleIngredient(+l.dataset.aliment, +l.dataset.index);
  });
  $('recette-nom').addEventListener('input', () => { etat.recette.nom = $('recette-nom').value; etat.recette.modifie = true; });
  $('recette-cuit').addEventListener('input', () => {
    etat.recette.poids_cuit = parseFloat($('recette-cuit').value) || null;
    etat.recette.modifie = true;
    afficherTotauxRecette();
  });
  document.querySelectorAll('[data-portions]').forEach(b => b.onclick = () => {
    etat.recette.portions = Math.max(1, etat.recette.portions + +b.dataset.portions);
    etat.recette.modifie = true;
    $('recette-portions').textContent = etat.recette.portions;
    afficherTotauxRecette();
  });
  $('recette-enregistrer').onclick = enregistrerRecette;
  $('recette-supprimer').onclick = () => {
    if (!confirm(`Supprimer la recette « ${etat.recette.nom} » ?`)) return;
    N.supprimerRecette(etat.recette.id);
    etat.recette.modifie = false;
    history.back();
    toast('Recette supprimée');
  };
  afficherListeRecettes();
}

function ouvrirExport() {
  const liste = N.listeRecettes();
  if (!liste.length) { toast("Pas encore de recette à partager"); return; }
  $('export-liste').innerHTML = liste.map(r => `<label class="champ"><span>${el(r.nom)} <small>${fmt(r.portions)} portion${r.portions > 1 ? 's' : ''}</small></span>
    <input type="checkbox" class="interrupteur" value="${r.id}" checked></label>`).join('');
  $('export-tout').checked = true;
  majBoutonExport();
  $('voile').hidden = false;
  $('feuille-export').hidden = false;
  history.pushState({ vue: 'export' }, '');
}

function idsExport() {
  return [...$('export-liste').querySelectorAll('input:checked')].map(c => +c.value);
}

function majBoutonExport() {
  const n = idsExport().length;
  $('export-valider').textContent = n ? `Partager (${n})` : 'Partager';
  $('export-valider').disabled = !n;
  $('export-tout').checked = n === $('export-liste').querySelectorAll('input').length;
}

async function partagerRecettes() {
  const ids = idsExport();
  if (!ids.length) return;
  const donnees = N.exporterRecettes(ids);
  const noms = donnees.recettes.map(r => r.nom);
  const base = ids.length === 1 ? noms.at(-1).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : 'recettes';
  const json = JSON.stringify(donnees, null, 1);
  history.back();
  // Partage Android (WhatsApp, mail…) si possible, sinon téléchargement
  const candidats = [new File([json], `${base}.macroc.json`, { type: 'application/json' }), new File([json], `${base}.macroc.txt`, { type: 'text/plain' })];
  const fichier = candidats.find(f => navigator.canShare?.({ files: [f] }));
  if (fichier) {
    try {
      await navigator.share({ files: [fichier], title: 'Recettes Macroc', text: `${noms.join(', ')} — à importer dans Macroc (écran Recettes → Importer)` });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(candidats[0]);
  const a = document.createElement('a');
  a.href = url;
  a.download = candidats[0].name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('Fichier enregistré dans tes téléchargements');
}

function fermerExport() {
  $('voile').hidden = true;
  $('feuille-export').hidden = true;
}

function afficherListeRecettes() {
  const liste = N.listeRecettes();
  $('liste-recettes').innerHTML = liste.length ? liste.map(r => {
    const gPortion = r.base / r.portions;
    const v = c => r[c] * gPortion / 100;
    return `<button class="carte-recette" data-recette="${r.id}">
      <span class="nom">${el(r.nom)}</span>
      <span class="sec">${r.n} ingrédient${r.n > 1 ? 's' : ''} · ${fmt(r.portions)} portion${r.portions > 1 ? 's' : ''} de ${fmt(gPortion)} g</span>
      <span class="kcal">${fmt(v('kcal'))} kcal <small>/ portion · P ${fmt(v('proteines'))} · G ${fmt(v('glucides'))} · L ${fmt(v('lipides'))}</small></span>
    </button>`;
  }).join('') : '<p class="vide-liste">Crée tes plats maison une fois (croziflette, chili, gratin…), puis ajoute-les à un repas en une portion.</p>';
}

function ouvrirRecette(id) {
  const r = id ? N.lireRecette(id) : null;
  etat.recette = r
    ? { id: r.id, nom: r.nom, portions: r.portions, poids_cuit: r.poids_cuit, ingredients: r.ingredients, modifie: false }
    : { id: null, nom: '', portions: 4, poids_cuit: null, ingredients: [], modifie: false };
  $('recette-titre').textContent = id ? 'Modifier la recette' : 'Nouvelle recette';
  $('recette-nom').value = etat.recette.nom;
  $('recette-portions').textContent = etat.recette.portions;
  $('recette-cuit').value = etat.recette.poids_cuit ?? '';
  $('recette-supprimer').hidden = !id;
  rechercheRecette.vider();
  $('page-recette').hidden = false;
  $('page-recette').querySelector('.page-contenu').scrollTop = 0;
  history.pushState({ vue: 'recette' }, '');
  afficherIngredients();
}

function afficherIngredients() {
  const r = etat.recette;
  $('recette-sous').textContent = `${r.ingredients.length} ingrédient${r.ingredients.length > 1 ? 's' : ''}`;
  $('recette-ingredients').innerHTML = r.ingredients.length ? r.ingredients.map((i, k) => `
    <button class="ligne ajoute" data-index="${k}" data-aliment="${i.alimentId}">
      <span class="txt"><span class="nom">${el(i.nom)}</span>
        <span class="sec">${i.par_portion ? `${fmt(i.grammes / 100, 2)} portion${i.grammes > 100 ? 's' : ''}` : `${fmt(i.grammes)} g`} · P ${fmt(i.proteines * i.grammes / 100)} · G ${fmt(i.glucides * i.grammes / 100)} · L ${fmt(i.lipides * i.grammes / 100)}</span></span>
      <span class="droite">${fmt(i.kcal * i.grammes / 100)}<small>kcal</small></span>
    </button>`).join('') : '<p class="vide-liste">Ajoute les ingrédients avec leur poids cru, comme tu les pèses.</p>';
  afficherTotauxRecette();
}

function afficherTotauxRecette() {
  const r = etat.recette;
  const tot = c => r.ingredients.reduce((s, i) => s + (i[c] ?? 0) * i.grammes / 100, 0);
  const poidsCru = r.ingredients.reduce((s, i) => s + i.grammes, 0);
  const base = r.poids_cuit > 0 ? r.poids_cuit : poidsCru;
  const k = tot('kcal'), p = tot('proteines'), g = tot('glucides'), l = tot('lipides');
  const n = r.portions;
  $('recette-totaux').innerHTML = `
    <div><div class="t">Plat entier</div><div class="v">${fmt(k)} <small>kcal</small></div>
      <div class="m">${fmt(base)} g${r.poids_cuit > 0 ? ' cuit' : ''} · P ${fmt(p)} · G ${fmt(g)} · L ${fmt(l)}</div></div>
    <div><div class="t">Par portion</div><div class="v">${fmt(k / n)} <small>kcal</small></div>
      <div class="m">${fmt(base / n)} g · P ${fmt(p / n)} · G ${fmt(g / n)} · L ${fmt(l / n)}</div></div>`;
}

function ouvrirFeuilleIngredient(alimentId, index, remplacer = false) {
  const existant = index != null ? etat.recette.ingredients[index] : null;
  ouvrirFeuille({
    alimentId, grammes: existant?.grammes ?? null, remplacer,
    bouton: existant ? 'Enregistrer' : 'Ajouter à la recette',
    onValider: g => {
      if (existant) existant.grammes = g;
      else {
        const a = N.aliment(alimentId);
        etat.recette.ingredients.push({ alimentId, grammes: g, nom: a.nom_court || a.nom, par_portion: a.par_portion, kcal: a.kcal, proteines: a.proteines, glucides: a.glucides, lipides: a.lipides });
        rechercheRecette.vider();
      }
      etat.recette.modifie = true;
      afficherIngredients();
    },
    onSupprimer: existant ? () => { etat.recette.ingredients.splice(index, 1); etat.recette.modifie = true; afficherIngredients(); } : null,
  });
}

function enregistrerRecette() {
  const r = etat.recette;
  r.nom = $('recette-nom').value.trim();
  if (!r.nom) { toast('Donne un nom à ta recette'); $('recette-nom').focus(); return; }
  if (!r.ingredients.length) { toast('Ajoute au moins un ingrédient'); return; }
  r.id = N.enregistrerRecette(r);
  r.modifie = false;
  history.back();
  celebrer('croc');
  toast(`« ${r.nom} » enregistrée`);
}

function fermerRecette() {
  if (etat.recette?.modifie && !confirm('Quitter sans enregistrer la recette ?')) {
    history.pushState({ vue: 'recette' }, '');
    return;
  }
  $('page-recette').hidden = true;
  etat.recette = null;
  afficherListeRecettes();
}

// ================= Feuille quantité =================
// Deux modes : en grammes (±10 g) ou en parts (±1 part) dès qu'on choisit une portion.
const libellePortions = (n, lib) => n === 1 ? lib : `${fmt(n, 2)} × ${lib}`;

function initFeuille() {
  $('voile').onclick = () => history.back();
  $('feuille-annuler').onclick = () => history.back();
  $('feuille-grammes').addEventListener('input', calculFeuille);
  document.querySelectorAll('[data-delta]').forEach(b => b.onclick = () => {
    const i = $('feuille-grammes');
    const v = parseFloat(i.value) || 0;
    const sens = +b.dataset.delta;
    if (etat.feuille.part) {
      // En parts : pas de 1, avec une demi-part possible en dessous de 1
      i.value = sens > 0 ? (v < 1 ? 1 : Math.floor(v) + 1) : (v <= 1 ? 0.5 : Math.ceil(v) - 1);
    } else i.value = Math.max(0, Math.round(v + sens * 10));
    calculFeuille();
  });
  $('feuille-portions').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const p = etat.feuille.portions[+b.dataset.i];
    modeFeuille(p, p ? 1 : (Math.round(quantiteFeuille().grammes) || 100));   // en grammes : on garde la quantité en cours
  });
  $('feuille-valider').onclick = () => {
    const { grammes, libelle } = quantiteFeuille();
    if (!(grammes > 0)) { toast('Indique une quantité'); return; }
    const { onValider } = etat.feuille;
    history.back();
    onValider(grammes, libelle);
  };
  $('feuille-supprimer').onclick = () => {
    const { onSupprimer } = etat.feuille;
    history.back();
    onSupprimer();
  };
}

// part = { libelle, grammes } ou null (mode grammes)
function modeFeuille(part, valeur) {
  etat.feuille.part = part;
  $('feuille-grammes').value = Math.round(valeur * 100) / 100;
  $('feuille-grammes').step = part ? '0.5' : '1';
  $('feuille-unite').textContent = part ? (valeur > 1 ? 'parts' : 'part') : 'g';   // ajusté dans calculFeuille
  [...$('feuille-portions').children].forEach((b, k) => b.classList.toggle('choisie', etat.feuille.portions[k] === part));
  calculFeuille();
}

function quantiteFeuille() {
  const v = parseFloat($('feuille-grammes').value) || 0;
  const p = etat.feuille.part;
  if (!p) return { grammes: v, libelle: null };
  return { grammes: Math.round(v * p.grammes * 10) / 10, libelle: libellePortions(v, p.libelle) };
}

function ouvrirFeuille({ alimentId, grammes = null, libelle = null, remplacer = false, bouton, onValider, onSupprimer = null }) {
  const a = N.aliment(alimentId);
  if (!a) return;
  const portions = N.portions(alimentId);
  etat.feuille = { aliment: a, part: null, portions: a.par_portion ? portions : [null, ...portions], onValider, onSupprimer };
  $('feuille-nom').textContent = a.nom_court || a.nom;
  $('feuille-info').innerHTML = el(`${a.par_portion ? 'Par portion' : 'Pour 100 g'} : ${fmt(a.kcal)} kcal · P ${fmt(a.proteines, 1)} · G ${fmt(a.glucides, 1)} · L ${fmt(a.lipides, 1)}`
    + ((a.source === 'off' || a.source === 'perso') && a.marque ? ` · ${a.marque}` : ''))
    + (a.source === 'perso' ? ' · <button class="lien petit" id="feuille-modifier-aliment">modifier</button>' : '');
  if (a.source === 'perso') $('feuille-modifier-aliment').onclick = () => {
    const { grammes: g, libelle: l } = quantiteFeuille();
    ouvrirAlimentPerso({ id: a.id, remplacer: true, ensuite: () => ouvrirFeuille({ alimentId, grammes: g, libelle: l, bouton, onValider, onSupprimer, remplacer: true }) });
  };
  $('feuille-portions').innerHTML = etat.feuille.portions.map((p, k) => p
    ? `<button data-i="${k}">${el(p.libelle)}${p.libelle.endsWith(' g') || a.par_portion ? '' : `<small>${fmt(p.grammes)} g</small>`}</button>`
    : `<button data-i="${k}">En grammes</button>`).join('');
  $('feuille-valider').textContent = bouton;
  $('feuille-supprimer').hidden = !onSupprimer;
  $('feuille-annuler').hidden = !!onSupprimer;

  // Quantité de départ : on retrouve la portion d'une saisie précédente (« 2 × 1 part »)
  let part = null, valeur = grammes ?? 100;
  if (libelle) {
    const m = libelle.match(/^([\d\s,.]+) × (.+)$/);
    const lib = m ? m[2] : libelle;
    part = portions.find(p => p.libelle === lib) ?? null;
    if (part) valeur = m ? parseFloat(m[1].replace(/\s/g, '').replace(',', '.')) : (grammes ? grammes / part.grammes : 1);
  } else if (grammes == null && portions[0]) { part = portions[0]; valeur = 1; }
  if (a.par_portion && !part) { part = portions[0]; valeur = (grammes ?? part.grammes) / part.grammes; }
  if (part && Math.abs(valeur * part.grammes - (grammes ?? valeur * part.grammes)) > 1) { part = null; valeur = grammes; }

  $('voile').hidden = false;
  $('feuille').hidden = false;
  if (remplacer) history.replaceState({ vue: 'feuille' }, '');
  else history.pushState({ vue: 'feuille' }, '');
  modeFeuille(part, valeur);
}

function calculFeuille() {
  const { grammes: g } = quantiteFeuille();
  const p = etat.feuille.part;
  const v = parseFloat($('feuille-grammes').value) || 0;
  const parPortion = etat.feuille.aliment.par_portion;
  if (p) $('feuille-unite').textContent = parPortion ? (v > 1 ? 'portions' : 'portion') : (v > 1 ? 'parts' : 'part');
  $('feuille-equiv').textContent = p ? (parPortion ? `${fmt(v, 2)} × ${etat.feuille.aliment.nom_court || etat.feuille.aliment.nom}` : `${libellePortions(v, p.libelle)} = ${fmt(g)} g`) : '';
  const a = etat.feuille.aliment;
  const val = c => (a[c] ?? 0) * g / 100;
  $('feuille-calcul').innerHTML = `<div><b>${fmt(val('kcal'))}</b><span>kcal</span></div><div><b>${fmt(val('proteines'), 1)}</b><span>protéines</span></div>
    <div><b>${fmt(val('glucides'), 1)}</b><span>glucides</span></div><div><b>${fmt(val('lipides'), 1)}</b><span>lipides</span></div>`;
}

function fermerFeuille() {
  $('voile').hidden = true;
  $('feuille').hidden = true;
}

// ================= Bouton retour Android =================
function retourArriere() {
  if (!$('scan').hidden) { $('scan').dispatchEvent(new Event('fermer')); return; }
  if (!$('feuille-activite').hidden) { fermerFeuilleActivite(); return; }
  if (!$('feuille-export').hidden) { fermerExport(); return; }
  if (!$('feuille-top').hidden) { fermerTop(); return; }
  if (!$('feuille').hidden) { fermerFeuille(); return; }
  if (!$('page-aliment').hidden) { fermerAlimentPerso(); return; }
  if (!$('page-recette').hidden) { fermerRecette(); return; }
  if (!$('page-repas').hidden) { fermerRepas(); return; }
  if (!$('page-reflex').hidden) { fermerReflex(); return; }
}

// ================= Activités =================
const ICO_ACT = {
  course: '<svg viewBox="0 0 24 24"><circle cx="14.5" cy="4.5" r="2"/><path d="M8 21l3-6 3 2v5M6 12l3-4 4 1 3 4 3 1M11 15l-1-5"/></svg>',
  natation: '<svg viewBox="0 0 24 24"><circle cx="16" cy="6" r="2"/><path d="M3 18c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0M5 13l5-4 3 3 3-2"/></svg>',
};

function initActivites() {
  $('btn-activite').onclick = () => ouvrirFeuilleActivite(null);
  const enregistrerPas = () => {
    const v = parseInt($('pas-jour').value, 10);
    const avant = N.pasDuJour(etat.date);
    const n = v > 0 ? v : null;
    if (n === avant) return;
    N.enregistrerPas(etat.date, n);
    afficherAccueil();
  };
  $('pas-jour').addEventListener('change', enregistrerPas);
  $('form-pas').addEventListener('submit', e => { e.preventDefault(); $('pas-jour').blur(); enregistrerPas(); });
  $('journee-compte').onclick = () => {
    const compter = !N.journeeComptee(etat.date);
    N.basculerJournee(etat.date, compter);
    toast(compter ? 'Journée de nouveau comptée' : 'Journée mise de côté : elle ne compte plus dans les stats ni les recommandations');
    afficherAccueil();
  };
  $('liste-activites').addEventListener('click', e => {
    const l = e.target.closest('[data-activite]');
    if (l) ouvrirFeuilleActivite(N.activites(etat.date).find(a => a.id === +l.dataset.activite));
  });
  $('act-type').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    etat.activite.type = b.dataset.v;
    majFeuilleActivite();
  });
  for (const id of ['act-duree', 'act-distance', 'act-kcal']) $(id).addEventListener('input', majEstimation);
  $('act-annuler').onclick = () => history.back();
  $('act-supprimer').onclick = () => { N.supprimerActivite(etat.activite.id); history.back(); afficherAccueil(); };
  $('act-valider').onclick = () => {
    const a = etat.activite;
    const duree = parseFloat($('act-duree').value) || null;
    let distance = parseFloat($('act-distance').value) || null;
    if (distance && a.type === 'natation') distance /= 1000;   // saisie en mètres
    const kcalSaisi = parseFloat($('act-kcal').value) || null;
    const est = N.estimerActivite(a.type, duree, distance, etat.p.poids, etat.profil?.kcal_km);
    const kcal = kcalSaisi ?? est?.kcal;
    if (!kcal) { toast('Indique au moins une durée ou une distance'); return; }
    N.enregistrerActivite({ id: a.id, date: etat.date, type: a.type, duree_min: duree, distance_km: distance, kcal, kcal_saisi: kcalSaisi ? 1 : 0 });
    history.back();
    afficherAccueil();
    if (!a.id) celebrer('sport');
  };
}

function afficherActivites() {
  if (document.activeElement !== $('pas-jour')) $('pas-jour').value = N.pasDuJour(etat.date) ?? '';
  $('pas-repere').textContent = etat.p?.pas ? `habituellement ${fmt(etat.p.pas)}` : 'saisis-les pour ajuster ton objectif';
  rafraichirEstimeRealise();
  const liste = N.activites(etat.date);
  const total = liste.reduce((s, a) => s + a.kcal, 0);
  $('activites-total').textContent = liste.length ? `${fmt(total)} kcal` : '';
  $('liste-activites').innerHTML = liste.map(a => {
    const dist = a.distance_km ? (a.type === 'natation' ? `${fmt(a.distance_km * 1000)} m` : `${fmt(a.distance_km, 1)} km`) : null;
    return `<button class="ligne ajoute activite" data-activite="${a.id}">
      <span class="ico-act">${ICO_ACT[a.type]}</span>
      <span class="txt"><span class="nom">${a.type === 'course' ? 'Course' : 'Natation'}</span>
        <span class="sec">${[dist, a.duree_min ? `${fmt(a.duree_min)} min` : null].filter(Boolean).join(' · ')}${a.kcal_saisi ? '' : ' · estimé'}</span></span>
      <span class="droite">${fmt(a.kcal)}<small>kcal</small></span>
    </button>`;
  }).join('');
}

function ouvrirFeuilleActivite(a) {
  etat.activite = a ? { ...a } : { id: null, type: 'course' };
  $('act-titre').textContent = a ? "Modifier l'activité" : 'Nouvelle activité';
  $('act-duree').value = a?.duree_min ?? '';
  $('act-distance').value = a?.distance_km ? (a.type === 'natation' ? Math.round(a.distance_km * 1000) : a.distance_km) : '';
  $('act-kcal').value = a?.kcal_saisi ? a.kcal : '';
  $('act-valider').textContent = a ? 'Enregistrer' : 'Ajouter';
  $('act-supprimer').hidden = !a;
  $('act-annuler').hidden = !!a;
  $('voile').hidden = false;
  $('feuille-activite').hidden = false;
  history.pushState({ vue: 'activite' }, '');
  majFeuilleActivite();
}

function majFeuilleActivite() {
  const t = etat.activite.type;
  [...$('act-type').children].forEach(b => b.classList.toggle('actif', b.dataset.v === t));
  $('act-unite').textContent = t === 'natation' ? 'm' : 'km';
  $('act-distance').step = t === 'natation' ? '25' : '0.1';
  majEstimation();
}

function majEstimation() {
  const t = etat.activite.type;
  const duree = parseFloat($('act-duree').value) || null;
  let distance = parseFloat($('act-distance').value) || null;
  if (distance && t === 'natation') distance /= 1000;
  const est = N.estimerActivite(t, duree, distance, etat.p.poids, etat.profil?.kcal_km);
  $('act-kcal').placeholder = est ? `≈ ${est.kcal}` : '';
  $('act-estimation').textContent = parseFloat($('act-kcal').value) > 0
    ? 'Calories de ta montre : elles serviront aussi à affiner les prochaines estimations.'
    : est ? `Sans calories saisies : ≈ ${fmt(est.kcal)} kcal. ${est.base}.` : 'Renseigne une durée ou une distance.';
}

function fermerFeuilleActivite() {
  $('voile').hidden = true;
  $('feuille-activite').hidden = true;
  etat.activite = null;
}

// ================= Aliment perso =================
let suiteAliment = null;

function initAlimentPerso() {
  $('page-aliment').querySelector('[data-fermer]').onclick = () => history.back();
  const f = $('form-aliment');
  const aideKcal = () => {
    const v = c => parseFloat(f[c].value) || 0;
    const calc = Math.round(v('proteines') * 4 + v('glucides') * 4 + v('lipides') * 9);
    f.kcal.placeholder = calc ? `≈ ${calc}` : '';
    $('alim-kcal-aide').textContent = calc && !f.kcal.value ? `Laissé vide, l'énergie sera calculée depuis les macros (${calc} kcal).` : '';
  };
  for (const c of ['proteines', 'glucides', 'lipides', 'kcal']) f[c].addEventListener('input', aideKcal);
  f.addEventListener('submit', e => e.preventDefault());
  $('alim-enregistrer').onclick = () => {
    const nb = c => { const v = parseFloat(String(f[c].value).replace(',', '.')); return isNaN(v) ? null : v; };
    const donnees = { id: f.dataset.id ? +f.dataset.id : null, nom: f.nom.value.trim(), marque: f.marque.value.trim() || null,
      kcal: nb('kcal'), proteines: nb('proteines'), glucides: nb('glucides'), sucres: nb('sucres'), lipides: nb('lipides'),
      ags: nb('ags'), fibres: nb('fibres'), sel: nb('sel'), portion_lib: f.portion_lib.value.trim(), portion_g: nb('portion_g'), plaisir: f.plaisir.checked,
      ean: f.dataset.ean || null };
    if (!donnees.nom) { toast("Donne un nom à l'aliment"); f.nom.focus(); return; }
    if (donnees.kcal == null) {
      if (donnees.proteines == null && donnees.glucides == null && donnees.lipides == null) { toast('Indique au moins les calories ou les macros'); return; }
      donnees.kcal = Math.round((donnees.proteines || 0) * 4 + (donnees.glucides || 0) * 4 + (donnees.lipides || 0) * 9);
    }
    const id = N.enregistrerAlimentPerso(donnees);
    toast(`« ${donnees.nom} » enregistré`);
    const suite = suiteAliment;
    $('page-aliment').hidden = true;
    suiteAliment = null;
    if (suite) suite(id);          // la suite remplace l'entrée d'historique de la page
    else history.back();
  };
  $('alim-supprimer').onclick = () => {
    if (!confirm(`Supprimer « ${f.nom.value} » ?`)) return;
    N.supprimerAlimentPerso(+f.dataset.id);
    suiteAliment = null;
    history.back();
    if (etat.repas) afficherRepas();
  };
}

function ouvrirAlimentPerso({ id = null, nom = '', marque = '', ean = null, remplacer = false, ensuite = null }) {
  const f = $('form-aliment');
  f.reset();
  const a = id ? N.aliment(id) : null;
  f.dataset.id = id ?? '';
  f.dataset.ean = ean ?? '';
  f.nom.value = a?.nom ?? nom;
  if (!a && marque) f.marque.value = marque;
  if (a) {
    for (const c of ['marque', 'kcal', 'proteines', 'glucides', 'sucres', 'lipides', 'ags', 'fibres', 'sel']) f[c].value = a[c] ?? '';
    const p = N.portions(id)[0];
    if (p) { f.portion_lib.value = p.libelle; f.portion_g.value = p.grammes; }
    f.plaisir.checked = !!a.plaisir;
  }
  $('alim-titre').textContent = a ? "Modifier l'aliment" : ean ? 'Nouveau produit' : 'Nouvel aliment';
  $('alim-sous').textContent = ean ? `code-barres ${ean} · valeurs pour 100 g` : (a?.source === 'perso' && /^\d{8,14}$/.test(a.code_source || '') ? `code-barres ${a.code_source} · valeurs pour 100 g` : 'valeurs pour 100 g');
  $('alim-supprimer').hidden = !a;
  $('alim-kcal-aide').textContent = '';
  suiteAliment = ensuite;
  $('voile').hidden = true;
  $('feuille').hidden = true;
  $('page-aliment').hidden = false;
  if (remplacer) history.replaceState({ vue: 'aliment' }, '');
  else history.pushState({ vue: 'aliment' }, '');
}

function fermerAlimentPerso() {
  $('page-aliment').hidden = true;
  suiteAliment = null;
  if (etat.repas) afficherRepas();
}

// ================= Pesée rapide (onglet Évolution) =================
function initPesee() {
  $('form-pesee').addEventListener('submit', e => {
    e.preventDefault();
    const v = parseFloat($('pesee').value.replace(',', '.'));
    if (!(v > 20 && v < 400)) { toast('Poids invalide'); return; }
    enregistrerProfil('poids', String(v));
    $('pesee').value = '';
    rafraichirProfil();
    afficherStats();
    toast('Poids du jour enregistré');
  });
}

// ================= Rappels 8 h / 20 h =================
function afficherRappels() {
  const ok = Rappels.supporte();
  const actifs = ok && Rappels.actifs();
  if (document.activeElement !== $('rappels-url')) $('rappels-url').value = lireProfil().rappels_url || '';
  $('resume-rappels').textContent = !ok ? 'Indisponibles ici' : actifs ? '8 h et 20 h' : 'Désactivés';
  $('rappels-activer').textContent = actifs ? 'Désactiver sur ce téléphone' : 'Activer sur ce téléphone';
  $('rappels-activer').disabled = !ok;
  $('rappels-tester').hidden = !actifs;
}

function initRappels() {
  $('rappels-url').addEventListener('change', () => enregistrerProfil('rappels_url', $('rappels-url').value.trim()));
  $('rappels-activer').onclick = async () => {
    const url = $('rappels-url').value.trim();
    if (url !== (lireProfil().rappels_url || '')) enregistrerProfil('rappels_url', url);
    $('rappels-activer').disabled = true;
    try {
      if (Rappels.actifs()) { await Rappels.desactiver(url); toast('Rappels désactivés sur ce téléphone'); }
      else { await Rappels.activer(url); toast('Rappels activés : 8 h et 20 h'); }
    } catch (e) { toast(e.message || String(e)); }
    afficherRappels();
  };
  $('rappels-tester').onclick = async () => {
    try { await Rappels.tester($('rappels-url').value.trim()); toast('Rappel envoyé, il arrive dans quelques secondes'); } catch (e) { toast(e.message || String(e)); }
  };
  afficherRappels();
}

// ================= Envoi à Reflex =================
const ICO_DEPLIER = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
const reflex = { jours: 7, sel: new Map(), ouverts: new Set(), foyer: undefined, envoi: false };

function datesReflex() {
  const d = new Date();
  return Array.from({ length: reflex.jours }, (_, k) => { const x = new Date(d); x.setDate(d.getDate() - k); return dateIso(x); });
}

function initReflex() {
  $('btn-reflex').onclick = ouvrirReflex;
  $('page-reflex').querySelector('[data-fermer]').onclick = () => history.back();
  $('reflex-plus').onclick = () => { reflex.jours += 7; afficherReflex(); };
  $('reflex-envoyer').onclick = envoyerReflex;
  $('reflex-double').onchange = () => afficherReflex();
  const liste = $('reflex-liste');
  liste.addEventListener('click', e => {
    const b = e.target.closest('[data-deplier]');
    if (!b) return;
    const k = b.dataset.deplier;
    if (reflex.ouverts.has(k)) reflex.ouverts.delete(k); else reflex.ouverts.add(k);
    afficherReflex();
  });
  liste.addEventListener('change', e => {
    const c = e.target;
    if (c.dataset.repas) {
      // tout le repas
      const uids = JSON.parse(c.dataset.uids);
      if (c.checked) reflex.sel.set(c.dataset.repas, new Set(uids)); else reflex.sel.delete(c.dataset.repas);
    } else if (c.dataset.item) {
      const [k, uid] = c.dataset.item.split('#');
      const set = reflex.sel.get(k) ?? new Set();
      if (c.checked) set.add(uid); else set.delete(uid);
      if (set.size) reflex.sel.set(k, set); else reflex.sel.delete(k);
    }
    afficherReflex();
  });
}

async function ouvrirReflex() {
  reflex.sel.clear(); reflex.ouverts.clear(); reflex.jours = 7; reflex.foyer = undefined;
  $('reflex-double').checked = false;
  $('page-reflex').hidden = false;
  $('page-reflex').querySelector('.page-contenu').scrollTop = 0;
  history.pushState({ vue: 'reflex' }, '');
  afficherReflex();
  const backend = sync.backendActif();
  if (!backend?.lireDoc || !fbUser) { reflex.foyer = 'erreur'; afficherReflex(); return; }
  try {
    reflex.foyer = await R.lireFoyer(backend, fbUser.uid);
  } catch (e) {
    console.warn(e);
    reflex.foyer = 'erreur';
  }
  afficherReflex();
  if (reflex.foyer && reflex.foyer !== 'erreur') {
    R.rafraichirStatuts(backend, reflex.foyer).then(change => { if (change && !$('page-reflex').hidden) afficherReflex(); }).catch(() => {});
  }
}

function fermerReflex() {
  $('page-reflex').hidden = true;
  afficherAccueil();
}

function quantiteItem(i) {
  if (i.par_portion) return `${fmt(i.grammes / 100, 2)} portion${i.grammes > 100 ? 's' : ''}`;
  return (i.libelle_portion && !i.libelle_portion.endsWith(' g') ? i.libelle_portion + ' · ' : '') + fmt(i.grammes) + ' g';
}

function afficherReflex() {
  const jours = R.repasDesJours(datesReflex());
  const html = [];
  for (const j of jours) {
    if (!j.repas.length) continue;
    html.push(`<h3 class="sous-titre">${el(libelleJour(j.date))}</h3>`);
    for (const r of j.repas) {
      const k = j.date + '|' + r.cle;
      const sel = reflex.sel.get(k);
      const uids = r.items.map(i => i.uid);
      const tout = sel && uids.every(u => sel.has(u));
      const kcal = r.items.reduce((s, i) => s + (i.kcal || 0), 0);
      const e = r.envoi;
      const envoyes = new Set(e ? JSON.parse(e.items || '[]') : []);
      const nbEnv = uids.filter(u => envoyes.has(u)).length;
      const partiel = e && nbEnv && nbEnv < uids.length ? ` (${nbEnv} sur ${uids.length})` : '';
      const marque = e ? `<span class="marque-reflex ${el(e.statut || 'attente')}">Envoyé à Reflex le ${el(new Date(e.envoye).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))}${partiel}${e.pour > 1 ? ' · en double' : ''} · ${el(R.STATUTS[e.statut] ?? e.statut ?? 'en attente')}</span>` : '';
      const ouvert = reflex.ouverts.has(k);
      html.push(`<div class="reflex-repas${ouvert ? ' ouvert' : ''}">
        <div class="reflex-tete">
          <input type="checkbox" data-repas="${k}" data-uids='${JSON.stringify(uids)}' ${tout ? 'checked' : ''} ${sel && !tout ? 'data-partiel="1"' : ''} aria-label="Envoyer ${el(r.nom)}">
          <span class="txt"><span class="nom">${el(r.nom)}</span><span class="sec">${r.items.length} aliment${r.items.length > 1 ? 's' : ''} · ${fmt(kcal)} kcal${sel && !tout ? ` · ${sel.size} coché${sel.size > 1 ? 's' : ''}` : ''}</span>${marque}</span>
          <button class="reflex-deplier" data-deplier="${k}" aria-label="Choisir les aliments">${ICO_DEPLIER}</button>
        </div>
        ${ouvert ? `<div class="reflex-items">${r.items.map(i => `<label class="reflex-item">
            <input type="checkbox" data-item="${k}#${i.uid}" ${sel?.has(i.uid) ? 'checked' : ''}>
            <span class="txt">${el(i.nom_court || i.nom)}<small>${el(quantiteItem(i))}${i.source === 'recette' ? ' · envoyée en ingrédients' : ''}${envoyes.has(i.uid) ? ' · <b class="envoye">déjà envoyé</b>' : ''}</small></span>
          </label>`).join('')}</div>` : ''}
      </div>`);
    }
  }
  $('reflex-liste').innerHTML = html.join('') || '<p class="aide">Rien de saisi sur ces jours.</p>';
  $('reflex-liste').querySelectorAll('[data-partiel]').forEach(c => { c.indeterminate = true; });

  const n = [...reflex.sel.values()].reduce((s, x) => s + x.size, 0);
  const pret = reflex.foyer && reflex.foyer !== 'erreur';
  $('reflex-info').textContent = reflex.foyer === undefined ? 'Recherche de ton foyer Reflex…'
    : reflex.foyer === null ? 'Ouvre Reflex une première fois avec ce compte.'
    : reflex.foyer === 'erreur' ? 'Impossible de joindre Reflex pour le moment (pas de réseau ?).'
    : 'Coche les repas à sortir du stock. Touche la flèche pour choisir aliment par aliment ; une recette part en ingrédients.';
  $('reflex-envoyer').disabled = !pret || !n || reflex.envoi;
  const double = $('reflex-double').checked;
  $('reflex-envoyer').textContent = reflex.envoi ? 'Envoi…' : n ? `Envoyer à Reflex · ${n} aliment${n > 1 ? 's' : ''}${double ? ' × 2' : ''}` : 'Envoyer à Reflex';
}

async function envoyerReflex() {
  const selection = [...reflex.sel].map(([k, set]) => { const [date, repas] = k.split('|'); return { date, repas, uids: [...set] }; })
    .sort((a, b) => a.date.localeCompare(b.date) || N.REPAS.findIndex(r => r.cle === a.repas) - N.REPAS.findIndex(r => r.cle === b.repas));
  if (!selection.length) return;
  const envois = R.envoisDe([...new Set(selection.map(s => s.date))]);
  const deja = selection.filter(s => envois.has(s.date + '|' + s.repas));
  if (deja.length) {
    const liste = deja.map(s => `${N.REPAS.find(r => r.cle === s.repas)?.nom} du ${new Date(s.date + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`).join(', ');
    if (!confirm(`Déjà envoyé à Reflex : ${liste}\n\nLe renvoyer quand même ?`)) return;
  }
  reflex.envoi = true; afficherReflex();
  try {
    const r = await R.envoyer({ backend: sync.backendActif(), user: fbUser, foyer: reflex.foyer, selection, pour: $('reflex-double').checked ? 2 : 1 });
    reflex.sel.clear();
    $('reflex-double').checked = false;
    toast(r.horsLigne ? 'Envoi enregistré : il partira vers Reflex au retour du réseau (sans notification)'
      : r.notif ? `Envoyé à Reflex · ${r.lignes} aliment${r.lignes > 1 ? 's' : ''}` : 'Envoyé à Reflex, sans notification');
  } catch (e) {
    console.error(e);
    toast("Envoi impossible : " + (e.message || e));
  }
  reflex.envoi = false;
  afficherReflex();
}

// ================= Export / import =================
function telecharger(blob, nom) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nom;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function initDonnees() {
  $('btn-export').onclick = () => telecharger(db.exporter(), `macroc-${dateIso(new Date())}.db`);
  $('btn-export-json').onclick = () => telecharger(new Blob([JSON.stringify(sync.exporterJson())], { type: 'application/json' }), `macroc-${dateIso(new Date())}.json`);
  $('btn-deconnexion').onclick = () => { if (confirm('Se déconnecter de ce téléphone ?')) signOutFn?.(); };
  $('import-db').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    if (/\.json$/i.test(f.name) || f.type === 'application/json') {
      try {
        const n = sync.importerJson(JSON.parse(await f.text()));
        toast(`Sauvegarde ajoutée : ${n.jours} jour${n.jours > 1 ? 's' : ''}, ${n.aliments} aliment${n.aliments > 1 ? 's' : ''}`);
        rafraichirTout();
      } catch (err) {
        toast(err.message);
      }
      e.target.value = '';
      return;
    }
    if (!confirm('Remplacer toutes les données actuelles par ce fichier ?')) { e.target.value = ''; return; }
    try {
      await db.importer(f);
      await sync.apresRemplacement();
      toast('Base importée');
      setTimeout(() => location.reload(), 600);
    } catch (err) {
      toast(err.message);
    }
    e.target.value = '';
  };
}

demarrer();
