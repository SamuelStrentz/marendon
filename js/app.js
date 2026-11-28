import * as db from './db.js';
import * as N from './nutrition.js';
import { initProfil, lireProfil, calculer } from './profil.js';
import { fmt, el, dateIso, libelleJour, toast } from './util.js';
import { ouvrirScan } from './scan.js';

const $ = id => document.getElementById(id);
const etat = {
  date: dateIso(new Date()),
  ecran: 0,
  profil: null,        // résultat du calcul métabolique
  repas: null,         // repas ouvert
  feuille: null,       // { aliment, journalId?, grammes }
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
  initProfil(res => { etat.profil = res; afficherAccueil(); });
  initSwipe();
  initAccueil();
  initRepas();
  initFeuille();
  initDonnees();
  window.addEventListener('popstate', retourArriere);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') db.sauverMaintenant();
    else if (etat.date !== dateIso(new Date()) && !etat.repas) { /* journée changée en arrière-plan */ afficherAccueil(); }
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ================= Navigation : swipe entre accueil et profil =================
function allerA(i) {
  etat.ecran = i;
  $('app').scrollLeft = 0;
  $('ecrans').style.transform = `translateX(${-50 * i}%)`;
  document.querySelectorAll('.point').forEach((p, k) => p.classList.toggle('actif', k === i));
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
      suivi = Math.abs(ddx) > Math.abs(ddy) * 1.3 && !e.target.closest('input[type=range], .recents');
      if (suivi) zone.classList.add('glisse');
    }
    if (!suivi) return;
    dx = ddx;
    if ((etat.ecran === 0 && dx > 0) || (etat.ecran === 1 && dx < 0)) dx /= 4; // résistance aux bords
    zone.style.transform = `translateX(calc(${-50 * etat.ecran}% + ${dx}px))`;
  }, { passive: true });
  zone.addEventListener('touchend', () => {
    if (!suivi) return;
    zone.classList.remove('glisse');
    const seuil = window.innerWidth * 0.2;
    if (dx < -seuil && etat.ecran === 0) allerA(1);
    else if (dx > seuil && etat.ecran === 1) allerA(0);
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
  $('vignettes').addEventListener('click', e => {
    const v = e.target.closest('.vignette');
    if (!v) return;
    if (e.target.closest('.pastille')) {
      const actif = v.classList.contains('eteinte');
      N.basculerRepas(etat.date, v.dataset.repas, actif);
      afficherAccueil();
      return;
    }
    ouvrirRepas(v.dataset.repas);
  });
  $('micros-jour-bloc').addEventListener('toggle', () => { if ($('micros-jour-bloc').open) afficherMicros($('micros-jour'), N.micros(etat.date)); });
}

function changerJour(delta) {
  const d = new Date(etat.date + 'T12:00:00');
  d.setDate(d.getDate() + delta);
  etat.date = dateIso(d);
  afficherAccueil();
}

function macrosHtml(t, objectifs) {
  const bloc = (cls, nom, val, obj) => `<div class="macro ${cls}">${nom}<b>${fmt(val)}${obj ? ` <small>/ ${fmt(obj)} g</small>` : ' <small>g</small>'}</b>
    <div class="mini"><i style="width:${obj ? Math.min(100, val / obj * 100) : 0}%"></i></div></div>`;
  return bloc('p', 'Protéines', t.proteines, objectifs?.prot)
    + bloc('g', 'Glucides', t.glucides, objectifs?.gluc)
    + bloc('l', 'Lipides', t.lipides, objectifs?.lip)
    + (t.alcool >= 0.5 ? `<div class="ligne-alcool">dont alcool : ${fmt(t.alcool)} g (${fmt(t.alcool * 7)} kcal)</div>` : '');
}

function afficherAccueil() {
  if (!$('app') || $('app').hidden) return;
  $('jour-libelle').textContent = libelleJour(etat.date);
  const { parRepas, actifs, jour } = N.totauxRepas(etat.date);
  const p = etat.profil?.objectif ? etat.profil : null;

  $('total-kcal').textContent = fmt(jour.kcal);
  if (p) {
    const reste = p.objectif - jour.kcal;
    $('bilan-sous').innerHTML = reste >= 0
      ? `sur <b>${fmt(p.objectif)}</b> · reste <b>${fmt(reste)}</b> kcal`
      : `sur <b>${fmt(p.objectif)}</b> · <b>${fmt(-reste)}</b> kcal au-dessus`;
    $('jauge-kcal').style.width = Math.min(100, jour.kcal / p.objectif * 100) + '%';
    $('jauge-kcal').classList.toggle('depasse', reste < 0);
  } else {
    $('bilan-sous').innerHTML = 'Glisse vers la gauche pour compléter ton profil';
    $('jauge-kcal').style.width = '0';
  }
  $('macros-jour').innerHTML = macrosHtml(jour, p);

  $('vignettes').innerHTML = N.REPAS.map(r => {
    const t = parRepas[r.cle];
    const n = t?.n ?? 0;
    const detail = n ? `${n} élément${n > 1 ? 's' : ''} · P ${fmt(t.proteines)} · G ${fmt(t.glucides)} · L ${fmt(t.lipides)}` : (r.cle === 'beuverie' ? 'Aucune boisson' : 'Rien pour le moment');
    return `<button class="vignette ${r.cle}${actifs[r.cle] ? '' : ' eteinte'}" data-repas="${r.cle}">
      <span class="ico">${r.ico}</span>
      <span class="txt"><span class="nom">${r.nom}</span><span class="detail">${detail}</span></span>
      <span class="kcal">${fmt(t?.kcal ?? 0)} <small>kcal</small></span>
      <span class="pastille" role="switch" aria-checked="${actifs[r.cle]}" aria-label="Compter ${r.nom} dans le total"></span>
    </button>`;
  }).join('');
  if ($('micros-jour-bloc').open) afficherMicros($('micros-jour'), N.micros(etat.date));
}

function afficherMicros(zone, { lignes, nItems, nScannes }) {
  if (!nItems) { zone.innerHTML = '<p class="couverture">Rien de saisi.</p>'; return; }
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
      return `<div class="micro"><span>${el(l.nom)}</span><span class="val">${fmt(l.total, dec)} ${l.unite}${pct != null ? ` · ${fmt(pct)} %` : ''}</span>
        ${pct != null ? `<span class="barre"><i style="width:${Math.min(100, pct)}%"></i></span>` : ''}</div>`;
    }).join('') + '</div>';
  }
  html += '<p class="couverture">% des apports de référence (règlement UE 1169/2011).</p>';
  zone.innerHTML = html;
}

