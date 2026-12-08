// Rappels de saisie à 8 h et 20 h : notifications envoyées par le Worker Cloudflare « macroc-rappels » (gratuit).
// L'adresse du Worker est gardée dans le profil ; l'abonnement est propre à chaque téléphone.
const CLE = 'macroc.rappels';

const base = (url) => url.trim().replace(/\/+$/, '');
const octets = (b64) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - b64.length % 4) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

export const supporte = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const actifs = () => !!localStorage.getItem(CLE);

async function appel(url, chemin, corps) {
  const rep = await fetch(base(url) + chemin, corps ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) } : {});
  const r = await rep.json().catch(() => ({}));
  if (!rep.ok) throw new Error(r.erreur || `le relais répond ${rep.status}`);
  return r;
}

export async function activer(url) {
  if (!supporte()) throw new Error('Notifications indisponibles sur ce navigateur');
  if (!/^https:\/\//.test(url || '')) throw new Error("Indique l'adresse du relais de rappels (https://…)");
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications refusées : autorise-les dans les réglages du site');
  const reg = await navigator.serviceWorker.ready;
  const { cle } = await appel(url, '/cle');
  let abo = await reg.pushManager.getSubscription();
  // abonnement fait avec une autre clé (autre relais) : on le refait
  if (abo && abo.options?.applicationServerKey) {
    const actuelle = new Uint8Array(abo.options.applicationServerKey);
    const voulue = octets(cle);
    if (actuelle.length !== voulue.length || actuelle.some((b, i) => b !== voulue[i])) { await abo.unsubscribe(); abo = null; }
  }
  abo ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: octets(cle) });
  await appel(url, '/abonner', abo.toJSON());
  localStorage.setItem(CLE, abo.endpoint);
}

export async function desactiver(url) {
  const reg = await navigator.serviceWorker.ready;
  const abo = await reg.pushManager.getSubscription();
  if (abo) {
    if (url) await appel(url, '/desabonner', { endpoint: abo.endpoint }).catch(() => {});
    await abo.unsubscribe();
  }
  localStorage.removeItem(CLE);
}

export async function tester(url) {
  const reg = await navigator.serviceWorker.ready;
  const abo = await reg.pushManager.getSubscription();
  if (!abo) throw new Error('Active d\'abord les rappels');
  const r = await appel(url, '/tester', { endpoint: abo.endpoint });
  if (!r.ok) throw new Error(`le service de notifications répond ${r.statut}`);
}
