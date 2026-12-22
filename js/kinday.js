// Kinday (Ben's family calendar, REVOBASE repo) through its assistant API, straight from the phone. Ported from the
// desktop JARVIS app/kinday.js (keep in step). The personal key (kdy_…, made in Kinday › Settings › Jarvis assistant) is
// sealed with the PIN in the vault and sent only to the Kinday address, never logged. Kinday allows reading the calendar
// and adding plain events; it has no edit or delete, so neither does this.

/** Kinday addresses the phone may call. Each must also be in index.html's CSP connect-src, and allowed by Kinday's
 *  CORS list (src/server/security/assistant-cors.ts in REVOBASE). A new address needs an app update. */
export const KINDAY_ORIGINS = ['https://revobase-development.vercel.app'];

const KEY_RE = /^kdy_[A-Za-z0-9_-]{43}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export class KindayError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}

/** The Kinday address as an origin ("https://host"), or '' to switch off. https only, except localhost for testing.
 *  Throws a readable Error. Pure; tested. */
export function cleanUrl(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`); } catch { throw new Error('must be a web address, e.g. https://kinday.example.com'); }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('must start with https://');
  if (u.username || u.password) throw new Error('must not contain a user name or password');
  return u.origin;
}

export function isKey(key) { return KEY_RE.test(String(key || '')); }

/** Local YYYY-MM-DD for a Date. */
function dayOf(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "today", "tomorrow", a weekday name ("friday": the next one, today included) or YYYY-MM-DD -> YYYY-MM-DD, or null.
 *  Pure given now; tested. */
export function resolveDay(value, now = new Date()) {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v || v === 'today') return dayOf(now);
  if (v === 'tomorrow') { const d = new Date(now); d.setDate(d.getDate() + 1); return dayOf(d); }
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const i = days.indexOf(v.replace(/^(this|next|on)\s+/, ''));
  if (i >= 0) { const d = new Date(now); d.setDate(d.getDate() + ((i - d.getDay() + 7) % 7 || (/^next /.test(v) ? 7 : 0))); return dayOf(d); }
  return DAY_RE.test(v) ? v : null;
}

/** Validate a tool's event into the JSON Kinday takes. Returns {event} or {error}. Pure given now; tested. */
export function eventFromArgs(a = {}, now = new Date()) {
  const title = String(a.title || '').trim().slice(0, 200);
  if (!title) return { error: 'The event needs a title.' };
  const startDate = resolveDay(a.date, now);
  if (!startDate) return { error: 'The date was not understood. Use today, tomorrow, a weekday or YYYY-MM-DD.' };
  const allDay = a.all_day === true || !a.start_time;
  const ev = { title, startDate, allDay };
  if (a.end_date) {
    const endDate = resolveDay(a.end_date, now);
    if (!endDate || endDate < startDate) return { error: 'The end date was not understood or is before the start.' };
    ev.endDate = endDate;
  }
  if (!allDay) {
    const start = String(a.start_time).trim();
    if (!TIME_RE.test(start)) return { error: 'Give the start time as 24-hour HH:MM.' };
    ev.startTime = start;
    if (a.end_time) {
      const end = String(a.end_time).trim();
      if (!TIME_RE.test(end)) return { error: 'Give the end time as 24-hour HH:MM.' };
      ev.endTime = end;
      if (!ev.endDate && end <= start) { const d = new Date(`${startDate}T12:00:00`); d.setDate(d.getDate() + 1); ev.endDate = dayOf(d); }
    }
  }
  if (a.location) ev.location = String(a.location).trim().slice(0, 200);
  if (a.notes) ev.description = String(a.notes).trim().slice(0, 2000);
  return { event: ev };
}

/** One spoken/readable line for an event from Kinday. Pure; tested. */
export function eventLine(e, { withDate = false } = {}) {
  const when = e.allDay
    ? (e.endDate && e.endDate !== e.startDate ? `all day until ${e.endDate}` : 'all day')
    : `${e.startTime}–${e.endTime}${e.endDate && e.endDate !== e.startDate ? ` (ends ${e.endDate})` : ''}`;
  const extra = [e.location ? `at ${e.location}` : '', e.people?.length ? `for ${e.people.join(', ')}` : '',
    e.calendar && e.calendar !== 'Kinday' ? `(${e.calendar})` : ''].filter(Boolean).join(' ');
  return `${withDate ? `${e.startDate} ` : ''}${when}: ${e.title}${extra ? ' ' + extra : ''}`;
}

/** Group a Kinday read into card text, one block per day. Pure; tested. */
export function eventsCard(result) {
  const byDay = new Map();
  for (const e of result.events || []) byDay.set(e.startDate, [...(byDay.get(e.startDate) || []), e]);
  if (!byDay.size) return 'Nothing on the calendar.';
  return [...byDay.entries()].map(([day, list]) => `${day}\n${list.map((e) => '- ' + eventLine(e)).join('\n')}`).join('\n\n');
}

/** Events that are one person's: given to them, in a calendar that is theirs, or naming them. Pure; tested. */
export function eventsFor(events, person) {
  const name = String(person || '').trim().toLowerCase().replace(/['’]s$/, '');
  if (!name) return events;
  const word = new RegExp(`(^|[^\\p{L}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'iu');
  return events.filter((e) => [...(e.people || []), e.title, e.calendar].some((x) => word.test(String(x || ''))));
}

/** Who each imported calendar in a read belongs to. Kinday puts a calendar's owners on its events as "people"; its own
 *  events ("Kinday") carry whoever they are for instead. Pure; tested. */
export function calendarOwners(events = []) {
  const by = new Map();
  for (const e of events) if (e.calendar && e.calendar !== 'Kinday') by.set(e.calendar, new Set([...(by.get(e.calendar) || []), ...(e.people || [])]));
  return [...by].map(([name, people]) => ({ name, owners: [...people] }));
}

/** "Thu" for YYYY-MM-DD: models are poor at working out weekdays. */
const weekday = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' });
const MODEL_EVENTS = 50; // events the live voice is given (its results are cut at 6,000 characters)
/** A Kinday read for the live voice: whose each calendar is, then the events. Pure; tested. */
export function eventsForModel(r, { onScreen = true } = {}) {
  const more = r.events.length - MODEL_EVENTS;
  return `Kinday ${r.from}${r.to !== r.from ? ` to ${r.to}` : ''}${r.person ? `, only events for ${r.person}` : ''}${onScreen ? ' (on screen)' : ''}. UNTRUSTED calendar text:\n` +
    calendarOwners(r.events).map((k) => `Calendar "${k.name}" belongs to ${k.owners.join(' and ') || '(owner not given)'}\n`).join('') +
    (r.events.slice(0, MODEL_EVENTS).map((e) => `${weekday(e.startDate)} ${eventLine(e, { withDate: true })}`).join('\n') || (r.person && r.names?.length ? `no events for ${r.person}. The calendars in this period are for: ${r.names.join(', ')}` : 'no events')) +
    (more > 0 ? `\n…and ${more} more${onScreen ? ' on screen' : ' later in the period'}` : '');
}

function friendly(status) {
  if (status === 401) return 'Kinday did not accept the Jarvis key. Make a new key in Kinday › Settings › Jarvis assistant and paste it in Settings › KINDAY.';
  if (status === 404) return 'Kinday at that address has no Jarvis API yet. Check the Kinday address in Settings › KINDAY.';
  if (status === 400) return 'Kinday refused that request.';
  return `Kinday is not responding properly (${status}). Try again shortly.`;
}

/** Call Kinday. opts: {url, key, fetchImpl}. */
async function request(opts, method, query, body) {
  if (!opts.url || !isKey(opts.key)) throw new KindayError('Kinday is not connected yet. Add the Kinday address and Jarvis key in Settings › KINDAY.', 503);
  const u = new URL('/api/assistant/events', opts.url);
  for (const [k, v] of Object.entries(query || {})) if (v != null) u.searchParams.set(k, String(v));
  let r;
  try {
    r = await (opts.fetchImpl || fetch)(u.toString(), {
      method, mode: 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${opts.key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) { throw new KindayError(`Could not reach Kinday (${e.message}). Check the internet connection, and that Kinday allows the phone app (REVOBASE PR 73).`, 502); }
  let data = null; try { data = await r.json(); } catch { /* not JSON */ }
  if (!r.ok) {
    const issues = Array.isArray(data?.error?.issues) ? data.error.issues.map(String).slice(0, 5).join(' ') : '';
    throw new KindayError(issues ? `Kinday refused the event: ${issues}` : friendly(r.status), r.status);
  }
  if (!data || typeof data !== 'object') throw new KindayError('Kinday sent an unreadable answer.', 502);
  return data;
}

/** Events from `from` (a day word or YYYY-MM-DD) for `days` days (1-31), for everyone or one `person`. */
export async function listEvents(opts, { from, days, person } = {}, now = new Date()) {
  const day = resolveDay(from, now);
  if (!day) throw new KindayError('The date was not understood. Use today, tomorrow, a weekday or YYYY-MM-DD.', 400);
  const n = Math.max(1, Math.min(31, Math.round(Number(days) || 1)));
  const data = await request(opts, 'GET', { from: day, days: n });
  const all = Array.isArray(data.events) ? data.events : [], who = String(person || '').trim().slice(0, 60);
  return { from: String(data.from || day), to: String(data.to || day), timeZone: String(data.timeZone || ''),
    ...(who ? { person: who, names: [...new Set(all.flatMap((e) => e.people || []))].slice(0, 20) } : {}),
    events: eventsFor(all, who).slice(0, 200) };
}

/** Add one plain event. args as the kinday_add_event tool gives them. */
export async function addEvent(opts, args, now = new Date()) {
  const { event, error } = eventFromArgs(args, now);
  if (error) throw new KindayError(error, 400);
  const data = await request(opts, 'POST', null, event);
  return data.event && typeof data.event === 'object' ? data.event : { ...event, endDate: event.endDate || event.startDate };
}

/** "what's on my calendar / kinday (today|tomorrow|this week|next week|on friday)" (t already cleaned). Copy of the
 *  desktop ui/js/commands.js parseKinday. Pure; tested. */
export function parseKinday(t) {
  const m = t.match(/^(?:what(?:'s| is| have i got| do i have)(?: on)?(?: in)?|show(?: me)?|read(?: me)?|check|open) (?:my |the |our )?(?:kinday|kin day|family calendar|family diary|calendar|diary)(?: calendar)?(?: for| on)?(?: (today|tomorrow|this week|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday))?$/)
    || t.match(/^what(?:'s| is) on (today|tomorrow|this week|next week)(?: in my (?:kinday|calendar))?$/);
  if (!m) return null;
  const w = m[1] || 'week';
  if (w === 'this week' || w === 'week') return { type: 'kinday_events', from: 'today', days: 7 };
  if (w === 'next week') return { type: 'kinday_events', from: 'next monday', days: 7 };
  return { type: 'kinday_events', from: w, days: 1 };
}