// ================= Page repas =================
let minuteurRecherche;

function initRepas() {
  $('page-repas').querySelector('[data-fermer]').onclick = () => history.back();
  $('recherche').addEventListener('input', () => {
    clearTimeout(minuteurRecherche);
    minuteurRecherche = setTimeout(lancerRecherche, 120);
  });
  $('tout-ciqual').addEventListener('change', lancerRecherche);
  $('resultats-recherche').addEventListener('click', e => {
    const l = e.target.closest('[data-aliment]');
    if (l) ouvrirFeuille({ alimentId: +l.dataset.aliment });
  });
  $('recents').addEventListener('click', e => {
    const b = e.target.closest('[data-aliment]');
    if (b) ouvrirFeuille({ alimentId: +b.dataset.aliment, grammes: +b.dataset.g || null });
  });
  $('repas-items').addEventListener('click', e => {
    const l = e.target.closest('[data-journal]');
    if (l) ouvrirFeuille({ alimentId: +l.dataset.aliment, journalId: +l.dataset.journal, grammes: +l.dataset.g });
  });
  $('boissons').addEventListener('click', e => {
    const f = e.target.closest('.format');
    if (!f) return;
    N.ajouter(etat.date, etat.repas, +f.dataset.aliment, +f.dataset.g, f.dataset.lib);
    toast(`${f.dataset.nom} · ${f.dataset.lib} ajouté`);
    afficherRepas();
  });
  $('micros-repas-bloc').addEventListener('toggle', () => { if ($('micros-repas-bloc').open) afficherMicros($('micros-repas'), N.micros(etat.date, etat.repas)); });
  $('btn-scan').onclick = () => ouvrirScan({
    surProduit: a => ouvrirFeuille({ alimentId: a.id, remplacer: true }),
  });
}

