// JARVIS Lite: the phone app. A talking JARVIS core like the laptop's (no transcript): tap the orb to talk; cards,
// images, music and reminders open as overlay panels. Offline maths, timers, reminders, memory and spend limits. Everything is kept on this iPhone; OpenAI is the only service it talks to.
import { Store } from './store.js';
import { Vault, validPin, looksLikeKey } from './vault.js';
import { assist, sessionConfig, testKey, OpenAIError, NORMAL_TURN, thoughtHead } from './openai.js';
import { NoteTaker, noteTurnDetection, noteText, finishPrompt, cleanSummary } from './notes.js';
import { REASONING, VOICE, VOICES, EFFORTS, reasoningCost, voiceCost } from './catalog.js';
import { parse, HELP } from './commands.js';
import { reminderFromTool, reminderSpeech, whenLabel } from './reminders.js';
import { parseCalc } from './calc.js';
import { buildIcs } from './ics.js';
import { LiveVoice } from './voice.js';
import { sortFiles, memoryFile } from './laptop.js';
import { alertsProblem, prepare, pairPhone } from './alerts.js';
import { findVideo, youtubeSearchUrl } from './music.js';
import { Core, audioMeter } from './core.js';
import { generateImage, IMAGE_COST } from './images.js';
import { searchWeb } from './search.js';
import { Work } from './work.js';
import { cleanConfig, redirectUri, signInDue } from './graph.js';
import { cleanUrl, isKey, KINDAY_ORIGINS } from './kinday.js';

export const VERSION = '0.10.0';
const $ = (s) => document.querySelector(s);
const store = new Store(), vault = new Vault();
const usd = (n) => '$' + (n || 0).toFixed(n >= 10 ? 2 : n >= 0.01 ? 2 : 3);

// ------------------------------------------------------------------ screens
function show(id) { for (const s of ['setup', 'lock', 'app']) $('#' + s).hidden = s !== id; }
function start() {
  $('#s-ver').textContent = VERSION;
  if (!vault.hasKey) show('setup'); else if (!vault.unlocked) { show('lock'); lockOutlook(); setTimeout(() => $('#lk-pin').focus(), 300); } else { show('app'); refresh(); }
}

$('#su-go').addEventListener('click', async () => {
  const key = $('#su-key').value.trim(), pin = $('#su-pin').value, pin2 = $('#su-pin2').value, msg = $('#su-msg');
  msg.className = 'msg';
  if (!looksLikeKey(key)) return (msg.textContent = "That doesn't look like an OpenAI key (it starts with sk-).");
  if (!validPin(pin)) return (msg.textContent = 'Choose a PIN of 4 to 12 digits.');
  if (pin !== pin2) return (msg.textContent = "The two PINs don't match.");
  msg.textContent = 'Checking the key with OpenAI…'; msg.className = 'msg ok';
  try { await testKey(key); } catch (e) { msg.className = 'msg'; return (msg.textContent = e.message); }
  await vault.save(key, pin);
  $('#su-key').value = $('#su-pin').value = $('#su-pin2').value = '';
  show('app'); refresh();
  if (!store.history.length) greet();
});

async function unlock() {
  const msg = $('#lk-msg'); msg.className = 'msg'; msg.textContent = '';
  try { await vault.unlock($('#lk-pin').value); $('#lk-pin').value = ''; show('app'); refresh(); checkReminders(true); finishOutlookSignIn(); }
  catch (e) { msg.textContent = e.message; $('#lk-pin').value = ''; }
}
/** On the PIN screen: offer the daily Outlook sign-in before the PIN, so it costs one tap and no second PIN. */
function lockOutlook() {
  const back = !!msReturn;
  $('#lk-outlook').hidden = back || !signInDue(work.outlook.status(), store.outlook.signedInAt);
  if (back) { $('#lk-msg').className = 'msg ok'; $('#lk-msg').textContent = 'Back from Microsoft. Enter your PIN now to finish the Outlook sign-in.'; }
}
$('#lk-outlook').addEventListener('click', () => outlookSignIn());
$('#lk-go').addEventListener('click', unlock);
$('#lk-pin').addEventListener('keydown', (e) => { if (e.key === 'Enter') unlock(); });
$('#lk-forgot').addEventListener('click', () => { if (confirm('Enter your OpenAI key again and choose a new PIN? Your memory and reminders are kept.')) { vault.remove(); show('setup'); } });

// Lock after 15 minutes in the background.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else { if (vault.unlocked && hiddenAt && Date.now() - hiddenAt > 15 * 60000) { lockNow(); return; } checkReminders(true); }
});
function lockNow() { if (notes) finishNotes('', { summarise: false }); voice.disconnect(); work.lock(); vault.lock(); start(); }

