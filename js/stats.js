// Onglet Évolution : poids, mensurations, apports et activités. Graphiques SVG faits main, une seule série chacun.
import { tous, un } from './db.js';
import { fmt, el, dateIso } from './util.js';
import { MESURES } from './profil.js';
import { JOUR_COMPTE } from './nutrition.js';

const $ = id => document.getElementById(id);
const C = { trait: '#C4573A', clair: '#E9B8A6', cible: '#6E8F3E', grille: '#EDE4DA', texte: '#8A7B72' };
const jourCourt = iso => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

// ---------- Graphiques ----------
function cadre(zone, n, rendu) {
  const L = Math.max(280, zone.clientWidth || 320), H = 170;
  const m = { g: 34, d: 10, h: 12, b: 24 };
  zone.innerHTML = '';
  const svg = rendu({ L, H, m, w: L - m.g - m.d, h: H - m.h - m.b });
  zone.innerHTML = `<div class="graphe-boite"><svg viewBox="0 0 ${L} ${H}" width="100%" height="${H}" role="img">${svg.contenu}</svg><div class="bulle" hidden></div></div>`;
  // Survol / appui : on affiche la valeur du point le plus proche
  const boite = zone.firstChild, bulle = boite.querySelector('.bulle'), s = boite.querySelector('svg');
  const montrer = e => {
    const r = s.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * L;
    const i = svg.indexDe(x);
    if (i == null) return;
    boite.querySelectorAll('.actif').forEach(n => n.classList.remove('actif'));
    boite.querySelector(`[data-i="${i}"]`)?.classList.add('actif');
    bulle.innerHTML = svg.texteDe(i);
    bulle.hidden = false;
    const px = svg.xDe(i) / L * r.width;
    bulle.style.left = Math.min(Math.max(px, 60), r.width - 60) + 'px';
  };
  s.addEventListener('pointerdown', montrer);
  s.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' || e.buttons) montrer(e); });
  s.addEventListener('pointerleave', () => { bulle.hidden = true; boite.querySelectorAll('.actif').forEach(n => n.classList.remove('actif')); });
}

function echelle(min, max) {
  if (min === max) { min -= 1; max += 1; }
  const marge = (max - min) * 0.12;
  return [min - marge, max + marge];
}

function grille({ L, m, h }, y0, y1, dec = 0) {
  let g = '';
  for (let k = 0; k <= 3; k++) {
    const v = y0 + (y1 - y0) * k / 3;
    const y = m.h + h - h * k / 3;
    g += `<line x1="${m.g}" x2="${L - m.d}" y1="${y}" y2="${y}" stroke="${C.grille}" stroke-width="1"/>
      <text x="${m.g - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="${C.texte}">${fmt(v, dec)}</text>`;
  }
  return g;
}

