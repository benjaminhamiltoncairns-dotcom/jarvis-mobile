// Reminders: understanding "remind me about my meeting at 1pm, 5 minutes before" and friends.
// Pure module (no DOM), tested in Node. Shared with the desktop JARVIS (ui/js/reminders.js).

const WORDNUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, 'twenty five': 25, thirty: 30, forty: 40, 'forty five': 45, fifty: 50, sixty: 60, ninety: 90, half: 30 };
const num = (s) => { s = String(s).trim().replace('-', ' '); return /^\d+$/.test(s) ? Number(s) : WORDNUM[s]; };
const NUMW = '(\\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty(?: |-)?five|twenty|thirty|forty(?: |-)?five|forty|fifty|sixty|ninety|half)';
const UNIT = '(minutes?|mins?|hours?|hrs?)';
const toMin = (n, u) => (/^h/.test(u) ? n * 60 : n);

/** "1pm", "13:00", "1:30 pm", "noon", "half past two", "quarter to 3" -> {h, m, ampm|null}. Pure. */
export function parseClock(s) {
  s = String(s).trim().replace(/\./g, ':').replace(/\s+/g, ' ');
  if (/^(noon|midday|12 noon)$/.test(s)) return { h: 12, m: 0, ampm: 'pm' };
  if (/^midnight$/.test(s)) return { h: 0, m: 0, ampm: 'am' };
  let m = s.match(/^(half|quarter) (past|to) (\w+)(?: ?(am|pm|in the morning|in the afternoon|in the evening|tonight))?$/);
  if (m) {
    const h = num(m[3]); if (h == null || h > 23) return null;
    const mins = m[1] === 'half' ? 30 : 15;
    const ap = m[4] ? (/am|morning/.test(m[4]) ? 'am' : 'pm') : null;
    return m[2] === 'past' ? { h, m: mins, ampm: ap } : { h: (h + 23) % 24 || (h === 1 ? 12 : h - 1), m: 60 - mins, ampm: ap };
  }
  m = s.match(/^(\d{1,2})(?::(\d{2}))? ?(am|pm|a m|p m|o'?clock|in the morning|in the afternoon|in the evening|tonight)?$/);
  if (!m) { const w = s.match(/^(\w+)(?: o'?clock)?(?: (am|pm|in the morning|in the afternoon|in the evening|tonight))?$/); if (w && num(w[1]) != null && num(w[1]) <= 12) m = [s, String(num(w[1])), undefined, w[2]]; }
  if (!m) return null;
  const h = Number(m[1]), mm = m[2] ? Number(m[2]) : 0;
  if (h > 23 || mm > 59) return null;
  const tag = m[3] || '';
  const ampm = /a ?m|morning/.test(tag) ? 'am' : /p ?m|afternoon|evening|tonight/.test(tag) ? 'pm' : null;
  return { h, m: mm, ampm };
}

/** Next occurrence of a clock time after `now` (rolls to tomorrow; guesses am/pm when not said). Pure. */
export function nextTime(clock, now, { tomorrow = false } = {}) {
  const at = (h, d = 0) => { const t = new Date(now); t.setDate(t.getDate() + d); t.setHours(h, clock.m, 0, 0); return t; };
  let hours;
  if (clock.ampm === 'am') hours = [clock.h % 12];
  else if (clock.ampm === 'pm') hours = [clock.h % 12 + 12];
  else hours = clock.h >= 13 || clock.h === 0 ? [clock.h] : clock.h === 12 ? [12, 0] : [clock.h, clock.h + 12];
  if (tomorrow) { // "tomorrow at 9" = morning unless said otherwise; "tomorrow at 3" = afternoon
    const h = clock.ampm || clock.h >= 12 || clock.h >= 8 ? hours[0] : hours[hours.length - 1];
    return at(h, 1);
  }
  for (const d of [0, 1]) for (const h of hours) { const t = at(h, d); if (t > now) return t; }
  return at(hours[0], 1);
}

const tidy = (s) => String(s || '').replace(/\s+/g, ' ').trim().replace(/^(?:about|that|for|of)\s+/, '').replace(/\s+(?:please|thanks)$/, '').trim();

/** Parse a reminder request, or null. `t` is the cleaned (lower-case) command. Pure; tested. */
export function parseReminder(t, now = new Date()) {
  if (!/\bremind\b|\breminder\b/.test(t)) return null;
  let s = t.replace(/^(?:can you |could you |please |set |add |make |create )+/, '');
  let lead = 0;
  // "... 5 minutes before" / "... with 10 mins warning" / "give me 5 minutes notice"
  let m = s.match(new RegExp(`,?\\s*(?:and )?(?:remind me |warn me |tell me |give me |with )?${NUMW} ?${UNIT} (?:before(?:hand| it)?|beforehand|early|warning|notice|in advance)`));
  if (m) { lead = toMin(num(m[1]), m[2]); s = (s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim(); }
  const tomorrow = /\btomorrow\b/.test(s); s = s.replace(/\s*\btomorrow\b\s*/, ' ').replace(/\s+/g, ' ').trim();

  // "in 20 minutes" (relative)
  m = s.match(new RegExp(`\\bin ${NUMW} ?${UNIT}\\b`));
  if (m && num(m[1]) != null) {
    const due = new Date(now.getTime() + toMin(num(m[1]), m[2]) * 60000); due.setMilliseconds(0); // "in 1 minute" = 60 s, not to the next whole minute
    const text = tidy(s.slice(0, m.index).replace(/^.*?\bremind(?:er)?(?: me)?\b/, '') + ' ' + s.slice(m.index + m[0].length)) || 'your reminder';
    return { type: 'remind', text: subject(text), due: due.toISOString(), lead: 0 };
  }
  // an absolute time: "at 1pm", "for 13:00", "at half past two"
  m = s.match(/\b(?:at|for|by) ((?:half|quarter) (?:past|to) \w+|noon|midday|midnight|\d{1,2}(?::\d{2})?(?: ?(?:am|pm|a m|p m))?|\w+ o'?clock|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)( ?(?:am|pm|in the morning|in the afternoon|in the evening|tonight))?\b/);
  if (!m) return null;
  const clock = parseClock((m[1] + (m[2] || '')).trim()); if (!clock) return null;
  const due = nextTime(clock, now, { tomorrow });
  let text = (s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)).replace(/\s+/g, ' ');
  text = text.replace(/\b(?:set )?(?:a )?reminder\b/, '').replace(/\bremind me\b/, '').replace(/^(?:i have|i've got|ive got|there's|there is|i got) /, '')
    .replace(/,? *(?:and|so)? *$/, '').replace(/\s+/g, ' ').trim();
  return { type: 'remind', text: subject(tidy(text)) || 'your reminder', due: due.toISOString(), lead };
}

/** "set a timer for 10 minutes", "start a 90 second timer", "timer for an hour" -> a reminder due to the second, or null.
 *  Pure; tested. */
export function parseTimer(t, now = new Date()) {
  if (!/\btimer\b/.test(t) || /\b(?:cancel|stop|clear|delete|remove)\b/.test(t)) return null;
  const m = t.match(new RegExp(`^(?:please )?(?:(?:can you |could you )?(?:set|start|make|put on|give me|run)(?: me)? )?(?:an? )?(?:timer (?:for |of )?)?${NUMW}[ -]?(seconds?|secs?|minutes?|mins?|hours?|hrs?)(?: timer)?(?: please)?$`));
  if (!m || !/timer/.test(t)) return null;
  const n = num(m[1]); if (!n) return null;
  const sec = /^s/.test(m[2]) ? n : /^h/.test(m[2]) ? n * 3600 : n * 60;
  if (sec < 5 || sec > 24 * 3600) return null;
  const unit = /^s/.test(m[2]) ? 'second' : /^h/.test(m[2]) ? 'hour' : 'minute';
  const due = new Date(now.getTime() + sec * 1000); due.setMilliseconds(0);
  return { type: 'remind', text: `your ${n} ${unit} timer`, due: due.toISOString(), lead: 0, timer: { n, unit } };
}

/** "my meeting" -> "your meeting"; "to call mum" stays an action. Pure. */
function subject(text) {
  return String(text).replace(/^(?:a|an) (?=\w)/, 'your ').replace(/\bmy\b/g, 'your').replace(/\bi\b/g, 'you').replace(/\bme\b/g, 'you').replace(/^,|,$/g, '').trim();
}

/** Other reminder commands, or null. Pure; tested. */
export function parseReminderCommand(t) {
  if (/^(?:what are |show |list |read )?(?:my |all |any )?(?:reminders|upcoming reminders)(?: are (?:there|set))?$|^(?:do i have|have i got|what) (?:any )?reminders(?: set| today)?$|^what reminders (?:do i have|have i got|are set)$/.test(t)) return { type: 'reminders' };
  if (/^(?:clear|cancel|delete|remove) (?:all )?(?:my |the )?reminders$|^(?:clear|cancel|delete|remove) all (?:my |the )?reminders$/.test(t)) return { type: 'cancel_reminder', about: '*' };
  const m = t.match(/^(?:cancel|delete|remove|forget|clear) (?:the |my )?(?:reminder (?:about|for|to) (.+)|(.+?) reminder)$/);
  if (m) return { type: 'cancel_reminder', about: (m[1] || m[2]).replace(/^(?:the|my) /, '') };
  return null;
}

/** Live-voice tool arguments -> command. Pure; tested. */
export function reminderFromTool(a = {}, now = new Date()) {
  const text = subject(tidy(String(a.text || '').slice(0, 160))) || 'your reminder';
  const lead = Math.max(0, Math.min(24 * 60, Math.round(Number(a.minutes_before) || 0)));
  let due = null;
  if (Number(a.in_minutes) > 0) { due = new Date(now.getTime() + Math.round(Number(a.in_minutes) * 60) * 1000); due.setMilliseconds(0); }
  else if (a.time) {
    const clock = parseClock(String(a.time).toLowerCase()); if (!clock) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || ''))) {
      const [y, mo, d] = a.date.split('-').map(Number); due = new Date(y, mo - 1, d, clock.ampm === 'pm' ? clock.h % 12 + 12 : clock.ampm === 'am' ? clock.h % 12 : clock.h, clock.m);
    } else due = nextTime(clock, now, { tomorrow: a.date === 'tomorrow' });
  }
  if (!due || isNaN(due) || due <= now) return null;
  return { type: 'remind', text, due: due.toISOString(), lead };
}

const VARY = [
  (w, x) => `Ben, don't forget ${x}${w}.`,
  (w, x) => `A gentle reminder, sir: ${x}${w}.`,
  (w, x) => `Heads up, Ben: ${x}${w}.`,
  (w, x) => `Reminder: ${x}${w}.`,
];
const TIMER_DONE = [(x) => `Time's up, sir. Your ${x} is done.`, (x) => `That's your ${x}, Ben.`, (x) => `Your ${x} has finished.`];
/** What JARVIS says when a reminder is due (offline voice; the live voice words it itself). Pure. */
export function reminderSpeech(r, pick = Math.random()) {
  if (/^your \d+ (?:second|minute|hour) timer$/.test(r.text)) return TIMER_DONE[Math.floor(pick * TIMER_DONE.length) % TIMER_DONE.length](r.text.slice(5));
  const lead = r.lead || 0;
  const when = r.missed ? ', which was due while I was offline' : lead >= 60 && lead % 60 === 0 ? ` in ${lead / 60} hour${lead === 60 ? '' : 's'}` : lead > 0 ? ` in ${lead} minute${lead === 1 ? '' : 's'}` : '';
  const x = VERB.test(r.text) ? 'to ' + r.text : r.text; // "to call mum" is kept as said; tool text may lack the "to"
  return VARY[Math.floor(pick * VARY.length) % VARY.length](when, x);
}
const VERB = /^(?:call|ring|email|pick|take|go|do|check|send|book|pay|buy|phone|text|collect|feed|walk|leave|start|finish|join|move|put|get|make|order|ask|tell|cancel|renew|charge|water|clean|write|read|watch|ring)\b/;

/** "13:00 today" style label. Pure. */
export function whenLabel(iso, now = new Date()) {
  const d = new Date(iso), t = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = new Date(now); day.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - day) / 86400000);
  return diff === 0 ? `${t} today` : diff === 1 ? `${t} tomorrow` : `${t} on ${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}`;
}
