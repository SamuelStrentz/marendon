export function fmt(n, dec = 0) {
  if (n == null || !isFinite(n)) return '—';
  return Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: dec });
}

export function el(txt) {
  return String(txt ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function normaliser(s) {
  return String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae');
}

export function dateIso(d) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

export function libelleJour(iso) {
  const auj = dateIso(new Date());
  const hier = new Date(); hier.setDate(hier.getDate() - 1);
  const dem = new Date(); dem.setDate(dem.getDate() + 1);
  if (iso === auj) return "Aujourd'hui";
  if (iso === dateIso(hier)) return 'Hier';
  if (iso === dateIso(dem)) return 'Demain';
  const d = new Date(iso + 'T00:00:00');
  const s = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

let minuteurToast;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => { t.hidden = true; }, 2600);
}