function courbe(zone, points, { unite = '', dec = 1, cible = null } = {}) {
  if (points.length < 2) {
    zone.innerHTML = `<p class="vide-liste">${points.length ? 'Encore une mesure un autre jour pour voir la courbe.' : 'Pas encore de mesure.'}</p>`;
    return;
  }
  const t0 = new Date(points[0].date).getTime(), t1 = new Date(points.at(-1).date).getTime();
  const vals = points.map(p => p.v).concat(cible != null ? [cible] : []);
  const [y0, y1] = echelle(Math.min(...vals), Math.max(...vals));
  cadre(zone, points.length, d => {
    const X = p => d.m.g + (new Date(p.date).getTime() - t0) / (t1 - t0 || 1) * d.w;
    const Y = v => d.m.h + d.h - (v - y0) / (y1 - y0) * d.h;
    let c = grille(d, y0, y1, dec >= 1 && y1 - y0 < 6 ? 1 : 0);
    if (cible != null) c += `<line x1="${d.m.g}" x2="${d.L - d.m.d}" y1="${Y(cible)}" y2="${Y(cible)}" stroke="${C.cible}" stroke-width="1.5" stroke-dasharray="5 4"/>
      <text x="${d.L - d.m.d}" y="${Y(cible) - 5}" text-anchor="end" font-size="11" fill="${C.cible}">cible ${fmt(cible, 1)}</text>`;
    c += `<polyline points="${points.map(p => `${X(p)},${Y(p.v)}`).join(' ')}" fill="none" stroke="${C.trait}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    c += points.map((p, i) => `<circle class="point-g" data-i="${i}" cx="${X(p)}" cy="${Y(p.v)}" r="4" fill="${C.trait}" stroke="#fff" stroke-width="2"/>`).join('');
    c += `<text x="${d.m.g}" y="${d.H - 6}" font-size="11" fill="${C.texte}">${jourCourt(points[0].date)}</text>
      <text x="${d.L - d.m.d}" y="${d.H - 6}" text-anchor="end" font-size="11" fill="${C.texte}">${jourCourt(points.at(-1).date)}</text>`;
    return {
      contenu: c,
      xDe: i => X(points[i]),
      indexDe: x => points.reduce((best, p, i) => Math.abs(X(p) - x) < Math.abs(X(points[best]) - x) ? i : best, 0),
      texteDe: i => `<b>${fmt(points[i].v, dec)} ${unite}</b>${jourCourt(points[i].date)}`,
    };
  });
}

function barres(zone, items, { unite = 'kcal', cible = null } = {}) {
  if (!items.some(x => x.v > 0)) { zone.innerHTML = '<p class="vide-liste">Rien de saisi sur la période.</p>'; return; }
  const max = Math.max(...items.map(x => x.v), ...items.map(x => x.cible || 0), cible || 0) * 1.1;
  cadre(zone, items.length, d => {
    const pas = d.w / items.length, larg = Math.max(3, Math.min(26, pas - 2));
    const X = i => d.m.g + pas * i + (pas - larg) / 2;
    const Y = v => d.m.h + d.h - v / max * d.h;
    let c = grille(d, 0, max);
    c += items.map((x, i) => x.v > 0
      ? `<path class="barre-g" data-i="${i}" d="M${X(i)},${d.m.h + d.h} V${Y(x.v) + 4} q0,-4 4,-4 h${larg - 8} q4,0 4,4 V${d.m.h + d.h} Z" fill="${C.trait}"/>`
      : `<rect data-i="${i}" x="${X(i)}" y="${d.m.h + d.h - 2}" width="${larg}" height="2" fill="${C.grille}"/>`).join('');
    // Objectif : un trait par barre (il varie avec les activités)
    c += items.map((x, i) => x.cible ? `<line x1="${X(i) - 1}" x2="${X(i) + larg + 1}" y1="${Y(x.cible)}" y2="${Y(x.cible)}" stroke="${C.cible}" stroke-width="2"/>` : '').join('');
    const pasLib = Math.ceil(items.length / 6);
    c += items.map((x, i) => i % pasLib === 0 || i === items.length - 1 ? `<text x="${X(i) + larg / 2}" y="${d.H - 6}" text-anchor="middle" font-size="10.5" fill="${C.texte}">${x.lib}</text>` : '').join('');
    return {
      contenu: c,
      xDe: i => X(i) + larg / 2,
      indexDe: x => Math.max(0, Math.min(items.length - 1, Math.floor((x - d.m.g) / pas))),
      texteDe: i => `<b>${fmt(items[i].v)} ${unite}</b>${items[i].bulle}${items[i].cible ? ` · objectif ${fmt(items[i].cible)}` : ''}`,
    };
  });
}

// ---------- Contenu ----------
let mesureChoisie = 'tour_taille';
let periode = 7;
let contexte = null; // { objectifDuJour(date) }

export function initStats(ctx) {
  contexte = ctx;
  $('choix-mesure').addEventListener('click', e => {
    const b = e.target.closest('[data-mesure]');
    if (!b) return;
    mesureChoisie = b.dataset.mesure;
    afficherMesures();
  });
  $('periode-apports').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    periode = +b.dataset.v;
    [...$('periode-apports').children].forEach(x => x.classList.toggle('actif', x === b));
    afficherApports();
  });
}

export function afficherStats() {
  afficherPoids();
  afficherMesures();
  afficherApports();
  afficherActivites();
}

function chiffres(zone, cases) {
  zone.innerHTML = cases.map(([t, v, s]) => `<div><span>${t}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div>`).join('');
}

function serie(cle) {
  return tous('SELECT date, valeur AS v FROM mesure WHERE cle = ? ORDER BY date', [cle]);
}

function signe(v, dec = 1) {
  return (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), dec);
}

function afficherPoids() {
  const pts = serie('poids');
  const cible = +un("SELECT valeur FROM profil WHERE cle = 'poids_cible'")?.valeur || null;
  if (pts.length) {
    const dernier = pts.at(-1).v, premier = pts[0].v;
    chiffres($('stat-poids-chiffres'), [
      ['Actuel', `${fmt(dernier, 1)} kg`],
      ['Depuis le début', `${signe(dernier - premier)} kg`, jourCourt(pts[0].date)],
      ...(cible ? [['Reste', `${fmt(Math.max(0, dernier - cible), 1)} kg`, `cible ${fmt(cible, 1)}`]] : []),
    ]);
  } else $('stat-poids-chiffres').innerHTML = '';
  courbe($('graphe-poids'), pts, { unite: 'kg', cible });
}

function afficherMesures() {
  const dispo = MESURES.slice(1).filter(([c]) => un('SELECT COUNT(*) AS n FROM mesure WHERE cle = ?', [c]).n);
  if (!dispo.length) {
    $('choix-mesure').innerHTML = '';
    $('stat-mesure-chiffres').innerHTML = '';
    $('graphe-mesure').innerHTML = '<p class="vide-liste">Saisis tes mensurations dans le profil pour suivre leur évolution.</p>';
    return;
  }
  if (!dispo.some(([c]) => c === mesureChoisie)) mesureChoisie = dispo[0][0];
  $('choix-mesure').innerHTML = dispo.map(([c, nom]) => `<button class="puce${c === mesureChoisie ? ' choisie' : ''}" data-mesure="${c}">${nom}</button>`).join('');
  const pts = serie(mesureChoisie);
  const dernier = pts.at(-1).v, premier = pts[0].v;
  chiffres($('stat-mesure-chiffres'), [['Actuel', `${fmt(dernier, 1)} cm`], ['Depuis le début', `${signe(dernier - premier)} cm`, jourCourt(pts[0].date)]]);
  courbe($('graphe-mesure'), pts, { unite: 'cm' });
}

function joursPeriode(n) {
  const jours = [];
  for (let k = n - 1; k >= 0; k--) { const d = new Date(); d.setDate(d.getDate() - k); jours.push(dateIso(d)); }
  return jours;
}

function afficherApports() {
  const jours = joursPeriode(periode);
  const parJour = Object.fromEntries(tous(`SELECT j.date, SUM(a.kcal * j.grammes / 100) AS kcal, SUM(a.proteines * j.grammes / 100) AS prot,
      SUM(a.glucides * j.grammes / 100) AS gluc, SUM(a.lipides * j.grammes / 100) AS lip, SUM(COALESCE(a.fibres, 0) * j.grammes / 100) AS fibres
    FROM journal j JOIN aliment a ON a.id = j.aliment_id LEFT JOIN journee_repas jr ON jr.date = j.date AND jr.repas = j.repas
    WHERE j.date >= ? AND COALESCE(jr.actif, 1) = 1 AND ${JOUR_COMPTE} GROUP BY j.date`, [jours[0]]).map(l => [l.date, l]));

  const items = jours.map(date => {
    const t = parJour[date];
    const obj = contexte.objectifDuJour(date);
    const v = t?.kcal ?? 0;
    return { v, cible: obj?.objectif, depasse: obj && v > obj.objectif, lib: periode <= 7
      ? new Date(date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '')
      : new Date(date + 'T12:00:00').getDate(), bulle: jourCourt(date) };
  });
  barres($('graphe-kcal'), items);

  // Taux de remplissage moyen des objectifs (jours saisis seulement)
  const saisis = jours.filter(d => parJour[d]);
  if (!saisis.length) { $('stat-macros').innerHTML = ''; $('stat-micros').innerHTML = ''; return; }
  const moyPct = (col, cleObj) => {
    const vals = saisis.map(d => { const o = contexte.objectifDuJour(d); return o?.[cleObj] ? parJour[d][col] / o[cleObj] * 100 : null; }).filter(v => v != null);
    return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  };
  const moy = col => saisis.reduce((s, d) => s + parJour[d][col], 0) / saisis.length;
  const lignes = [
    ['Calories', moyPct('kcal', 'objectif'), `${fmt(moy('kcal'))} kcal/j`, 'k'],
    ['Protéines', moyPct('prot', 'prot'), `${fmt(moy('prot'))} g/j`, 'p'],
    ['Glucides', moyPct('gluc', 'gluc'), `${fmt(moy('gluc'))} g/j`, 'g'],
    ['Lipides', moyPct('lip', 'lip'), `${fmt(moy('lip'))} g/j`, 'l'],
    ['Fibres', moy('fibres') / 30 * 100, `${fmt(moy('fibres'))} g/j (repère 30 g)`, 'f'],
  ];
  $('stat-macros').innerHTML = `<h3 class="sous-titre">Objectifs atteints en moyenne <small>(${saisis.length} jour${saisis.length > 1 ? 's' : ''} saisi${saisis.length > 1 ? 's' : ''})</small></h3>` +
    lignes.map(([nom, pct, detail, cls]) => `<div class="remplissage ${cls}">
      <span>${nom}</span><span class="val">${pct != null ? fmt(pct) + ' %' : '—'}</span>
      <span class="barre"><i style="width:${Math.min(100, pct ?? 0)}%"></i>${pct > 100 ? `<em style="left:${100 / pct * 100}%"></em>` : ''}</span>
      <small>${detail}</small></div>`).join('');

  const tousMicros = tous(`SELECT n.code, n.nom, n.ar, n.sens, n.mini, n.maxi, n.echelle, SUM(an.valeur * j.grammes / 100) / ? AS moy
    FROM journal j JOIN aliment_nutriment an ON an.aliment_id = j.aliment_id JOIN nutriment n ON n.id = an.nutriment_id
    LEFT JOIN journee_repas jr ON jr.date = j.date AND jr.repas = j.repas
    WHERE j.date >= ? AND COALESCE(jr.actif, 1) = 1 AND ${JOUR_COMPTE} AND (n.ar IS NOT NULL OR n.code = 'retinol') GROUP BY n.id`, [saisis.length, jours[0]]);
  const retinol = tousMicros.find(x => x.code === 'retinol')?.moy ?? 0;
  const kcalObj = saisis.map(d => contexte.objectifDuJour(d)?.objectif).filter(Boolean);
  const kcalMoy = kcalObj.length ? kcalObj.reduce((s, v) => s + v, 0) / kcalObj.length : null;
  const micros = tousMicros.filter(x => x.ar).map(x => ({ ...x, total: x.moy, pct: x.moy / x.ar * 100 })).sort((a, b) => a.pct - b.pct);
  $('stat-micros').innerHTML = micros.length ? `<h3 class="sous-titre">Micronutriments <small>(% des apports de référence)</small></h3>` +
    micros.map(x => `<div class="micro"><span>${el(x.nom)}</span><span class="val">${contexte.pastille(x, kcalMoy, retinol)}${fmt(x.pct)} %</span><span class="barre"><i style="width:${Math.min(100, x.pct)}%"></i></span></div>`).join('') : '';
}

function afficherActivites() {
  const d30 = joursPeriode(30)[0];
  const t = un(`SELECT COUNT(*) AS n, COALESCE(SUM(kcal), 0) AS kcal,
      COALESCE(SUM(CASE WHEN type = 'course' THEN distance_km END), 0) AS km_course,
      COALESCE(SUM(CASE WHEN type = 'natation' THEN distance_km END), 0) AS km_nage,
      COALESCE(SUM(duree_min), 0) AS minutes FROM activite WHERE date >= ?`, [d30]);
  $('stat-activites').innerHTML = `<div class="stat-chiffres">
    <div><span>Séances (30 j)</span><b>${t.n}</b></div>
    <div><span>Course</span><b>${fmt(t.km_course, 1)} km</b></div>
    <div><span>Natation</span><b>${fmt(t.km_nage * 1000)} m</b></div>
    <div><span>Dépensé</span><b>${fmt(t.kcal)} kcal</b><small>${fmt(t.minutes / 60, 1)} h</small></div></div>`;
  // Calories par semaine sur 8 semaines
  const semaines = [];
  const lundi = new Date(); lundi.setDate(lundi.getDate() - ((lundi.getDay() + 6) % 7));
  for (let k = 7; k >= 0; k--) {
    const deb = new Date(lundi); deb.setDate(deb.getDate() - 7 * k);
    const fin = new Date(deb); fin.setDate(fin.getDate() + 6);
    const s = un('SELECT COALESCE(SUM(kcal), 0) AS kcal, COUNT(*) AS n FROM activite WHERE date BETWEEN ? AND ?', [dateIso(deb), dateIso(fin)]);
    semaines.push({ v: s.kcal, lib: jourCourt(dateIso(deb)).replace(/\s.*/, '') + '/' + (deb.getMonth() + 1), bulle: `semaine du ${jourCourt(dateIso(deb))} · ${s.n} séance${s.n > 1 ? 's' : ''}` });
  }
  barres($('graphe-activites'), semaines);
}
