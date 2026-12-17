// Bring JARVIS's character and memory over from the laptop's working folder (Documents\Jarvis) and send phone notes back.
// Ben picks the files himself in the iPhone Files app (for example from OneDrive); they are read on the phone and kept
// only in this phone's storage. Nothing is uploaded anywhere and nothing is ever committed to this public repo.
//   persona.txt  -> persona (who JARVIS is)       voice.txt -> voice and manner
//   memory.txt   -> notes about Ben, merged         any other .txt (e.g. family.txt) -> background reference for JARVIS
// Same file formats as the laptop (Jarvis_2.0 app/persona.js): lines starting with # are comments; memory is one note per line.

import { noteProblem } from './store.js';

export const LIMITS = { persona: 12000, voice: 4000, ref: 4000, refs: 12000 };
const IGNORE = /^(readme\b.*|jarvis gesture guide)\.txt$/i;
const SECRET_NAME = /key|secret|password|passcode|token|credential|login|bank/i;

/** Text without # comment lines, trimmed and capped. Pure; tested. */
export function stripComments(text, limit) {
  const body = String(text || '').replace(/\r\n/g, '\n').split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n').trim();
  return body.length > limit ? body.slice(0, limit) : body;
}

/** Notes from a memory.txt. Pure; tested. */
export function parseNotes(text) {
  return String(text || '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#')).map((l) => l.replace(/^[-*•]\s*/, ''));
}

/** True if the text holds something that must never be kept (a key, password line or card/account number). Pure; tested. */
export function holdsSecret(text) {
  const t = String(text || '');
  return /\bsk-[A-Za-z0-9_-]{10,}/.test(t) || /\b(?:\d[ -]?){13,19}\b/.test(t)
    || /\b(pass(word|code|phrase)|PIN|sort code|account (no|number))\s*[:=]\s*\S/i.test(t);
}

/**
 * Sort picked files into what JARVIS keeps. files: [{ name, text }]. Pure; tested.
 * Returns { persona?, voice?, notes: [], refs: [{ name, text }], skipped: [{ name, why }] }.
 */
export function sortFiles(files) {
  const out = { notes: [], refs: [], skipped: [] };
  for (const f of files || []) {
    const name = String(f.name || '').split(/[\\/]/).pop(), lower = name.toLowerCase();
    if (!lower.endsWith('.txt')) { out.skipped.push({ name, why: 'not a .txt file' }); continue; }
    if (IGNORE.test(name)) { out.skipped.push({ name, why: 'not needed on the phone' }); continue; }
    if (SECRET_NAME.test(name)) { out.skipped.push({ name, why: 'its name suggests a key or password, so it was not opened' }); continue; }
    if (lower === 'memory.txt') {
      for (const n of parseNotes(f.text)) { if (noteProblem(n)) continue; out.notes.push(n.slice(0, 240)); }
      continue;
    }
    if (holdsSecret(f.text)) { out.skipped.push({ name, why: 'it seems to hold a key, password or account number' }); continue; }
    if (lower === 'persona.txt') out.persona = stripComments(f.text, LIMITS.persona);
    else if (lower === 'voice.txt') out.voice = stripComments(f.text, LIMITS.voice);
    else {
      const text = stripComments(f.text, LIMITS.ref);
      if (text) out.refs.push({ name, text }); else out.skipped.push({ name, why: 'empty' });
    }
  }
  return out;
}

/** Notes in the laptop's memory.txt format (so the file can go back into Documents\Jarvis). Pure; tested. */
export function memoryFile(notes) {
  return ['# JARVIS MEMORY: notes about Ben, one per line. Edit or delete lines freely.', ...notes.map((n) => `- ${n.text ?? n}`)].join('\r\n') + '\r\n';
}
