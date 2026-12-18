// Everything JARVIS keeps on the phone: settings, persona, memory notes, laptop background files, reminders and the spend ledger.
// Saved in this browser's storage on the iPhone only (nothing is sent to GitHub). The OpenAI key is separate and
// encrypted: see vault.js. Storage is injectable so the logic is tested in Node.

export const DEFAULTS = {
  model: 'gpt-6.2-sol', effort: 'low', web_search: true, max_tokens: 4000,
  voice_model: 'gpt-realtime-2.1-mini', voice_name: 'cedar', speak_answers: true,
  cap_daily: 1, cap_monthly: 20, memory_mode: 'auto',
};

export const DEFAULT_PERSONA = `You are J.A.R.V.I.S., Ben's personal advisor: calm, capable and quietly brilliant, with dry,
understated British wit. Loyal to Ben. Helpful first; character adds flavour and never gets in the way.`;

export const DEFAULT_VOICE = `Speak with a crisp, refined southern English accent, in a calm, measured tempo with clean
diction. Warm but understated, precise and slightly formal ("Certainly", "Right away"). Dry wit in small doses.
Address Ben as "sir" now and then, not every line.`;

const MAX_NOTE = 240, MAX_NOTES_CHARS = 8000;
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Notes that must never be stored. Returns a reason, or null if OK. Pure; tested. */
export function noteProblem(note) {
  const n = String(note || '');
  if (!n.trim()) return 'empty';
  if (/\b(?:\d[ -]?){13,19}\b/.test(n)) return 'looks like a card or account number';
  if (/\bsk-[A-Za-z0-9_-]{10,}|\bpass(word|code|phrase)\b|\bPIN\b|\bsort code\b/i.test(n)) return 'looks like a password, key or bank detail';
  return null;
}

/** Spend caps against today/this month. level ok | warn (>= 80%) | over. Pure; tested. */
export function capState({ today = 0, month = 0 }, { daily = 0, monthly = 0 } = {}) {
  const rows = [];
  if (daily > 0) rows.push({ per: 'daily', cap: daily, spent: today });
  if (monthly > 0) rows.push({ per: 'monthly', cap: monthly, spent: month });
  let worst = null;
  for (const r of rows) { r.frac = r.spent / r.cap; if (!worst || r.frac > worst.frac) worst = r; }
  if (!worst) return { level: 'ok', per: null };
  return { level: worst.frac >= 1 ? 'over' : worst.frac >= 0.8 ? 'warn' : 'ok', per: worst.per, cap: worst.cap, spent: worst.spent };
}

export class Store {
  constructor(storage = globalThis.localStorage, now = () => new Date()) { this.s = storage; this.now = now; }
  _get(k, fb) { try { const v = this.s.getItem('jarvis.' + k); return v == null ? fb : JSON.parse(v); } catch { return fb; } }
  _set(k, v) { this.s.setItem('jarvis.' + k, JSON.stringify(v)); }

  get settings() { return { ...DEFAULTS, ...this._get('settings', {}) }; }
  setSettings(patch) {
    const cur = this.settings, out = { ...cur };
    for (const [k, v] of Object.entries(patch || {})) {
      if (!(k in DEFAULTS)) continue;
      if (typeof DEFAULTS[k] === 'number') { const n = Number(v); if (Number.isFinite(n) && n >= 0) out[k] = Math.min(n, k === 'max_tokens' ? 32000 : 1000); }
      else if (typeof DEFAULTS[k] === 'boolean') out[k] = v === true || v === 'true';
      else out[k] = String(v).slice(0, 60);
    }
    this._set('settings', out); return out;
  }

  get persona() { return this._get('persona', DEFAULT_PERSONA); }
  set persona(t) { this._set('persona', String(t || '').slice(0, 12000)); }
  get voiceStyle() { return this._get('voice', DEFAULT_VOICE); }
  set voiceStyle(t) { this._set('voice', String(t || '').slice(0, 4000)); }

  // ---- Outlook settings (not secret: the Microsoft sign-in itself is sealed in the vault) and the Kinday address
  get outlook() { return { clientId: '', tenant: '', shared: '', signature: '', account: null, ...this._get('outlook', {}) }; }
  setOutlook(patch) { const v = { ...this.outlook, ...patch }; this._set('outlook', v); return v; }
  get kindayUrl() { return this._get('kinday_url', ''); }
  set kindayUrl(u) { this._set('kinday_url', String(u || '')); }

  // ---- note-taking: the last 20 notes Ben dictated ({ id: start time ISO, title, text }), newest first
  get notebook() { return this._get('notebook', []); }
  saveDictation(id, title, text) {
    const list = this.notebook.filter((n) => n.id !== id);
    list.unshift({ id: String(id), title: String(title).slice(0, 80), text: String(text).slice(0, 200000) });
    let used = 0; const kept = list.slice(0, 20).filter((n) => (used += n.text.length) <= 1000000 || n.id === id);
    this._set('notebook', kept); return kept[0];
  }
  removeDictation(id) { this._set('notebook', this.notebook.filter((n) => n.id !== id)); }