function ouvrirRepas(cle) {
  etat.repas = cle;
  $('recherche').value = '';
  $('tout-ciqual').checked = false;
  $('micros-repas-bloc').open = false;
  $('page-repas').hidden = false;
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
  $('repas-titre').textContent = r.nom;
  $('repas-kcal').textContent = `${fmt(t.kcal)} kcal · ${libelleJour(etat.date).toLowerCase()}`;
  $('repas-macros').innerHTML = macrosHtml(t, null);

  // Boissons standards (beuverie)
  const zoneB = $('boissons');
  zoneB.hidden = etat.repas !== 'beuverie';
  if (!zoneB.hidden && !zoneB.dataset.pret) {
    const parCat = new Map();
    for (const b of N.boissons()) {
      if (!parCat.has(b.categorie)) parCat.set(b.categorie, new Map());
      const cat = parCat.get(b.categorie);
      if (!cat.has(b.aliment_id)) cat.set(b.aliment_id, { nom: b.nom_court, kcal: b.kcal, formats: [] });
      cat.get(b.aliment_id).formats.push(b);
    }
    zoneB.innerHTML = [...parCat].map(([cat, boissons]) => `<div class="boisson-cat"><h3 class="sous-titre">${el(cat)}</h3>` +
      [...boissons].map(([id, b]) => `<div class="boisson"><div class="nom">${el(b.nom)}</div><div class="formats">` +
        b.formats.map(f => `<button class="format" data-aliment="${id}" data-g="${f.grammes}" data-lib="${el(f.libelle)}" data-nom="${el(b.nom)}">${el(f.libelle)}<small>${fmt(b.kcal * f.grammes / 100)} kcal</small></button>`).join('') +
        '</div></div>').join('') + '</div>').join('');
    zoneB.dataset.pret = '1';
  }

  // Récents pour ce repas
  const rec = etat.repas === 'beuverie' ? [] : N.recents(etat.repas);
  $('recents').innerHTML = rec.length ? `<h3 class="sous-titre">Récents</h3><div class="recents">` + rec.map(a =>
    `<button class="puce" data-aliment="${a.id}" data-g="${a.grammes}">${el(a.nom)}<small>${fmt(a.grammes)} g</small></button>`).join('') + '</div>' : '';

  // Contenu du repas
  const items = N.itemsRepas(etat.date, etat.repas);
  $('titre-contenu').textContent = etat.repas === 'beuverie' ? 'Consommé' : 'Dans ce repas';
  $('repas-items').innerHTML = items.length ? items.map(i => `
    <button class="ligne" data-journal="${i.id}" data-aliment="${i.aliment_id}" data-g="${i.grammes}">
      <span class="txt"><span class="nom">${el(i.nom_court || i.nom)}</span>
        <span class="sec">${i.libelle_portion && !i.libelle_portion.endsWith(' g') ? el(i.libelle_portion) + ' · ' : ''}${fmt(i.grammes)} g · P ${fmt(i.proteines)} · G ${fmt(i.glucides)} · L ${fmt(i.lipides)}</span></span>
      <span class="droite">${fmt(i.kcal)}<small>kcal</small></span>
    </button>`).join('') : `<p class="vide-liste">${etat.repas === 'beuverie' ? 'Choisis une boisson ci-dessus.' : 'Cherche un aliment ou scanne un produit.'}</p>`;
  $('micros-repas-bloc').hidden = !items.length;
  if ($('micros-repas-bloc').open) afficherMicros($('micros-repas'), N.micros(etat.date, etat.repas));
}

function lancerRecherche() {
  const q = $('recherche').value.trim();
  const zone = $('resultats-recherche');
  $('repas-vue').hidden = !!q;
  zone.hidden = !q;
  if (!q) return;
  const res = N.rechercher(q, $('tout-ciqual').checked);
  zone.innerHTML = res.length ? res.map(a => `
    <button class="ligne" data-aliment="${a.id}">
      <span class="txt"><span class="nom">${el(a.nom_court || a.nom)}${a.source === 'off' ? '<span class="badge off">scanné</span>' : ''}${N.deSaison(a.saison) ? '<span class="badge saison">de saison</span>' : ''}</span>
        <span class="sec">${el(a.source === 'off' ? (a.marque || 'Open Food Facts') : (a.nom_court ? a.nom : a.famille || ''))}</span></span>
      <span class="droite">${fmt(a.kcal)}<small>kcal/100 g</small></span>
    </button>`).join('')
    : `<p class="vide-liste">Aucun résultat${$('tout-ciqual').checked ? '' : ' dans le catalogue.<br>Coche « Toute la table Ciqual » pour chercher plus large'}.</p>`;
}