// ------------------------------------------------------------------ core and overlay panels (no transcript)
let core = null;
try { core = new Core($('#core')); } catch { /* no canvas: the plain screen still works */ }
const panels = $('#panels');
function dockCore() { const n = panels.children.length; core?.setDocked(n > 0); $('#app').classList.toggle('docked', n > 0); }
/** Open an overlay panel (newest on top, at most 3). Returns its body element. */
function openPanel(html) {
  const el = document.createElement('section'); el.className = 'panel';
  el.innerHTML = `<button class="x" aria-label="Close panel">✕</button><div class="pbody">${html}</div>`;
  panels.prepend(el);
  while (panels.children.length > 3) { // the oldest goes, but an email draft stays while it is open
    const old = [...panels.children].reverse().find((p) => !p.classList.contains('panel-draft')) || panels.lastElementChild;
    old.remove();
  }
  dockCore(); return el.querySelector('.pbody');
}
function closePanels() { panels.innerHTML = ''; dockCore(); }
panels.addEventListener('click', (e) => {
  const x = e.target.closest('button.x'); if (x) { x.parentElement.remove(); dockCore(); return; }
  const d = e.target.closest('button[data-draft]'); if (d) work.draftButton(d.dataset.draft); // Ben's own tap on the draft
  if (e.target.closest('button[data-ms-signin]')) { outlookSignIn(); return; } // Ben's own tap
  const nb = e.target.closest('button[data-note-act]'); if (nb) noteButton(nb.dataset.noteAct, nb.dataset.id, nb);
});
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function cardHtml(c, steps = '') {
  if (!c) return steps ? `<div class="card"><div class="steps">${esc(steps)}</div></div>` : '';
  let body = '', inList = false;
  for (const line of String(c.body || '').split('\n')) {
    const l = line.trim();
    if (/^[-•]\s+/.test(l)) { if (!inList) { body += '<ul>'; inList = true; } body += `<li>${esc(l.replace(/^[-•]\s+/, ''))}</li>`; continue; }
    if (inList) { body += '</ul>'; inList = false; }
    if (l) body += `<p>${esc(l)}</p>`;
  }
  if (inList) body += '</ul>';
  return `<div class="card">${steps ? `<div class="steps">${esc(steps)}</div>` : ''}<h3>${esc(c.title)}</h3>${body}</div>`;
}
const linksHtml = (links) => links?.length ? `<div class="links">${links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title)}</a>`).join('')}</div>` : '';
/** JARVIS answers out loud; anything to look at (a card, links, a button) opens as a panel. With speech off, or
 *  while it can't speak, a short answer shows briefly as a toast instead. Returns the panel body, if any. */
function jarvis(say, extra = '') {
  const el = extra ? openPanel(extra) : null;
  if (say && !speak(say) && !extra) toast(say);
  return el;
}
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), Math.min(12000, Math.max(3500, t.length * 60))); }
/** The core's state (colour and pulse) and the small label under it. */
function status(t, state = 'idle') { $('#state').textContent = t; core?.setState(state); $('#app').dataset.state = state; }

// ------------------------------------------------------------------ Outlook and Kinday (js/work.js)
const work = new Work({ store, vault, ui: { openPanel, cardHtml, esc, say: (t) => jarvis(t), toast: (t) => toast(t), panelsChanged: () => dockCore(), signIn: () => outlookSignIn(), needSignIn: () => showSignIn() } });
/** Outlook's daily sign-in has run out: one panel with a button (never two). */
function showSignIn(why = 'Microsoft signs phone web apps out after a day. Tap to renew it, then enter your PIN straight away.') {
  panels.querySelector('.ms-signin')?.closest('.panel')?.remove();
  openPanel(`<div class="ms-signin">${cardHtml({ title: 'Outlook needs its daily sign-in', body: why })}<button class="cal" data-ms-signin>Sign in to Outlook</button></div>`);
}
/** Leave for the Microsoft sign-in; Microsoft sends Ben back here with a code (finished after the PIN). */
async function outlookSignIn() {
  try { const url = await work.outlook.beginSignIn(location); voice.disconnect(); toast('Opening the Microsoft sign-in…'); location.assign(url); }
  catch (e) { toast(e.message); }
}
// Back from Microsoft: keep the code in memory only, tidy the address bar, finish once JARVIS is unlocked.
let msReturn = null;
{ const q = new URLSearchParams(location.search); if (q.has('state') && (q.has('code') || q.has('error'))) { msReturn = q; history.replaceState(null, '', location.pathname); } }
async function finishOutlookSignIn() {
  if (!msReturn || !vault.unlocked) return;
  const q = msReturn; msReturn = null;
  try { const st = await work.outlook.finishSignIn(q); store.setOutlook({ signedInAt: Date.now() }); jarvis(`Connected to Outlook as ${st.account}.`); }
  catch (e) { toast(e.message); showSignIn('The sign-in did not finish. Microsoft allows about a minute, so enter your PIN as soon as you are back.'); }
}

function greet() {
  const h = new Date().getHours(), part = h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
  jarvis(`Good ${part}, sir. Tap the core to talk to me.`);
}

// ------------------------------------------------------------------ speaking typed answers (on-device voice)
function speak(text) {
  if (!store.settings.speak_answers || !text || voice.connected || !('speechSynthesis' in window)) return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text), vs = speechSynthesis.getVoices();
  u.voice = vs.find((v) => /en-GB/i.test(v.lang) && /Daniel|Arthur|Oliver|Male/i.test(v.name)) || vs.find((v) => /en-GB/i.test(v.lang)) || null;
  u.lang = 'en-GB'; u.rate = 1.02;
  u.onstart = () => { if (!voice.connected) status('SPEAKING', 'speaking'); };
  u.onend = u.onerror = () => { if (!voice.connected && !busy) status('TAP TO TALK'); };
  speechSynthesis.speak(u); return true;
}

// ------------------------------------------------------------------ asking
let busy = false;
$('#ask').addEventListener('submit', (e) => { e.preventDefault(); const t = $('#q').value.trim(); if (!t) return; $('#q').value = ''; handle(t); });

async function handle(text) {
  const c = parse(text);
  if (c) return local(c);
  if (voice.connected) { voice.sendText(text); return; }
  await askAI(text);
}

function spendGate() {
  const st = store.cap();
  if (st.level === 'over') { jarvis(`Your ${st.per} AI spending limit of ${usd(st.cap)} is reached (${usd(st.spent)}), so I've paused AI answers. Maths, timers and reminders still work. Change the limit in Settings.`); return false; }
  return true;
}

