// Outlook (Ben's work Microsoft 365 account) straight from the phone, through Microsoft Graph with delegated sign-in.
// Ported from the desktop JARVIS app/outlook.js (keep the two in step). No server: the phone app is registered in Ben's
// Entra app as a "Single-page application" redirect, and signs in with the authorisation-code flow + PKCE by leaving
// for login.microsoftonline.com and coming back with a code. The refresh token is sealed with the PIN in the vault (like
// the OpenAI key); access tokens live in memory only. Neither is ever logged or sent anywhere but Microsoft.
// Microsoft limits refresh tokens of single-page apps to 24 hours, so Outlook on the phone needs a fresh sign-in once
// a day (usually one tap: the Microsoft session is remembered).
// Mail is never sent from here without a draft that the app shows Ben first (see app.js and js/outlook.js).

export const GRAPH = 'https://graph.microsoft.com/v1.0';
export const LOGIN = 'https://login.microsoftonline.com';
// Same least-privilege scopes as the laptop (docs: README › Outlook).
export const SCOPES = ['offline_access', 'openid', 'profile', 'User.Read', 'Calendars.ReadWrite', 'Calendars.Read.Shared',
  'Mail.Read', 'Mail.Read.Shared', 'Mail.Send', 'People.Read', 'GroupMember.Read.All', 'Group-Conversation.Read.All'];