// ================= Feuille quantité =================
function initFeuille() {
  $('voile').onclick = () => history.back();
  $('feuille-annuler').onclick = () => history.back();
  $('feuille-grammes').addEventListener('input', () => {
    const g = parseFloat($('feuille-grammes').value);
    const p = [...$('feuille-portions').children].find(b => +b.dataset.g === g);
    etat.feuille.libelle = p && !p.dataset.lib.endsWith(' g') ? p.dataset.lib : null;
    calculFeuille();
  });
  document.querySelectorAll('[data-delta]').forEach(b => b.onclick = () => {
    const i = $('feuille-grammes');
    i.value = Math.max(0, (parseFloat(i.value) || 0) + +b.dataset.delta);
    etat.feuille.libelle = null;
    calculFeuille();
  });
  $('feuille-portions').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    $('feuille-grammes').value = b.dataset.g;
    etat.feuille.libelle = b.dataset.lib.endsWith(' g') && b.dataset.lib === '100 g' ? null : b.dataset.lib;
    calculFeuille();
  });
  $('feuille-valider').onclick = validerFeuille;
  $('feuille-supprimer').onclick = () => {
    N.supprimer(etat.feuille.journalId);
    history.back();
    afficherRepas();
  };
}

function ouvrirFeuille({ alimentId, journalId = null, grammes = null, remplacer = false }) {
  const a = N.aliment(alimentId);
  if (!a) return;
  const portions = N.portions(alimentId);
  etat.feuille = { aliment: a, journalId, libelle: null };
  $('feuille-nom').textContent = a.nom_court || a.nom;
  $('feuille-info').textContent = `Pour 100 g : ${fmt(a.kcal)} kcal · P ${fmt(a.proteines, 1)} · G ${fmt(a.glucides, 1)} · L ${fmt(a.lipides, 1)}`
    + (a.source === 'off' && a.marque ? ` · ${a.marque}` : '');
  const defaut = grammes ?? portions[0]?.grammes ?? 100;
  $('feuille-grammes').value = Math.round(defaut * 10) / 10;
  if (!grammes && portions[0]) etat.feuille.libelle = portions[0].libelle;
  $('feuille-portions').innerHTML = [{ libelle: '100 g', grammes: 100 }, ...portions].map(p =>
    `<button data-g="${p.grammes}" data-lib="${el(p.libelle)}">${el(p.libelle)}${p.libelle.endsWith(' g') ? '' : `<small>${fmt(p.grammes)} g</small>`}</button>`).join('');
  $('feuille-valider').textContent = journalId ? 'Enregistrer' : 'Ajouter';
  $('feuille-supprimer').hidden = !journalId;
  $('feuille-annuler').hidden = !!journalId;
  $('voile').hidden = false;
  $('feuille').hidden = false;
  if (remplacer) history.replaceState({ vue: 'feuille' }, '');
  else history.pushState({ vue: 'feuille' }, '');
  calculFeuille();
}

function calculFeuille() {
  const g = parseFloat($('feuille-grammes').value) || 0;
  const a = etat.feuille.aliment;
  const v = c => (a[c] ?? 0) * g / 100;
  $('feuille-calcul').innerHTML = `<div><b>${fmt(v('kcal'))}</b><span>kcal</span></div><div><b>${fmt(v('proteines'), 1)}</b><span>protéines</span></div>
    <div><b>${fmt(v('glucides'), 1)}</b><span>glucides</span></div><div><b>${fmt(v('lipides'), 1)}</b><span>lipides</span></div>`;
}

function validerFeuille() {
  const g = parseFloat($('feuille-grammes').value);
  if (!(g > 0)) { toast('Indique une quantité'); return; }
  const f = etat.feuille;
  if (f.journalId) N.modifier(f.journalId, g);
  else N.ajouter(etat.date, etat.repas, f.aliment.id, g, f.libelle);
  if (!f.journalId) {
    $('recherche').value = '';
    lancerRecherche();
  }
  history.back();
  afficherRepas();
}

function fermerFeuille() {
  $('voile').hidden = true;
  $('feuille').hidden = true;
  etat.feuille = null;
}

// ================= Bouton retour Android =================
function retourArriere() {
  if (!$('scan').hidden) { $('scan').dispatchEvent(new Event('fermer')); return; }
  if (!$('feuille').hidden) { fermerFeuille(); return; }
  if (!$('page-repas').hidden) { fermerRepas(); return; }
}

// ================= Export / import =================
function initDonnees() {
  $('btn-export').onclick = () => {
    const url = URL.createObjectURL(db.exporter());
    const a = document.createElement('a');
    a.href = url;
    a.download = `marendon-${dateIso(new Date())}.db`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  $('import-db').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    if (!confirm('Remplacer toutes les données actuelles par ce fichier ?')) { e.target.value = ''; return; }
    try {
      await db.importer(f);
      toast('Base importée');
      setTimeout(() => location.reload(), 600);
    } catch (err) {
      toast(err.message);
    }
    e.target.value = '';
  };
}

demarrer();
