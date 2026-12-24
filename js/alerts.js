// Laptop alerts: room watch on the laptop JARVIS can notify this iPhone. Standard Web Push for home-screen apps: iOS
// gives this app a push address, and the laptop sends to it through Apple. No server and no account. The pairing code
// holds that address, the keys that encrypt messages for this phone, and a signing key made for this pairing. It is
// shown once for Ben to paste into the laptop and is not kept here.
export const PREFIX = 'JARVIS-ALERTS-1.';
const b64u = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Push subscription + signing key (JWK) -> the code to paste into the laptop. Pure; tested. */
export function pairingCode(sub, jwk) {
  const j = sub.toJSON(), data = { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, key: { x: jwk.x, y: jwk.y, d: jwk.d } };
  return PREFIX + b64u(new TextEncoder().encode(JSON.stringify(data)));
}
/** Can this app get alerts here? '' = yes, else what to do. Pure; tested. */
export function alertsProblem({ push, standalone }) {
  if (!standalone) return 'Open JARVIS from your home screen first (Share › Add to Home Screen).';
  return push ? '' : 'This iPhone needs iOS 16.4 or later for alerts.';
}
/** Everything slow, done before the tap: iOS only allows asking for notifications straight from a tap. */
export async function prepare(crypto = globalThis.crypto) {
  const reg = await navigator.serviceWorker.ready;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { reg, pub: new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)), jwk: await crypto.subtle.exportKey('jwk', pair.privateKey), old: await reg.pushManager.getSubscription() };
}
/** Subscribe and return the pairing code. An earlier pairing stops working. */
export async function pairPhone({ reg, pub, jwk, old }) {
  if (old) await old.unsubscribe();
  return pairingCode(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pub }), jwk);
}