export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TENANT_RE = /^(organizations|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9-]+(\.[a-z0-9-]+)+)$/i;
const EMAIL_RE = /^[^\s@<>()",;:]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const DRAFT_TTL = 30 * 60 * 1000;
const PENDING_TTL = 15 * 60 * 1000;

export class OutlookError extends Error { constructor(msg, status = 500) { super(msg); this.status = status; } }

const b64url = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomId = (n, crypto) => b64url(crypto.getRandomValues(new Uint8Array(n)));

/** PKCE verifier + S256 challenge. */
export async function pkce(crypto = globalThis.crypto) {
  const verifier = randomId(48, crypto);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

/** The address this app is served from, as registered in Entra (the folder, with a trailing slash). Pure; tested. */
export function redirectUri(loc) { return loc.origin + loc.pathname.replace(/[^/]*$/, ''); }

/** Phone only: Outlook was connected here, and its 24-hour sign-in has run out or will within 4 hours. Pure; tested. */
export function signInDue(status, signedInAt, now = Date.now()) {
  if (!status.configured || !status.account) return false; // never set up, or Ben signed out himself
  return !status.signedIn || !signedInAt || now - signedInAt > 20 * 3600000;
}

/** The Microsoft sign-in address. Pure; tested. */
export function authorizeUrl({ tenant, clientId, redirect, challenge, state, loginHint }) {
  const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirect, response_mode: 'query',
    scope: SCOPES.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256' });
  if (loginHint) q.set('login_hint', loginHint); else q.set('prompt', 'select_account');
  return `${LOGIN}/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?${q}`;
}

/** Graph date-time {dateTime, timeZone:'UTC'} -> ISO string. Pure; tested. */
export function fromGraphTime(t) {
  if (!t || !t.dateTime) return null;
  const s = String(t.dateTime);
  const utc = !t.timeZone || /^(utc|gmt|etc\/utc)$/i.test(t.timeZone);
  const d = new Date(utc && !/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s.replace(/(\.\d{3})\d*$/, '$1') + 'Z' : s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Local "YYYY-MM-DDTHH:MM" (or a full ISO) -> Graph UTC time. Throws on nonsense. Pure; tested. */
export function toGraphTime(local) {
  const d = new Date(String(local || ''));
  if (Number.isNaN(d.getTime())) throw new OutlookError(`"${String(local).slice(0, 40)}" is not a date and time I can use.`, 400);
  return { dateTime: d.toISOString().replace(/Z$/, ''), timeZone: 'UTC' };
}

/** HTML or text mail body -> plain text, trimmed. Pure; tested. */
export function plainText(body, max = 6000) {
  let s = String(body?.content ?? body ?? '');
  if ((body?.contentType || '').toLowerCase() === 'html' || /<\/?(html|div|p|br|table)\b/i.test(s)) {
    s = s.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  }
  return s.replace(/[ \t\f\v]+/g, ' ').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

/** Body plus Ben's signature, once (Graph never adds the Outlook signature and can't read it). Pure; tested. */
export function withSignature(body, signature) {
  const b = String(body || '').replace(/\s+$/, ''), sig = String(signature || '').trim();
  if (!sig || b.endsWith(sig)) return b;
  return `${b}\n\n${sig}`;
}

const addr = (r) => ({ name: String(r?.emailAddress?.name || '').slice(0, 80), address: String(r?.emailAddress?.address || '').slice(0, 120) });
function slimMessage(m) {
  return { id: String(m.id || ''), subject: String(m.subject || '(no subject)').slice(0, 200), from: addr(m.from || m.sender),
    received: m.receivedDateTime || null, preview: String(m.bodyPreview || '').replace(/\s+/g, ' ').slice(0, 240),
    unread: m.isRead === false, attachments: !!m.hasAttachments };
}
function slimEvent(e, calendar) {
  return { id: String(e.id || ''), subject: String(e.subject || '(no title)').slice(0, 200), start: fromGraphTime(e.start), end: fromGraphTime(e.end),
    allDay: !!e.isAllDay, location: String(e.location?.displayName || '').slice(0, 120), organizer: addr(e.organizer).name,
    cancelled: !!e.isCancelled, calendar: calendar || null };
}

/** Clean one recipient list: addresses kept, names returned for lookup. Pure; tested. */
/** What still stops a draft being sent ('' = ready). Pure; tested. */
export function draftMissing(d) {
  if (d.unresolved?.length) return `I couldn't find an email address for ${d.unresolved.join(', ')}. Type the full address on the draft (EDIT) or say it.`;
  if (!d.to.length) return 'the email has no recipient yet. Add one on the draft (EDIT) or say who it goes to.';
  if (!d.subject) return 'the email has no subject yet. Add one on the draft (EDIT) or say it.';
  return '';
}
export function splitRecipients(list) {
  const out = { addresses: [], names: [] };
  for (const raw of (Array.isArray(list) ? list : String(list || '').split(/[;,]/)).slice(0, 10)) {
    const s = String(raw || '').trim(); if (!s) continue;
    const m = s.match(/<([^>]+)>/); const a = (m ? m[1] : s).trim();
    if (EMAIL_RE.test(a)) out.addresses.push(a.toLowerCase()); else out.names.push(s.slice(0, 80));
  }
  return out;
}

/** Outlook settings typed in Settings › OUTLOOK, checked. Returns the clean values or throws. Pure; tested. */
export function cleanConfig({ clientId = '', tenant = '', shared = '', signature = '' } = {}) {
  const c = String(clientId).trim().toLowerCase(), t = String(tenant).trim().toLowerCase();
  if (c && !GUID_RE.test(c)) throw new OutlookError('The app (client) ID must look like 1a2b3c4d-…, from Entra.', 400);
  if (t && !TENANT_RE.test(t)) throw new OutlookError('The tenant must be the Directory (tenant) ID or your domain, e.g. revobase.com.', 400);
  const list = String(shared).split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const bad = list.find((x) => !EMAIL_RE.test(x)); if (bad) throw new OutlookError(`'${bad.slice(0, 60)}' is not an email address.`, 400);
  const sig = String(signature).replace(/\r\n?/g, '\n').replace(/[^\S\n]+$/gm, '').replace(/^\n+|\s+$/g, '').slice(0, 2000);
  return { clientId: c, tenant: t, shared: [...new Set(list)].slice(0, 10).join(','), signature: sig };
}

export function friendlyAuthError(msg) {
  const s = String(msg || '');
  if (/AADSTS65001|consent/i.test(s)) return 'Microsoft says the JARVIS app has not been granted permission yet. In Entra, open the app › API permissions › Grant admin consent, then sign in again.';
  if (/AADSTS9002326|AADSTS9002327|cross-origin|single-page/i.test(s)) return 'The JARVIS app in Entra needs this phone app added as a Single-page application. Entra › the app › Authentication › Add a platform › Single-page application, with the address shown in Settings › OUTLOOK.';
  if (/AADSTS50011|redirect/i.test(s)) return 'The JARVIS app in Entra is missing the phone address. Add the address shown in Settings › OUTLOOK under Authentication › Single-page application.';
  if (/AADSTS700016|not found in the directory/i.test(s)) return 'Microsoft does not recognise that app ID in this organisation. Check the client ID and tenant in Settings › OUTLOOK.';
  if (/AADSTS700084|AADSTS700082|expired/i.test(s)) return 'Your Outlook sign-in on this phone has expired (Microsoft allows a day for phone web apps). Say “sign in to Outlook”.';
  if (/AADSTS53003|conditional access/i.test(s)) return 'Your organisation’s Conditional Access blocked the sign-in. An admin needs to allow it for this device.';
  if (/access_denied|cancel/i.test(s)) return 'Sign-in was cancelled.';
  return `Microsoft sign-in failed: ${s.replace(/Trace ID:[\s\S]*/i, '').slice(0, 200)}`;
}

export class Outlook {
  /** store: Store (outlook config, account); vault: Vault (sealed refresh token); fetchImpl; storage: for the sign-in
   *  hand-over (verifier and state only); now(); crypto. */
  constructor({ store, vault, fetchImpl = (...a) => fetch(...a), storage = globalThis.localStorage, now = () => Date.now(), crypto = globalThis.crypto }) {
    Object.assign(this, { store, vault, fetchImpl, storage, now, crypto });
    this.access = null; this.accessExp = 0; this.drafts = new Map();
  }
  get cfg() { return this.store.outlook; }
  get clientId() { return this.cfg.clientId || ''; }
  get tenant() { return this.cfg.tenant || 'organizations'; }
  status() {
    const a = this.cfg.account;
    return { configured: GUID_RE.test(this.clientId), signedIn: this.vault.hasSecret('ms_refresh'), account: a?.username || '', name: a?.name || '', shared: this.sharedMailboxes() };
  }
  sharedMailboxes() { return String(this.cfg.shared || '').split(',').map((x) => x.trim()).filter(Boolean); }
  _scrub(msg) {
    let s = String(msg || '');
    if (this.access) s = s.split(this.access).join('***');
    return s.replace(/(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)/g, '***').replace(/(refresh_token|access_token|code)=[^&\s]+/gi, '$1=***').slice(0, 300);
  }

  // ------------------------------------------------------------------ sign-in (leaves the app, comes back with ?code)
  /** The Microsoft address to go to. Saves the PKCE verifier and state for when Ben comes back. */
  async beginSignIn(loc) {
    if (!GUID_RE.test(this.clientId)) throw new OutlookError('Add the Outlook app (client) ID in Settings › OUTLOOK first.', 400);
    const { verifier, challenge } = await pkce(this.crypto);
    const state = randomId(16, this.crypto), redirect = redirectUri(loc);
    this.storage.setItem('jarvis.ms_pending', JSON.stringify({ state, verifier, redirect, at: this.now() }));
    return authorizeUrl({ tenant: this.tenant, clientId: this.clientId, redirect, challenge, state, loginHint: this.cfg.account?.username });
  }
  /** Ben came back from Microsoft with these query parameters (code + state, or an error). Needs JARVIS unlocked. */
  async finishSignIn(params) {
    let p = null; try { p = JSON.parse(this.storage.getItem('jarvis.ms_pending')); } catch { /* */ }
    this.storage.removeItem('jarvis.ms_pending');
    if (!p || this.now() - p.at > PENDING_TTL) throw new OutlookError('That sign-in took too long or was not started here. Say “sign in to Outlook” again.', 400);
    if (params.get('state') !== p.state) throw new OutlookError('Sign-in did not match this JARVIS. Try again.', 400);
    const err = params.get('error_description') || params.get('error');
    if (err) throw new OutlookError(friendlyAuthError(err), 401);
    const code = params.get('code'); if (!code) throw new OutlookError('Microsoft did not send a sign-in code. Try again.', 400);
    await this._token({ grant_type: 'authorization_code', code, redirect_uri: p.redirect, code_verifier: p.verifier });
    const me = await this._graph('GET', '/me?$select=displayName,userPrincipalName,mail');
    this.store.setOutlook({ account: { username: me.mail || me.userPrincipalName || '', name: me.displayName || '' } });
    return this.status();
  }
  async signOut() { this.access = null; this.accessExp = 0; this.drafts.clear(); await this.vault.putSecret('ms_refresh', ''); this.store.setOutlook({ account: null }); return this.status(); }

  async _token(params) {
    const body = new URLSearchParams({ client_id: this.clientId, scope: SCOPES.join(' '), ...params });
    let r;
    try { r = await this.fetchImpl(`${LOGIN}/${encodeURIComponent(this.tenant)}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), credentials: 'omit', cache: 'no-store' }); }
    catch (e) { throw new OutlookError(`Could not reach Microsoft sign-in (${this._scrub(e.message)}).`, 502); }
    let j = {}; try { j = await r.json(); } catch { /* */ }
    if (!r.ok || !j.access_token) {
      if (params.grant_type === 'refresh_token' && /invalid_grant|interaction_required/.test(j.error || '')) {
        await this.vault.putSecret('ms_refresh', ''); this.access = null;
        throw new OutlookError('Your Outlook sign-in on this phone has expired (Microsoft allows a day for phone web apps). Say “sign in to Outlook”, or tap Sign in under Settings › OUTLOOK.', 401);
      }
      throw new OutlookError(friendlyAuthError(j.error_description || j.error || `HTTP ${r.status}`), r.status === 400 ? 401 : r.status);
    }
    this.access = j.access_token; this.accessExp = this.now() + Math.max(60, Number(j.expires_in) || 3600) * 1000 - 120000;
    if (j.refresh_token) await this.vault.putSecret('ms_refresh', j.refresh_token); // Microsoft rotates it: keep the newest
    return j;
  }
  async _accessToken() {
    if (this.access && this.now() < this.accessExp) return this.access;
    const rt = await this.vault.getSecret('ms_refresh');
    if (!rt) throw new OutlookError('Outlook is not connected on this phone. Say “sign in to Outlook” (set it up in Settings › OUTLOOK first).', 401);
    await this._token({ grant_type: 'refresh_token', refresh_token: rt });
    return this.access;
  }

  // ------------------------------------------------------------------ Graph
  async _graph(method, path, body, headers = {}, retry = true) {
    const token = await this._accessToken();
    let r;
    try {
      r = await this.fetchImpl(GRAPH + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined, credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(30000) });
    } catch (e) { throw new OutlookError(`Could not reach Outlook (${this._scrub(e.message)}). Check the internet connection.`, 502); }
    if (r.status === 401 && retry) { this.access = null; return this._graph(method, path, body, headers, false); }
    if (r.status === 202 || r.status === 204) return {};
    let j = {}; try { j = await r.json(); } catch { /* */ }
    if (r.ok) return j;
    const detail = this._scrub(j?.error?.message || `HTTP ${r.status}`);
    if (r.status === 403) throw new OutlookError(`Outlook refused that (403: ${detail}). The app may need admin consent for this permission, or you lack access to that mailbox or calendar.`, 403);
    if (r.status === 404) throw new OutlookError(`Not found in Outlook (${detail}).`, 404);
    if (r.status === 429) throw new OutlookError('Outlook is rate-limiting requests. Try again in a minute.', 429);
    throw new OutlookError(`Outlook error ${r.status}: ${detail}`, r.status);
  }
  _box(mailbox) {
    if (!mailbox) return '/me';
    const m = String(mailbox).trim().toLowerCase();
    const shared = this.sharedMailboxes().map((x) => x.toLowerCase());
    const hit = shared.find((x) => x === m || x.split('@')[0] === m || x.startsWith(m));
    if (!hit) throw new OutlookError(`"${String(mailbox).slice(0, 60)}" is not one of your shared mailboxes. Add it in Settings › OUTLOOK.`, 400);
    return `/users/${encodeURIComponent(hit)}`;
  }

  // ------------------------------------------------------------------ calendar
  async calendars() {
    const j = await this._graph('GET', '/me/calendars?$select=id,name,canEdit,isDefaultCalendar,owner&$top=50');
    return (j.value || []).map((c) => ({ id: c.id, name: String(c.name || ''), canEdit: !!c.canEdit, isDefault: !!c.isDefaultCalendar, owner: c.owner?.address || '' }));
  }
  async _calendarId(name) {
    if (!name) return null;
    const n = String(name).trim().toLowerCase();
    const list = await this.calendars();
    const c = list.find((x) => x.name.toLowerCase() === n) || list.find((x) => x.name.toLowerCase().includes(n));
    if (!c) throw new OutlookError(`No calendar called "${String(name).slice(0, 60)}". You have: ${list.map((x) => x.name).join(', ')}.`, 404);
    return c;
  }
  async events({ from, to, calendar } = {}) {
    const start = from ? new Date(from) : new Date(new Date().setHours(0, 0, 0, 0));
    const end = to ? new Date(to) : new Date(start.getTime() + 86400000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new OutlookError('That date range is not valid.', 400);
    if (end - start > 62 * 86400000) throw new OutlookError('Ask for two months or less at a time.', 400);
    const cal = await this._calendarId(calendar);
    const base = cal ? `/me/calendars/${encodeURIComponent(cal.id)}/calendarView` : '/me/calendarView';
    const q = new URLSearchParams({ startDateTime: start.toISOString(), endDateTime: end.toISOString(), $select: 'id,subject,start,end,isAllDay,location,organizer,isCancelled', $orderby: 'start/dateTime', $top: '50' });
    const j = await this._graph('GET', `${base}?${q}`, null, { Prefer: 'outlook.timezone="UTC"' });
    return { from: start.toISOString(), to: end.toISOString(), calendar: cal?.name || 'Calendar', events: (j.value || []).filter((e) => !e.isCancelled).map((e) => slimEvent(e, cal?.name)) };
  }
  /** Add an event to Ben's calendar (no attendees, so no invitations are sent). */
  async addEvent({ subject, start, end, allDay = false, location = '', notes = '', calendar } = {}) {
    const title = String(subject || '').trim().slice(0, 200);
    if (!title) throw new OutlookError('The event needs a title.', 400);
    let s, e;
    if (allDay) {
      const day = String(start || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new OutlookError('An all-day event needs a date (YYYY-MM-DD).', 400);
      const endDay = /^\d{4}-\d{2}-\d{2}/.test(String(end || '')) && String(end).slice(0, 10) > day ? String(end).slice(0, 10) : new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      s = { dateTime: `${day}T00:00:00`, timeZone: tz }; e = { dateTime: `${endDay}T00:00:00`, timeZone: tz };
    } else {
      s = toGraphTime(start);
      e = end ? toGraphTime(end) : toGraphTime(new Date(new Date(start).getTime() + 3600000).toISOString());
      if (new Date(e.dateTime + 'Z') <= new Date(s.dateTime + 'Z')) throw new OutlookError('The event must end after it starts.', 400);
    }
    const cal = await this._calendarId(calendar);
    if (cal && !cal.canEdit) throw new OutlookError(`You can't add events to "${cal.name}".`, 403);
    const body = { subject: title, start: s, end: e, isAllDay: !!allDay, ...(location ? { location: { displayName: String(location).slice(0, 200) } } : {}),
      ...(notes ? { body: { contentType: 'Text', content: String(notes).slice(0, 4000) } } : {}) };
    const made = await this._graph('POST', cal ? `/me/calendars/${encodeURIComponent(cal.id)}/events` : '/me/events', body, { Prefer: 'outlook.timezone="UTC"' });
    return slimEvent(made, cal?.name);
  }

  // ------------------------------------------------------------------ mail
  async mail({ query = '', unread = false, mailbox = '', folder = 'inbox', top = 10 } = {}) {
    const box = this._box(mailbox), n = Math.max(1, Math.min(25, Number(top) || 10));
    const select = 'id,subject,from,sender,receivedDateTime,bodyPreview,isRead,hasAttachments';
    const fold = ['inbox', 'sentitems', 'drafts', 'archive', 'deleteditems', 'junkemail'].includes(String(folder).toLowerCase()) ? String(folder).toLowerCase() : 'inbox';
    let path;
    const q = String(query || '').replace(/["\\]/g, ' ').trim().slice(0, 200);
    if (q) path = `${box}/messages?${new URLSearchParams({ $search: `"${q}"`, $select: select, $top: String(n) })}`;
    else path = `${box}/mailFolders/${fold}/messages?${new URLSearchParams({ $select: select, $top: String(n), $orderby: 'receivedDateTime desc', ...(unread ? { $filter: 'isRead eq false' } : {}) })}`;
    const j = await this._graph('GET', path);
    return { mailbox: box === '/me' ? 'your mailbox' : decodeURIComponent(box.slice(7)), messages: (j.value || []).map(slimMessage) };
  }
  async message(id, mailbox = '') {
    if (!/^[A-Za-z0-9_=+\-/]{10,400}$/.test(String(id || ''))) throw new OutlookError('That message id is not valid.', 400);
    const m = await this._graph('GET', `${this._box(mailbox)}/messages/${encodeURIComponent(id)}?$select=id,subject,from,sender,toRecipients,ccRecipients,receivedDateTime,body,hasAttachments,isRead`,
      null, { Prefer: 'outlook.body-content-type="text"' });
    return { ...slimMessage(m), to: (m.toRecipients || []).map(addr), cc: (m.ccRecipients || []).map(addr), body: plainText(m.body) };
  }
  async groups() {
    const j = await this._graph('GET', '/me/memberOf/microsoft.graph.group?$select=id,displayName,mail,groupTypes,mailEnabled&$top=100');
    return (j.value || []).filter((g) => g.mailEnabled).map((g) => ({ id: g.id, name: String(g.displayName || ''), mail: g.mail || '', kind: (g.groupTypes || []).includes('Unified') ? 'm365' : 'list' }));
  }
  async groupMail({ group, top = 10 } = {}) {
    const n = String(group || '').trim().toLowerCase();
    const list = await this.groups();
    const g = list.find((x) => x.name.toLowerCase() === n || x.mail.toLowerCase() === n) || list.find((x) => x.name.toLowerCase().includes(n) || x.mail.toLowerCase().startsWith(n));
    if (!g) throw new OutlookError(`You're not in a group called "${String(group).slice(0, 60)}". Your groups: ${list.map((x) => x.name).join(', ') || 'none'}.`, 404);
    if (g.kind === 'list') return { group: g.name, list: true, ...(await this.mail({ query: g.mail ? `to:${g.mail}` : g.name, top })) };
    const j = await this._graph('GET', `/groups/${encodeURIComponent(g.id)}/threads?$top=${Math.max(1, Math.min(25, Number(top) || 10))}&$select=id,topic,lastDeliveredDateTime,preview,uniqueSenders`);
    return { group: g.name, threads: (j.value || []).map((t) => ({ topic: String(t.topic || '').slice(0, 200), last: t.lastDeliveredDateTime || null,
      preview: String(t.preview || '').replace(/\s+/g, ' ').slice(0, 240), senders: (t.uniqueSenders || []).slice(0, 4).map(String) })) };
  }

  // ------------------------------------------------------------------ drafts and sending
  async _resolve(names) {
    const found = [], missing = [];
    for (const name of names) {
      let hit = null;
      try {
        const j = await this._graph('GET', `/me/people?$search=${encodeURIComponent(`"${name.replace(/"/g, '')}"`)}&$top=3&$select=displayName,scoredEmailAddresses`);
        const p = (j.value || []).find((x) => x.scoredEmailAddresses?.[0]?.address);
        if (p) hit = { name: p.displayName || name, address: String(p.scoredEmailAddresses[0].address).toLowerCase() };
      } catch (e) { if (e.status === 401) throw e; }
      if (hit) found.push(hit); else missing.push(name);
    }
    return { found, missing };
  }
  /** Make a draft held on the phone until Ben confirms. Recipients may be names: they are looked up and shown. */
  async draft({ to = [], cc = [], subject = '', body = '', replyTo = '' } = {}) {
    this._expire();
    const text = String(body || '').trim().slice(0, 20000);
    if (!text) throw new OutlookError('The email needs some text.', 400);
    // text = what was written; body = text + signature (what Ben sees on the draft and what is sent)
    const d = { id: randomId(9, this.crypto), created: this.now(), subject: String(subject || '').trim().slice(0, 250), text,
      body: withSignature(text, this.cfg.signature), to: [], cc: [], unresolved: [], replyTo: null };
    if (replyTo) {
      const m = await this.message(replyTo);
      d.replyTo = { id: m.id, subject: m.subject, from: m.from };
      d.to = [m.from]; d.subject = d.subject || (/^re:/i.test(m.subject) ? m.subject : `RE: ${m.subject}`);
    } else {
      // An unfinished draft (no recipient, an unknown name, no subject) is still shown, like an Outlook compose
      // window, so Ben can fill it in; send() refuses until it is complete.
      d.pending = { to: [], cc: [] };
      for (const [key, list] of [['to', to], ['cc', cc]]) {
        const { addresses, names } = splitRecipients(list);
        const { found, missing } = await this._resolve(names);
        d[key] = [...addresses.map((a) => ({ name: '', address: a })), ...found];
        d.pending[key] = missing;
      }
      d.unresolved = [...d.pending.to, ...d.pending.cc];
    }
    const home = (this.cfg.account?.username || '').split('@')[1]?.toLowerCase() || '';
    for (const r of [...d.to, ...d.cc]) r.external = !!home && !r.address.toLowerCase().endsWith('@' + home);
    this.drafts.set(d.id, d);
    return this._public(d);
  }
  /** Change a pending draft (Ben edited it on screen, or asked for edits). Returns the new draft; the old id stops working. */
  async revise(id, changes = {}) {
    const old = this._get(id);
    this.drafts.delete(id);
    if (old.replyTo) return this.draft({ replyTo: old.replyTo.id, subject: changes.subject ?? old.subject, body: changes.body ?? old.text });
    return this.draft({ to: changes.to ?? [...old.to.map((r) => r.address), ...(old.pending?.to || [])], cc: changes.cc ?? [...old.cc.map((r) => r.address), ...(old.pending?.cc || [])], subject: changes.subject ?? old.subject, body: changes.body ?? old.text });
  }
  discard(id) { return { discarded: this.drafts.delete(String(id || '')) }; }
  /** Send a draft Ben has confirmed (app.js calls this only after the SEND button or his own "send it"). */
  async send(id) {
    const d = this._get(id);
    const missing = draftMissing(d); if (missing) throw new OutlookError(`Not sent: ${missing}`, 400);
    this.drafts.delete(d.id); // never send the same draft twice
    if (d.replyTo) await this._graph('POST', `/me/messages/${encodeURIComponent(d.replyTo.id)}/reply`, { comment: d.body });
    else await this._graph('POST', '/me/sendMail', { message: this._message(d), saveToSentItems: true });
    return { sent: true, to: d.to.map((r) => r.address), subject: d.subject };
  }
  /** Save the draft into Outlook's Drafts folder instead of sending. */
  async saveToOutlook(id) {
    const d = this._get(id);
    if (d.unresolved.length) throw new OutlookError(`Not saved: ${draftMissing(d)}`, 400);
    if (d.replyTo) { const r = await this._graph('POST', `/me/messages/${encodeURIComponent(d.replyTo.id)}/createReply`, { comment: d.body }); this.drafts.delete(d.id); return { saved: true, id: r.id || null }; }
    const r = await this._graph('POST', '/me/messages', this._message(d));
    this.drafts.delete(d.id);
    return { saved: true, id: r.id || null };
  }
  _message(d) {
    const rec = (l) => l.map((r) => ({ emailAddress: { address: r.address, ...(r.name ? { name: r.name } : {}) } }));
    return { subject: d.subject, body: { contentType: 'Text', content: d.body }, toRecipients: rec(d.to), ccRecipients: rec(d.cc) };
  }
  _get(id) {
    this._expire();
    const d = this.drafts.get(String(id || ''));
    if (!d) throw new OutlookError('That draft has expired or was already sent. Ask me to draft it again.', 404);
    return d;
  }
  _expire() { const now = this.now(); for (const [k, d] of this.drafts) if (now - d.created > DRAFT_TTL) this.drafts.delete(k); }
  _public(d) { return { id: d.id, to: d.to, cc: d.cc, unresolved: d.unresolved, pending: d.pending || { to: [], cc: [] }, subject: d.subject, text: d.text, body: d.body, replyTo: d.replyTo, missing: draftMissing(d), expiresInMin: Math.round((DRAFT_TTL - (this.now() - d.created)) / 60000) }; }
}