  // ---- memory notes
  get notes() { return this._get('notes', []); }
  remember(note) {
    const clean = String(note || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE);
    const why = noteProblem(clean); if (why) throw new Error(`Not saved: ${why}.`);
    const notes = this.notes;
    if (notes.some((n) => n.text.toLowerCase() === clean.toLowerCase())) return { saved: false, duplicate: true, note: clean };
    if (notes.reduce((a, n) => a + n.text.length + 3, 0) + clean.length > MAX_NOTES_CHARS) throw new Error('Memory is full. Delete some notes in Settings.');
    notes.push({ text: clean, date: dayKey(this.now()) }); this._set('notes', notes);
    return { saved: true, note: clean };
  }
  forget(about) {
    const words = String(about || '').toLowerCase().split(/\W+/).filter((w) => w.length > 2 && !['the', 'that', 'about', 'and', 'you', 'what'].includes(w));
    if (!words.length) return [];
    const removed = [], keep = [];
    for (const n of this.notes) (words.every((w) => n.text.toLowerCase().includes(w)) ? removed : keep).push(n);
    if (removed.length) this._set('notes', keep);
    return removed.map((n) => n.text);
  }
  removeNote(i) { const n = this.notes; n.splice(i, 1); this._set('notes', n); }
  memoryText() { return this.notes.map((n) => `- ${n.date}: ${n.text}`).join('\n'); }
  /** Add notes brought over from the laptop, skipping duplicates and anything unsafe. Returns how many were added. */
  mergeNotes(list) {
    let added = 0;
    for (const n of list || []) { try { if (this.remember(n).saved) added++; } catch (e) { if (/full/.test(e.message)) break; } }
    return added;
  }

  // ---- background files from the laptop (e.g. family.txt): [{ name, text }]
  get refs() { return this._get('refs', []); }
  setRefs(list) {
    const byName = new Map(this.refs.map((r) => [r.name.toLowerCase(), r]));
    for (const r of list || []) byName.set(String(r.name).toLowerCase(), { name: String(r.name).slice(0, 80), text: String(r.text).slice(0, 4000) });
    let total = 0; const keep = [];
    for (const r of byName.values()) { if (total + r.text.length > 12000) break; keep.push(r); total += r.text.length; }
    this._set('refs', keep); return keep;
  }
  removeRef(i) { const r = this.refs; r.splice(i, 1); this._set('refs', r); }
  refsText() { return this.refs.map((r) => `[${r.name}]\n${r.text}`).join('\n\n'); }

  // ---- reminders
  get reminders() { return this._get('reminders', []).sort((a, b) => a.fireAt.localeCompare(b.fireAt)); }
  addReminder({ text, due, lead = 0 }) {
    const fireAt = new Date(new Date(due).getTime() - lead * 60000).toISOString();
    const r = { id: Math.random().toString(36).slice(2, 10), text: String(text).slice(0, 160), due, lead, fireAt };
    this._set('reminders', [...this.reminders, r]); return r;
  }
  cancelReminders(about) {
    const all = this.reminders;
    const hit = about === '*' ? all : all.filter((r) => r.text.toLowerCase().includes(String(about).toLowerCase()));
    this._set('reminders', all.filter((r) => !hit.includes(r)));
    return hit;
  }
  /** Reminders whose time has come (removed from the list). */
  takeDue() {
    const now = this.now().toISOString(), all = this.reminders;
    const due = all.filter((r) => r.fireAt <= now);
    if (due.length) this._set('reminders', all.filter((r) => r.fireAt > now));
    return due;
  }

  // ---- spend ledger (estimates from published prices; the OpenAI usage page is the authority)
  get ledger() { return this._get('ledger', { months: {} }); }
  addSpend(cost) {
    if (!(cost > 0)) return;
    const d = this.now(), L = this.ledger, m = (L.months[monthKey(d)] ||= { total: 0, byDay: {} });
    m.total += cost; m.byDay[dayKey(d)] = (m.byDay[dayKey(d)] || 0) + cost;
    this._set('ledger', L);
  }
  spend() {
    const d = this.now(), m = this.ledger.months[monthKey(d)] || { total: 0, byDay: {} };
    return { today: m.byDay[dayKey(d)] || 0, month: m.total };
  }
  cap() { const s = this.settings; return capState(this.spend(), { daily: s.cap_daily, monthly: s.cap_monthly }); }

  // ---- short conversation history for follow-up questions
  get history() { return this._get('history', []); }
  pushHistory(role, content) { const h = [...this.history, { role, content: String(content).slice(0, 800) }].slice(-8); this._set('history', h); }
  clearHistory() { this._set('history', []); }

  /** Wipe everything JARVIS keeps on this phone (settings, memory, reminders, spend, key). */
  wipe() {
    const keys = [];
    for (let i = 0; i < this.s.length; i++) { const k = this.s.key(i); if (k && k.startsWith('jarvis.')) keys.push(k); }
    keys.forEach((k) => this.s.removeItem(k));
  }
}
