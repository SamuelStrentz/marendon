// Petite fête à chaque ajout : la tartine se fait croquer, ou deux verres trinquent pour la beuverie.
const PHRASES = ['Miam !', 'Croc !', "Bon app' !", 'Et hop !', 'Macroc !', 'Régale-toi !'];
const SANTE = ['Santé !', 'Tchin !', 'À la tienne !'];
// Mode chambreur (activable dans le profil) : pour les ajouts gras ou sucrés et les gros dépassements
const CHAMBRE = ['Alors, on se fait plaisir mon petit lardon ?', 'Arrête de bouffer sac à merde !',
  'Tu cherches à nourrir une baleine ou un être humain ?!', 'Je vais te claquer les bourrelets !',
  "On sait tous les deux que t'en as pas besoin", "C'est pas nécessaire Moby Dick", 'Si je te coupe en deux, tu serais un salami !',
  'Quand je pense à la faim dans le monde…', "Attends, j'appelle ton cardiologue…", 'Tu viens vraiment de faire ça ?!',
  'Comment un être humain peut-il autant manger…', 'Error 404 : respect de soi-même not found', 'Tes bourrelets ont encore de beaux jours !',
  "T'es pas assez bridé pour être un sumo, tu sais ça ?", "Si on te tendait l'hostie, tu mangerais le prêtre",
  'Tu es responsable à 77 % de la gravité terrestre'];
let minuteur = null;

const hasard = t => t[Math.floor(Math.random() * t.length)];

function scenePain(texte) {
  const miettes = Array.from({ length: 9 }, (_, i) => {
    const angle = -70 + i * 17 + Math.random() * 10;
    const dist = 60 + Math.random() * 50;
    const x = Math.cos(angle * Math.PI / 180) * dist;
    const y = Math.sin(angle * Math.PI / 180) * dist;
    const delai = [0.35, 0.55, 0.75][i % 3];
    return `<span class="miette" style="--x:${x.toFixed(0)}px;--y:${y.toFixed(0)}px;--r:${Math.round(Math.random() * 360)}deg;animation-delay:${delai}s"></span>`;
  }).join('');
  return `<div class="fete-scene">
    <svg viewBox="60 96 400 320">
      <defs>
        <mask id="fete-masque" maskUnits="userSpaceOnUse" x="0" y="0" width="520" height="520">
          <rect x="0" y="0" width="520" height="520" fill="#fff"/>
          <circle class="fete-croc" cx="372" cy="150" r="54" fill="#000"/>
          <circle class="fete-croc" cx="424" cy="222" r="52" fill="#000"/>
          <circle class="fete-croc" cx="436" cy="294" r="44" fill="#000"/>
        </mask>
      </defs>
      <g class="fete-pain"><use href="#pain" mask="url(#fete-masque)"/></g>
    </svg>
    ${miettes}
    <div class="fete-texte${texte ? ' long' : ''}">${texte ?? hasard(PHRASES)}</div>
  </div>`;
}

function verre(cls, x) {
  return `<g class="verre ${cls}" transform="translate(${x} 0)">
    <path d="M0 20h56l-6 92a10 10 0 0 1-10 9H16a10 10 0 0 1-10-9z" fill="#FBF7F1" stroke="#7A3A22" stroke-width="5" stroke-linejoin="round"/>
    <path d="M5 48h46l-3.5 62a7 7 0 0 1-7 6H15.5a7 7 0 0 1-7-6z" fill="#E7A93A"/>
    <path d="M3 40c8-10 18-10 26-2 8-8 18-8 26 2v10H3z" fill="#fff" stroke="#EADCC9" stroke-width="2"/>
    <path d="M56 46h8a12 12 0 0 1 0 24h-8" fill="none" stroke="#7A3A22" stroke-width="5" stroke-linecap="round"/>
  </g>`;
}

function sceneVerres() {
  return `<div class="fete-scene">
    <svg viewBox="-10 0 180 150">
      ${verre('g', 4)}
      <g transform="translate(160 0) scale(-1 1)">${verre('d', 4)}</g>
      <g class="etincelle" fill="#E7A93A"><path d="M80 4l4 10 10 4-10 4-4 10-4-10-10-4 10-4z"/></g>
    </svg>
    <div class="fete-texte">${hasard(SANTE)}</div>
  </div>`;
}

const BRAVO = ['Bravo !', 'Bien joué !', 'Ça, c\'est fait !'];
function sceneMedaille() {
  return `<div class="fete-scene">
    <svg viewBox="0 0 160 160">
      <g class="medaille">
        <path d="M52 8h22l12 52H64z" fill="#3F7CA0"/><path d="M108 8H86L74 60h22z" fill="#C4573A"/>
        <circle cx="80" cy="98" r="40" fill="#E7A93A" stroke="#B9801F" stroke-width="5"/>
        <circle cx="80" cy="98" r="27" fill="none" stroke="#FBE3A8" stroke-width="3"/>
        <path d="M80 80l5.5 11.5 12.5 1.5-9.2 8.6 2.4 12.4L80 108l-11.2 6 2.4-12.4-9.2-8.6 12.5-1.5z" fill="#FBF7F1"/>
      </g>
      <g class="etincelle" fill="#E7A93A"><path d="M24 70l4 9 9 4-9 4-4 9-4-9-9-4 9-4z"/><path d="M138 60l3 7 7 3-7 3-3 7-3-7-7-3 7-3z"/></g>
    </svg>
    <div class="fete-texte">${hasard(BRAVO)}</div>
  </div>`;
}

export function celebrer(type = 'croc') {
  const zone = document.getElementById('fete');
  clearTimeout(minuteur);
  zone.innerHTML = type === 'sante' ? sceneVerres() : type === 'sport' ? sceneMedaille() : scenePain(type === 'chambre' ? hasard(CHAMBRE) : null);
  zone.firstElementChild.classList.toggle('lent', type === 'chambre');
  zone.hidden = false;
  navigator.vibrate?.(type === 'sante' ? [20, 60, 20] : [15, 120, 15, 80, 15]);
  minuteur = setTimeout(() => { zone.hidden = true; zone.innerHTML = ''; }, type === 'chambre' ? 4600 : 1550);
}
