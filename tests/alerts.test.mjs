import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { pairingCode, alertsProblem, PREFIX } from '../js/alerts.js';

const LAPTOP = new URL('../../jarvis_2.0/app/phonealert.js', import.meta.url);
async function phone() {
  const s = globalThis.crypto.subtle, b = (u) => Buffer.from(u).toString('base64url');
  const vapid = await s.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']), dh = await s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sub = { toJSON: () => ({ endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: b(pub), auth: b(new Uint8Array(16).fill(7)) } }) }, pub = await s.exportKey('raw', dh.publicKey);
  return { sub, jwk: await s.exportKey('jwk', vapid.privateKey) };
}
test('the pairing code carries the push address and keys, and nothing else', async () => {
  const { sub, jwk } = await phone(), code = pairingCode(sub, jwk); assert.ok(code.startsWith(PREFIX));
  const d = JSON.parse(Buffer.from(code.slice(PREFIX.length), 'base64url')); assert.deepEqual(Object.keys(d), ['endpoint', 'p256dh', 'auth', 'key']); assert.deepEqual(Object.keys(d.key), ['x', 'y', 'd']);
});
test('the laptop accepts the phone\'s code (when both repos sit side by side)', { skip: !fs.existsSync(LAPTOP) }, async () => {
  const { sub, jwk } = await phone(), l = createRequire(import.meta.url)(LAPTOP.pathname);
  assert.equal(l.PREFIX, PREFIX); assert.equal(l.parsePairing(pairingCode(sub, jwk)).key.d, jwk.d);
});
test('what is missing for alerts', () => {
  assert.equal(alertsProblem({ push: true, standalone: true }), ''); assert.match(alertsProblem({ push: false, standalone: false }), /home screen/); assert.match(alertsProblem({ push: false, standalone: true }), /16\.4/);
});
test('every push shows a notification, whatever it holds', () => {
  const on = {}, shown = [];
  vm.runInNewContext(fs.readFileSync('sw.js', 'utf8'), { self: { addEventListener: (t, f) => { on[t] = f; }, registration: { showNotification: (t, o) => shown.push([t, o.body]) }, location: {} } });
  for (const data of [{ json: () => ({ title: 'JARVIS · Room watch', body: 'Something moved.' }) }, { json: () => { throw new Error('x'); } }, null, { json: () => ({ title: 5 }) }]) on.push({ data, waitUntil() {} });
  assert.equal(shown.length, 4); assert.deepEqual(shown[0], ['JARVIS · Room watch', 'Something moved.']); assert.ok(shown.every(([t, b]) => t && b));
});