/** The label under the core while the reasoning model works: the heading of its latest thinking step, or the search. */
function thinkingLabel(step, extra) {
  if (extra?.query) return status(`SEARCHING · ${String(extra.query).toUpperCase().slice(0, 30)}`, 'thinking');
  const head = extra?.thought ? thoughtHead(extra.thought) : '';
  status(head || { thinking: 'THINKING', searching: 'SEARCHING THE WEB', calendar: 'CHECKING THE CALENDAR', writing: 'WRITING' }[step] || 'THINKING', 'thinking');
}
async function askAI(text) {
  if (busy) return toast('One moment, still thinking about the last one.');
  if (!spendGate()) return;
  busy = true; status('THINKING', 'thinking');
  const s = store.settings;
  try {
    const { reply, meta } = await assist({ key: vault.key, settings: s, persona: store.persona, memory: store.memoryText(), refs: store.refsText(), history: store.history, calendar: work.calendarAccess(), utterance: text,
      onProgress: thinkingLabel });
    for (const m of reply.memory) applyMemory(m.op, m.text);
    store.pushHistory('user', text); store.pushHistory('assistant', reply.say + (reply.card ? `\n${reply.card.title}: ${reply.card.body}` : ''));
    store.addSpend(reasoningCost(s.model, meta.usage) || 0);
    busy = false; status('TAP TO TALK');
    const said = reply.email ? await work.draftFromAssist(reply.email, text, reply.say) : reply.say;
    jarvis(said, reply.card || reply.links.length ? cardHtml(reply.card || { title: 'Links', body: '' }) + linksHtml(reply.links) : '');
  } catch (e) {
    busy = false; status('ERROR', 'error'); setTimeout(() => !busy && !voice.connected && status('TAP TO TALK'), 2500);
    toast(e instanceof OpenAIError ? e.message : `Something went wrong: ${e.message}`);
  } finally { busy = false; refresh(); }
}

function applyMemory(op, text) {
  try {
    if (op === 'remember') { const r = store.remember(text); if (r.saved) toast(`Noted: ${r.note}`); }
    else { const gone = store.forget(text); if (gone.length) toast(`Forgotten: ${gone.join('; ')}`); }
  } catch (e) { toast(e.message); }
}

// ------------------------------------------------------------------ local commands
function addReminder(r) {
  const saved = store.addReminder(r);
  const blob = new Blob([buildIcs(saved)], { type: 'text/calendar' });
  const url = URL.createObjectURL(blob);
  return { saved, link: `<a class="cal" href="${url}" download="jarvis-reminder.ics">＋ Add to iPhone Calendar (alerts even when JARVIS is closed)</a>` };
}
function local(c) {
  const say = (t, extra = '') => jarvis(t, extra);
  switch (c.type) {
    case 'help': return jarvis('Here is what I can do.', cardHtml({ title: 'Commands', body: HELP.map((h) => '- ' + h).join('\n') }));
    case 'stop': if (notes) finishNotes('', { summarise: false }); window.speechSynthesis?.cancel(); voice.interrupt(); voice.disconnect('Hung up'); return;
    case 'clear_chat': store.clearHistory(); closePanels(); return greet();
    case 'lock': return lockNow();
    case 'calc': return say(c.text);
    case 'remind': {
      const { saved, link } = addReminder(c);
      refresh();
      return say(c.timer ? `Timer set: ${c.timer.n} ${c.timer.unit}${c.timer.n === 1 ? '' : 's'}.` : `I'll remind you ${saved.text.startsWith('to ') ? '' : 'about '}${saved.text} at ${whenLabel(saved.due)}${saved.lead ? `, ${saved.lead} minutes before` : ''}.`,
        c.timer ? '' : `${link}<div class="fine">Keep JARVIS open for the chime, or add it to your calendar.</div>`);
    }
    case 'reminders': {
      const rs = store.reminders;
      return rs.length ? say(`You have ${rs.length} reminder${rs.length === 1 ? '' : 's'}.`, cardHtml({ title: 'Reminders', body: rs.map((r) => `- ${r.text}: ${whenLabel(r.due)}`).join('\n') })) : say('No reminders set.');
    }
    case 'cancel_reminder': { const gone = store.cancelReminders(c.about); refresh(); return say(gone.length ? `Cancelled ${gone.length} reminder${gone.length === 1 ? '' : 's'}.` : 'I couldn’t find that reminder.'); }
    case 'recall': { const n = store.notes; return n.length ? say(`I have ${n.length} note${n.length === 1 ? '' : 's'} about you.`, cardHtml({ title: 'Notes about Ben', body: n.map((x) => '- ' + x.text).join('\n') })) : say('I have no notes about you yet.'); }
    case 'remember': try { const r = store.remember(c.note); return say(r.saved ? 'Noted.' : 'I already have that.'); } catch (e) { return say(e.message); }
    case 'forget': { const g = store.forget(c.about); return say(g.length ? `Forgotten ${g.length} note${g.length === 1 ? '' : 's'}.` : 'I had nothing about that.'); }
    case 'spend': { const sp = store.spend(); return say(`About ${usd(sp.today)} today and ${usd(sp.month)} this month, by my estimate.`); }
    case 'spend_cap': {
      const patch = c.per === 'both' ? { cap_daily: 0, cap_monthly: 0 } : { [c.per === 'daily' ? 'cap_daily' : 'cap_monthly']: c.value };
      store.setSettings(patch); refresh();
      return say(c.value ? `${c.per === 'daily' ? 'Daily' : 'Monthly'} limit set to ${usd(c.value)}.` : 'Spending limits removed.');
    }
    case 'notes_start': return typedStartNotes();
    case 'notes_stop': if (notes) finishNotes(); else say('I wasn’t taking notes.'); return;
    case 'notes_list': return showNotebook();
    case 'play': { playMusic(c.query); return; }
    case 'image': { showImage(c.description); return; }
    case 'search': { showSearch(c.query); return; }
    case 'close_panels': return closePanels();
    case 'outlook_signin': case 'outlook_signout': case 'outlook_events': case 'outlook_mail': case 'outlook_read': case 'outlook_groups':
    case 'outlook_send': case 'outlook_discard': case 'outlook_save_draft': case 'outlook_show_draft': case 'kinday_events':
      return work.command(c); // typed by Ben: "send it" here is his own word
    default: return askAI(c.raw || '');
  }
}

