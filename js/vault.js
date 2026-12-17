// The OpenAI key, encrypted on the phone with a PIN (PBKDF2-SHA256, 310,000 rounds -> AES-GCM 256).
// Only the encrypted blob is stored; the key exists in memory only while JARVIS is unlocked, and is sent only to
// api.openai.com. A wrong PIN fails the AES-GCM check; repeated wrong PINs add a growing wait.

const ROUNDS = 310000;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Basic key shape check (the real check is a call to OpenAI). Pure; tested. */
export function looksLikeKey(k) { return /^sk-[A-Za-z0-9_-]{20,}$/.test(String(k || '').trim()); }
/** 4 to 12 digits. Pure; tested. */
export function validPin(p) { return /^\d{4,12}$/.test(String(p || '')); }
/** Seconds to wait after n wrong PINs in a row (0 for the first 4). Pure; tested. */
export function lockoutSeconds(n) { return n < 5 ? 0 : Math.min(3600, 30 * 2 ** (n - 5)); }

async function derive(pin, salt, crypto) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ROUNDS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(apiKey, pin, crypto = globalThis.crypto) {
  if (!looksLikeKey(apiKey)) throw new Error("That doesn't look like an OpenAI API key (it starts with sk-).");
  if (!validPin(pin)) throw new Error('Choose a PIN of 4 to 12 digits.');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await derive(pin, salt, crypto), enc.encode(apiKey.trim())));
  return { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

export async function open(blob, pin, crypto = globalThis.crypto) {
  if (!blob || blob.v !== 1) throw new Error('No key saved on this phone.');
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, await derive(pin, unb64(blob.salt), crypto), unb64(blob.ct));
    return dec.decode(pt);
  } catch { throw new Error('Wrong PIN.'); }
}

/** Vault stored under jarvis.vault, with the wrong-PIN counter. */
export class Vault {
  constructor(storage = globalThis.localStorage, crypto = globalThis.crypto, now = () => Date.now()) { Object.assign(this, { s: storage, crypto, now }); this.key = null; }
  get blob() { try { return JSON.parse(this.s.getItem('jarvis.vault')); } catch { return null; } }
  get hasKey() { return !!this.blob; }
  get unlocked() { return !!this.key; }
  get _fails() { try { return JSON.parse(this.s.getItem('jarvis.vault_fails')) || { n: 0, at: 0 }; } catch { return { n: 0, at: 0 }; } }
  waitSeconds() { const f = this._fails; return Math.max(0, Math.ceil(lockoutSeconds(f.n) - (this.now() - f.at) / 1000)); }
  async save(apiKey, pin) { const b = await seal(apiKey, pin, this.crypto); this.s.setItem('jarvis.vault', JSON.stringify(b)); this.key = apiKey.trim(); this.s.removeItem('jarvis.vault_fails'); }
  async unlock(pin) {
    const w = this.waitSeconds(); if (w > 0) throw new Error(`Too many wrong PINs. Try again in ${w} s.`);
    try { this.key = await open(this.blob, pin, this.crypto); this.s.removeItem('jarvis.vault_fails'); return true; }
    catch (e) { const f = this._fails; this.s.setItem('jarvis.vault_fails', JSON.stringify({ n: f.n + 1, at: this.now() })); throw e; }
  }
  lock() { this.key = null; }
  remove() { this.s.removeItem('jarvis.vault'); this.s.removeItem('jarvis.vault_fails'); this.key = null; }
}
