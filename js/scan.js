// Scan de code-barres (BarcodeDetector natif de Chrome Android) + recherche Open Food Facts.
import * as N from './nutrition.js';
import { toast } from './util.js';

const $ = id => document.getElementById(id);
let flux = null, boucle = null, occupe = false, rappel = null, rappelInconnu = null, inconnu = null;

export function ouvrirScan({ surProduit, surInconnu = null }) {
  rappel = surProduit;
  rappelInconnu = surInconnu;
  inconnu = null;
  $('scan-creer').hidden = true;
  occupe = false;
  $('scan-code').value = '';
  $('scan-texte').textContent = 'Vise le code-barres';
  $('scan').hidden = false;
  history.pushState({ vue: 'scan' }, '');
  demarrerCamera();
}

function arreterCamera() {
  cancelAnimationFrame(boucle);
  boucle = null;
  flux?.getTracks().forEach(t => t.stop());
  flux = null;
  $('scan-video').srcObject = null;
}

function fermer() {
  arreterCamera();
  $('scan').hidden = true;
}

async function demarrerCamera() {
  if (!('BarcodeDetector' in window)) {
    $('scan-texte').textContent = 'Scan automatique indisponible ici : saisis le code sous le produit';
    return;
  }
  try {
    flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
  } catch {
    $('scan-texte').textContent = 'Caméra refusée : saisis le code sous le produit';
    return;
  }
  const video = $('scan-video');
  video.srcObject = flux;
  await video.play().catch(() => {});
  const detecteur = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
  const analyser = async () => {
    if (!flux) return;
    if (!occupe && video.readyState >= 2) {
      try {
        const codes = await detecteur.detect(video);
        if (codes.length) { traiter(codes[0].rawValue); return; }
      } catch { /* image suivante */ }
    }
    boucle = requestAnimationFrame(analyser);
  };
  analyser();
}

async function traiter(code) {
  code = String(code).replace(/\D/g, '');
  if (code.length < 8 || occupe) return;
  occupe = true;
  navigator.vibrate?.(40);
  arreterCamera();
  $('scan-texte').textContent = `Recherche du produit ${code}…`;
  try {
    let a = N.alimentParCode(code);
    if (!a) a = await N.importerOff(code);
    if (!a) { proposerCreation(code, null, 'Produit inconnu'); return; }
    if (a.incomplet) { proposerCreation(code, a, `« ${a.nom || code} » n'a pas de valeurs nutritionnelles sur Open Food Facts`); return; }
    $('scan').hidden = true;
    rappel?.(a);
  } catch {
    proposerCreation(code, null, 'Pas de connexion : impossible de joindre Open Food Facts');
  }
}

// Code-barres inconnu : on propose de créer sa fiche, elle sera reconnue au prochain scan
function proposerCreation(code, trouve, msg) {
  if (!rappelInconnu) { echec(msg); return; }
  inconnu = { ean: code, nom: trouve?.nom || '', marque: trouve?.marque || '' };
  $('scan-creer').hidden = false;
  echec(`${msg}. Crée sa fiche pour qu'il soit reconnu la prochaine fois.`);
}

function echec(msg) {
  toast(msg);
  $('scan-texte').textContent = msg;
  occupe = false;
  setTimeout(() => { if (!$('scan').hidden && !flux) demarrerCamera(); }, 1800);
}

$('scan').querySelector('[data-fermer]').onclick = () => history.back();
$('scan-creer').onclick = () => {
  if (!inconnu) return;
  const infos = inconnu;
  fermer();
  rappelInconnu?.(infos);
};
$('scan').addEventListener('fermer', fermer);
$('scan-manuel').addEventListener('submit', e => {
  e.preventDefault();
  traiter($('scan-code').value);
});