/** Show a Play button at once (YouTube results), then point it at the exact video when web search finds it. */
async function playMusic(query, { quiet = false } = {}) {
  const el = openPanel( `<a class="cal play" href="${esc(youtubeSearchUrl(query))}" target="_blank" rel="noopener noreferrer">▶ Play ${esc(query)}</a><div class="fine">Finding the exact video…</div>`);
  if (!quiet) speak(`Here's ${query}. Tap play.`);
  const a = el.querySelector('a.play'), note = el.querySelector('.fine');
  if (!vault.unlocked || !navigator.onLine || store.cap().level === 'over') { note.textContent = 'Opens YouTube search results.'; return; }
  const s = store.settings;
  try {
    const { video, usage } = await findVideo({ key: vault.key, model: s.model, query });
    store.addSpend(reasoningCost(s.model, usage) || 0); refresh();
    if (video) { a.href = video.url; a.textContent = `▶ Play ${video.title || query}`; note.textContent = 'Opens in the YouTube app.'; }
    else note.textContent = 'Couldn’t pin down the video: this opens YouTube search results.';
  } catch { note.textContent = 'Opens YouTube search results.'; }
}

// ------------------------------------------------------------------ reminders (fire while JARVIS is open)
let audioCtx = null;
function chime() {
  try {
    audioCtx ||= new AudioContext();
    const t = audioCtx.currentTime;
    for (const [f, d] of [[880, 0], [1320, 0.18]]) { const o = audioCtx.createOscillator(), g = audioCtx.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.3, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.5); o.connect(g).connect(audioCtx.destination); o.start(t + d); o.stop(t + d + 0.55); }
  } catch { /* no audio */ }
  navigator.vibrate?.(300);
}
function checkReminders(fromBackground = false) {
  if (!vault.unlocked) return;
  for (const r of store.takeDue()) {
    const late = Date.now() - new Date(r.fireAt).getTime() > 90000;
    const line = reminderSpeech({ ...r, missed: late && fromBackground });
    chime(); openPanel(cardHtml({ title: 'Reminder', body: line })); if (voice.connected) voice.sendText(`[Reminder due now: tell Ben briefly] ${r.text}`); else speak(line);
    navigator.serviceWorker?.ready.then((reg) => window.Notification?.permission === 'granted' && reg.showNotification('JARVIS', { body: line, tag: r.id })).catch(() => {});
  }
  refresh();
}
setInterval(() => checkReminders(false), 1000);

// ------------------------------------------------------------------ the core pulses with the live audio
let meterCtx = null, meter = null, meterKind = '';
function meterFor(st) {
  const want = st === 'speaking' ? 'out' : st === 'listening' || st === 'hearing' || st === 'notes' ? 'in' : '';
  if (want === meterKind) return;
  meter?.stop(); meter = null; meterKind = want; core?.setLevel(0);
  const stream = want === 'out' ? voice.remote : want === 'in' ? voice.mic : null;
  if (!stream) return;
  try { meterCtx ||= new AudioContext(); meterCtx.resume?.().catch(() => {}); } catch { return; }
  meter = audioMeter(stream, meterCtx);
}
(function tick() { requestAnimationFrame(tick); if (meter && !document.hidden) core?.setLevel(meter.level()); })();

// ------------------------------------------------------------------ pictures
async function showImage(desc) {
  if (store.cap().level === 'over') { toast('Spending limit reached: AI pictures are paused.'); return 'The spending limit is reached; tell Ben pictures are paused.'; }
  const body = openPanel(`<div class="card"><div class="steps">CREATING A PICTURE OF ${esc(desc.toUpperCase())}…</div></div>`);
  if (!voice.connected) status('CREATING PICTURE', 'thinking');
  try {
    const url = await generateImage({ key: vault.key, prompt: desc });
    store.addSpend(IMAGE_COST); refresh();
    body.innerHTML = `<img class="gen" alt="${esc(desc)}" src="${url}"><p class="fine">AI-generated picture: ${esc(desc)}</p>`;
    return 'The picture is on screen.';
  } catch (e) { body.innerHTML = `<p class="fine">${esc(e.message)}</p>`; return `Error: ${e.message}`; }
  finally { if (!voice.connected && !busy) status('TAP TO TALK'); }
}

// ------------------------------------------------------------------ web results panel
async function showSearch(query) {
  if (store.cap().level === 'over') { toast('Spending limit reached: web search is paused.'); return 'The spending limit is reached; tell Ben search is paused.'; }
  const body = openPanel(`<div class="card"><div class="steps">SEARCHING THE WEB FOR ${esc(query.toUpperCase())}…</div></div>`);
  if (!voice.connected) status('SEARCHING THE WEB', 'thinking');
  const s = store.settings;
  try {
    const { results, usage } = await searchWeb({ key: vault.key, model: s.model, query });
    store.addSpend(reasoningCost(s.model, usage) || 0); refresh();
    if (!results.length) { body.innerHTML = `<p class="fine">No results came back for ${esc(query)}.</p>`; return 'No results came back.'; }
    body.innerHTML = `<div class="card"><h3>${esc(query)}</h3></div><ol class="results">${results.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a><span>${esc(x.host)}</span></li>`).join('')}</ol>`;
    return `${results.length} results are on screen: ${results.slice(0, 3).map((x) => x.title).join('; ')}.`;
  } catch (e) { body.innerHTML = `<p class="fine">${esc(e.message)}</p>`; return `Error: ${e.message}`; }
  finally { if (!voice.connected && !busy) status('TAP TO TALK'); }
}

// ------------------------------------------------------------------ note-taking ("take notes" … "stop notes")
// The live voice stops answering and only transcribes; each sentence is added here. "Stop notes" or a tap on the core
// ends it: the note is kept on this phone (Show my notes), shown with Share and Copy, and the voice summarises it and
// offers an email draft to Ben (sent only on his own confirmation, as for every email). The screen is kept awake while
// taking notes, because iPhone stops the microphone when the screen locks or JARVIS goes to the background.
let notes = null, lastNote = null, wakeLock = null;
async function keepAwake(on) {
  try { if (on) wakeLock = await navigator.wakeLock?.request('screen'); else { await wakeLock?.release(); wakeLock = null; } } catch { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && notes && !wakeLock) keepAwake(true); });
function startNotes() {
  if (notes) return 'Already taking notes. Ben ends them by saying "stop notes".';
  if (!voice.connected) return 'Live voice is not connected.';
  notes = new NoteTaker(); notes.reconnects = 0; lastNote = null;
  voice.setNoteMode(true, noteTurnDetection());
  keepAwake(true);
  toast('Taking notes. Keep the screen on. Say “stop notes” or tap the core to finish.');
  return 'Note-taking is on. Say only "Taking notes." (a few words at most), then stay silent.';
}
async function typedStartNotes() {
  if (!voice.connected) { if (!spendGate()) return; try { await voice.connect(); } catch { return; } }
  startNotes();
}
function noteHeard(text) {
  if (!notes) return;
  const r = notes.add(text);
  if (r.added) status(`TAKING NOTES · ${notes.lines.length}`, 'listening');
  if (r.stop || r.full) finishNotes(r.full ? 'The note reached its maximum length, so I stopped taking notes.' : '');
}
function saveNote(n) { try { return store.saveDictation(n.startedAt.toISOString(), n.title, noteText(n)); } catch (e) { toast('Could not save the notes: ' + e.message); return null; } }
function noteHtml(saved) {
  return `${cardHtml({ title: saved.title, body: saved.text.split('\n').slice(2).join('\n') })}<div class="nbtns"><button class="cal" data-note-act="share" data-id="${esc(saved.id)}">Share</button><button class="cal" data-note-act="copy" data-id="${esc(saved.id)}">Copy</button></div>`;
}
/** End note-taking: keep the note, show it, and (if the voice is still live and summarise) ask for the summary. */
function finishNotes(why = '', { summarise = true } = {}) {
  const n = notes; if (!n) return; notes = null; keepAwake(false);
  n.end();
  if (voice.noteMode) voice.setNoteMode(false, NORMAL_TURN);
  if (voice.connected) status('LISTENING', 'listening');
  if (why) toast(why);
  if (!n.lines.length) { if (summarise && voice.connected) voice.sendText('[Interface: note-taking ended with nothing recorded. Tell Ben in a few words.]'); else toast('Nothing was recorded.'); return; }
  const saved = saveNote(n); lastNote = n;
  if (saved) openPanel(noteHtml(saved));
  if (summarise && voice.connected) { const ost = work.outlook.status(); voice.sendText(finishPrompt(n, { saved: saved ? 'on this phone (Show my notes)' : '', me: ost.signedIn ? ost.account : '' })); }
}
/** The voice link closed while taking notes (OpenAI ends a live session after 60 minutes): save, reconnect, carry on. */
async function noteLinkLost(detail) {
  const n = notes; saveNote(n);
  if (n.reconnects >= 3 || document.hidden || /quiet|spending|Hung up$/i.test(detail || '')) return finishNotes(document.hidden ? 'Note-taking stopped when JARVIS went to the background. What you said so far is saved.' : 'Note-taking stopped because the voice link closed. What you said so far is saved.', { summarise: false });
  n.reconnects++; toast('The voice link closed while taking notes. Reconnecting; a few words may be missed.');
  try { await voice.connect(); if (notes === n) { voice.setNoteMode(true, noteTurnDetection()); } }
  catch { finishNotes('Could not reconnect, so note-taking stopped. What you said so far is saved.', { summarise: false }); }
}
function noteSummary(a) {
  const n = lastNote; if (!n) return 'There are no finished notes to summarise.';
  n.summary = cleanSummary(a);
  const saved = saveNote(n);
  if (saved) openPanel(noteHtml(saved));
  return saved ? 'Summary and action items saved with the note and shown on screen.' : 'The summary could not be saved.';
}
function showNotebook() {
  const list = store.notebook;
  if (!list.length) return jarvis('No notes yet. Say “take notes” and just talk.');
  jarvis(`You have ${list.length} note${list.length === 1 ? '' : 's'}.`, `<div class="card"><h3>Your notes</h3></div><div class="nlist">${list.map((n) =>
    `<div class="item"><span>${esc(n.title)}</span><button data-note-act="open" data-id="${esc(n.id)}">Open</button><button data-note-act="delete" data-id="${esc(n.id)}">Delete</button></div>`).join('')}</div>`);
}
async function noteButton(act, id, btn) {
  const n = store.notebook.find((x) => x.id === id); if (!n) return toast('That note is no longer on this phone.');
  if (act === 'open') { openPanel(noteHtml(n)); return; }
  if (act === 'delete') { if (confirm(`Delete “${n.title}” from this phone?`)) { store.removeDictation(id); btn.closest('.item')?.remove(); toast('Note deleted.'); } return; }
  if (act === 'share' && navigator.share) { try { await navigator.share({ title: n.title, text: n.text }); } catch { /* cancelled */ } return; }
  try { await navigator.clipboard.writeText(n.text); toast('Note copied.'); } catch { toast('Could not copy: select the text in the panel instead.'); }
}

// ------------------------------------------------------------------ live voice
const voice = new LiveVoice({
  key: () => vault.key,
  config: () => sessionConfig(store.settings, { persona: store.persona, voice: store.voiceStyle, memory: store.memoryText(), refs: store.refsText() }),
  onState: (st, d) => {
    const look = { connecting: ['CONNECTING', 'thinking'], listening: ['LISTENING', 'listening'], hearing: ['LISTENING', 'listening'], thinking: ['THINKING', 'thinking'],
      speaking: ['SPEAKING', 'speaking'], working: ['WORKING', 'thinking'], off: ['TAP TO TALK', 'idle'], error: ['VOICE ERROR', 'error'],
      notes: [notes ? `TAKING NOTES · ${notes.lines.length}` : 'TAKING NOTES', 'listening'] }[st];
    if (look) status(...look);
    meterFor(st);
    if (st === 'off' && notes) noteLinkLost(d);
    if (st === 'error' || (st === 'off' && d && d !== 'Hung up')) { toast(d || 'Voice error'); if (st === 'error') setTimeout(() => !voice.connected && status('TAP TO TALK'), 2500); }
    if (st === 'warn' && d) toast(d);
  },
  onUsage: (u) => { store.addSpend(voiceCost(store.settings.voice_model, u) || 0); refresh(); if (store.cap().level === 'over') { voice.disconnect('Spending limit reached: live voice ended.'); } },
  onUser: (text, final) => { if (final) work.heardBen(text); },
  onNote: (text) => noteHeard(text), // Ben's own words, for the email send check only
  onTool: async (name, a) => {
    if (name === 'take_notes') return startNotes();
    if (name === 'save_note_summary') return noteSummary(a);
    const w = await work.tool(name, a); if (w !== null) return w; // Outlook and Kinday
    if (name === 'deep_think') {
      if (store.cap().level === 'over') return 'The spending limit is reached; tell Ben AI answers are paused.';
      const s = store.settings;
      try {
        const { reply, meta } = await assist({ key: vault.key, settings: s, persona: store.persona, memory: store.memoryText(), refs: store.refsText(), history: store.history, calendar: work.calendarAccess(), utterance: a.question || '',
          depth: ['quick', 'standard', 'deep'].includes(a.depth) ? a.depth : 'standard', onProgress: thinkingLabel });
        if (reply.card || reply.links.length) openPanel(cardHtml(reply.card || { title: 'Links', body: '' }) + linksHtml(reply.links));
        store.addSpend(reasoningCost(s.model, meta.usage) || 0); refresh();
        for (const m of reply.memory) applyMemory(m.op, m.text);
        if (reply.email) return `${await work.draftFromAssist(reply.email, a.question || '', '')} ${work._draftOnScreen() ? work.draftToolResult() : ''}`;
        return `${reply.say}\n${reply.card ? `${reply.card.title}: ${reply.card.body}` : ''}`;
      } catch (e) { toast(e.message); return `Error: ${e.message}`; }
    }
    if (name === 'set_reminder') {
      const r = reminderFromTool(a); if (!r) return 'Could not understand that time.';
      const { saved, link } = addReminder(r); openPanel(cardHtml({ title: 'Reminder set', body: `${saved.text}, ${whenLabel(saved.due)}` }) + link); refresh();
      return `Reminder set for ${whenLabel(saved.due)}.`;
    }
    if (name === 'play_music') { const q = String(a.query || '').trim().slice(0, 120); if (!q) return 'What should I play?'; playMusic(q, { quiet: true }); return `A Play button for ${q} is on screen. Tell Ben to tap it.`; }
    if (name === 'show_image') { const d = String(a.description || '').trim().slice(0, 300); if (!d) return 'What should the picture show?'; return showImage(d); }
    if (name === 'show_search_results') { const q = String(a.query || '').trim().slice(0, 200); return q ? showSearch(q) : 'What should I search for?'; }
    if (name === 'close_panels') { closePanels(); return 'Panels closed.'; }
    if (name === 'calculate') { const c = parseCalc(String(a.expression || '').toLowerCase()); return c ? c.text : 'I could not work that out exactly.'; }
    if (name === 'remember') { try { const r = store.remember(a.note); toast(`Noted: ${r.note}`); return 'Saved.'; } catch (e) { return e.message; } }
    if (name === 'forget') { const g = store.forget(a.about); return g.length ? `Removed ${g.length} note(s).` : 'Nothing matched.'; }
    return 'Unknown tool.';
  },
});
$('#kb').addEventListener('click', () => { const f = $('#ask'); f.hidden = !f.hidden; if (!f.hidden) $('#q').focus(); });
$('#talk').addEventListener('click', async () => {
  window.speechSynthesis?.cancel();
  if (notes && voice.connected) { finishNotes(); return; } // a tap on the core ends note-taking
  if (voice.connected) { voice.disconnect('Hung up'); return; }
  if (!spendGate()) return;
  try { await voice.connect(); } catch { /* reported via onState */ }
});

// ------------------------------------------------------------------ header, next reminder, settings
function refresh() {
  const sp = store.spend(), cap = store.cap(), chip = $('#spend');
  chip.textContent = usd(sp.today) + (cap.per ? ` / ${usd(cap.cap)}` : '');
  chip.className = 'chip ' + (cap.level === 'over' ? 'over' : cap.level === 'warn' ? 'warn' : '');
  const next = store.reminders[0], nx = $('#next');
  if (next) { nx.hidden = false; nx.textContent = `NEXT: ${next.text} · ${whenLabel(next.due)}`; } else nx.hidden = true;
}
$('#spend').addEventListener('click', () => local({ type: 'spend' }));

const opt = (list, val) => list.map((o) => `<option value="${esc(o.id ?? o)}"${(o.id ?? o) === val ? ' selected' : ''}>${esc(o.label ? `${o.label} (${o.tier})` : o)}</option>`).join('');
function renderSettings() {
  const s = store.settings;
  $('#s-model').innerHTML = opt(REASONING, s.model); $('#s-effort').innerHTML = opt(EFFORTS, s.effort);
  $('#s-vmodel').innerHTML = opt(VOICE, s.voice_model); $('#s-vname').innerHTML = opt(VOICES, s.voice_name);
  $('#s-web').checked = s.web_search; $('#s-speak').checked = s.speak_answers;
  $('#s-capd').value = s.cap_daily; $('#s-capm').value = s.cap_monthly; $('#s-memmode').value = s.memory_mode;
  const sp = store.spend(); $('#s-spend').textContent = `Estimated: ${usd(sp.today)} today, ${usd(sp.month)} this month. Your OpenAI usage page is the authority.`;
  $('#s-persona').value = store.persona; $('#s-voice').value = store.voiceStyle;
  $('#s-notes').innerHTML = store.notes.map((n, i) => `<div class="item"><span>${esc(n.text)}</span><button data-note="${i}">Delete</button></div>`).join('') || '<p class="fine">No notes yet.</p>';
  $('#s-refs').innerHTML = store.refs.map((r, i) => `<div class="item"><span>${esc(r.name)} (${r.text.length} characters)</span><button data-ref="${i}">Remove</button></div>`).join('') || '<p class="fine">No background files yet.</p>';
  const ol = store.outlook;
  $('#s-ol-client').value = ol.clientId; $('#s-ol-tenant').value = ol.tenant; $('#s-ol-shared').value = ol.shared; $('#s-ol-sig').value = ol.signature;
  $('#s-ol-redirect').textContent = redirectUri(location);
  $('#s-kin-url').value = store.kindayUrl; $('#s-kin-key').value = '';
  renderWorkState();
  $('#s-rem').innerHTML = store.reminders.map((r) => `<div class="item"><span>${esc(r.text)} · ${esc(whenLabel(r.due))}</span><button data-rem="${esc(r.id)}">Cancel</button></div>`).join('') || '<p class="fine">No reminders.</p>';
}
/** Connection states in Settings › OUTLOOK and KINDAY (leaves what Ben is typing alone). */
function renderWorkState() {
  const ost = work.outlook.status();
  $('#s-ol-state').textContent = ost.signedIn ? `connected · ${ost.account}` : ost.configured ? 'not signed in' : 'not set up';
  $('#s-ol-signout').disabled = !ost.signedIn;
  $('#s-kin-key').placeholder = vault.hasSecret('kinday_key') ? 'Saved. Paste a new key to replace it' : 'kdy_…';
  $('#s-kin-state').textContent = store.kindayUrl && vault.hasSecret('kinday_key') ? 'connected' : 'not connected';
}
$('#open-settings').addEventListener('click', () => { renderSettings(); $('#settings').hidden = false; preparePairing(); });
$('#close-settings').addEventListener('click', () => { $('#settings').hidden = true; pairCode = ''; refresh(); });
for (const id of ['#s-model', '#s-effort', '#s-vmodel', '#s-vname', '#s-web', '#s-speak', '#s-capd', '#s-capm', '#s-memmode']) {
  $(id).addEventListener('change', () => {
    store.setSettings({ model: $('#s-model').value, effort: $('#s-effort').value, voice_model: $('#s-vmodel').value, voice_name: $('#s-vname').value,
      web_search: $('#s-web').checked, speak_answers: $('#s-speak').checked, cap_daily: $('#s-capd').value, cap_monthly: $('#s-capm').value, memory_mode: $('#s-memmode').value });
    toast(voice.connected ? 'Saved. Voice changes apply next time you tap Talk.' : 'Saved.'); refresh();
  });
}
$('#s-save').addEventListener('click', () => { store.persona = $('#s-persona').value; store.voiceStyle = $('#s-voice').value; toast('Character saved.'); });
$('#settings').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.ref) { store.removeRef(Number(b.dataset.ref)); renderSettings(); }
  if (b.dataset.note) { store.removeNote(Number(b.dataset.note)); renderSettings(); }
  if (b.dataset.rem) { store._set('reminders', store.reminders.filter((r) => r.id !== b.dataset.rem)); renderSettings(); refresh(); }
});
$('#s-files').addEventListener('change', async (e) => {
  const picked = [...(e.target.files || [])].slice(0, 20);
  e.target.value = '';
  if (!picked.length) return;
  const files = [];
  for (const f of picked) {
    if (f.size > 200000) { files.push({ name: f.name, text: '', big: true }); continue; }
    files.push({ name: f.name, text: await f.text() });
  }
  const got = sortFiles(files.filter((f) => !f.big));
  const done = [];
  if (got.persona) { store.persona = got.persona; done.push('persona'); }
  if (got.voice) { store.voiceStyle = got.voice; done.push('voice'); }
  if (files.some((f) => f.name.toLowerCase().endsWith('memory.txt'))) done.push(`${store.mergeNotes(got.notes)} new memory notes`);
  if (got.refs.length) { store.setRefs(got.refs); done.push(got.refs.map((r) => r.name).join(', ')); }
  const skipped = [...got.skipped, ...files.filter((f) => f.big).map((f) => ({ name: f.name, why: 'too large' }))];
  renderSettings();
  toast((done.length ? `Loaded: ${done.join('; ')}.` : 'Nothing loaded.') + (skipped.length ? ` Skipped ${skipped.map((x) => `${x.name} (${x.why})`).join(', ')}.` : ''));
});
$('#s-export').addEventListener('click', () => {
  if (!store.notes.length) return toast('No memory notes to save yet.');
  if (!confirm("This makes a memory.txt with every note on the phone. Load the laptop's latest memory.txt first so none of its notes are lost. Save now?")) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([memoryFile(store.notes)], { type: 'text/plain' })); a.download = 'memory.txt';
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast('Save it into Documents\\Jarvis, replacing memory.txt, and the laptop has the phone\'s notes too.');
});
$('#s-notify').addEventListener('click', async () => {
  if (!window.Notification) return toast('Notifications need JARVIS on your home screen (Share › Add to Home Screen).');
  const p = await Notification.requestPermission(); toast(p === 'granted' ? 'Notifications on: reminders show while JARVIS is open in the background.' : 'Notifications are off.');
});
// Laptop alerts (js/alerts.js). The code is held only until Settings closes.
let pairReady = null, pairCode = '';
async function preparePairing() {
  pairReady = null; pairCode = ''; $('#s-pair-share').hidden = true;
  const why = alertsProblem({ push: 'PushManager' in window && 'serviceWorker' in navigator, standalone: navigator.standalone === true || matchMedia('(display-mode: standalone)').matches });
  if (!why) pairReady = await prepare().catch(() => null);
  $('#s-pair-off').hidden = !pairReady?.old;
  return why;
}
$('#s-pair').addEventListener('click', () => {
  if (!pairReady) { preparePairing().then((why) => toast(why || 'Ready. Tap again to make the code.')); return; }
  const p = pairReady; pairReady = null;
  pairPhone(p).then((code) => { pairCode = code; $('#s-pair-share').hidden = false; $('#s-pair-off').hidden = false; toast('Code made. Tap “Copy or send the code”, then paste it into the laptop.'); },
    (e) => { toast(e.name === 'NotAllowedError' ? 'Notifications are off for JARVIS. Turn them on in iPhone Settings › Notifications › JARVIS.' : `Could not make a code: ${e.message}`); preparePairing(); });
});
$('#s-pair-share').addEventListener('click', async () => {
  if (!pairCode) return;
  try { if (navigator.share) await navigator.share({ text: pairCode }); else { await navigator.clipboard.writeText(pairCode); toast('Code copied.'); } }
  catch (e) { if (e.name !== 'AbortError') toast('Could not share the code: ' + e.message); }
});
$('#s-pair-off').addEventListener('click', async () => {
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); await sub?.unsubscribe();
  preparePairing(); toast('Laptop alerts stopped. The old code no longer works.');
});
function saveOutlookSettings() {
  try {
    const c = cleanConfig({ clientId: $('#s-ol-client').value, tenant: $('#s-ol-tenant').value, shared: $('#s-ol-shared').value, signature: $('#s-ol-sig').value });
    store.setOutlook(c); renderWorkState(); toast('Outlook settings saved.'); return true;
  } catch (e) { toast(e.message); return false; }
}
$('#s-ol-save').addEventListener('click', saveOutlookSettings);
$('#s-ol-signin').addEventListener('click', () => { if (saveOutlookSettings()) outlookSignIn(); });
$('#s-ol-signout').addEventListener('click', async () => { await work.outlook.signOut(); work.lock(); renderWorkState(); toast('Signed out of Outlook on this phone.'); });
$('#s-kin-save').addEventListener('click', async () => {
  let url;
  try { url = cleanUrl($('#s-kin-url').value); } catch (e) { return toast(`The Kinday address ${e.message}.`); }
  if (url && !KINDAY_ORIGINS.includes(url)) return toast(`This app can only reach Kinday at ${KINDAY_ORIGINS.join(' or ')}. Another address needs an app update.`);
  const key = $('#s-kin-key').value.trim();
  if (key && !isKey(key)) return toast("That doesn't look like a Kinday Jarvis key (it starts with kdy_).");
  store.kindayUrl = url;
  if (key) await vault.putSecret('kinday_key', key);
  $('#s-kin-key').value = ''; renderWorkState();
  toast(url && vault.hasSecret('kinday_key') ? 'Kinday connected. Try “what’s on my calendar tomorrow”.' : 'Kinday settings saved; add the address and key to connect.');
});
$('#s-kin-clear').addEventListener('click', async () => { store.kindayUrl = ''; await vault.putSecret('kinday_key', ''); $('#s-kin-url').value = ''; renderWorkState(); toast('Kinday disconnected on this phone.'); });
$('#s-test').addEventListener('click', async () => { try { await testKey(vault.key); toast('The key works.'); } catch (e) { toast(e.message); } });
$('#s-rekey').addEventListener('click', () => { if (confirm('Enter the key again and choose a new PIN?')) { voice.disconnect(); vault.remove(); $('#settings').hidden = true; start(); } });
$('#s-lock').addEventListener('click', () => { $('#settings').hidden = true; lockNow(); });
$('#s-wipe').addEventListener('click', () => {
  if (!confirm('Erase your key, memory, reminders, settings and spend history from this phone? This cannot be undone.')) return;
  voice.disconnect(); store.wipe(); vault.remove(); closePanels(); $('#settings').hidden = true; start();
});

// ------------------------------------------------------------------ offline start
if ('serviceWorker' in navigator) {
  // A new version takes over at once (skipWaiting + claim in sw.js); reload once so every file on screen is from it.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    const idle = !$('#lock').hidden && !$('#lk-pin').value; // nothing typed yet: safe to reload now
    if (idle) { reloaded = true; location.reload(); } else toast('JARVIS has been updated: close and reopen it to see the new version.');
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => reg.update()).catch(() => {});
}
start();
