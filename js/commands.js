// Things JARVIS answers on the phone without calling OpenAI (no cost, work offline). Anything else goes to the AI.
// Pure module (no DOM), tested. Wording follows the desktop JARVIS so the same phrases work on both.
import { parseCalc } from './calc.js';
import { parseReminder, parseTimer, parseReminderCommand } from './reminders.js';
import { parsePlay } from './music.js';
import { parseSearch } from './search.js';
import { parseOutlook } from './outlook.js';
import { parseKinday } from './kinday.js';

export function clean(text) {
  let t = String(text || '').toLowerCase().trim();
  t = t.replace(/[“”"!?]/g, '').replace(/[.,;:]+$/g, '').replace(/\s+/g, ' ');
  t = t.replace(/^(hey |ok |okay )?jarvis[,\s]*/, '');
  t = t.replace(/^(please |can you |could you |would you |will you |i want to |i'd like to |let's |lets )+/, '');
  t = t.replace(/\s+(please|for me|thanks|thank you)$/g, '');
  return t.trim();
}

export const HELP = [
  'Ask anything: JARVIS searches the web when it needs to.',
  'Talk: tap the core for live voice, tap it again to hang up. The keyboard button lets you type.',
  'MATHS: "15% of 240", "12 times 7", "5 miles in km" (offline, free).',
  'TIMERS: "set a timer for 10 minutes".',
  'REMINDERS: "remind me to call mum at 6", "what are my reminders", "cancel the mum reminder".',
  'MEMORY: "remember that I …", "what do you remember about me", "forget …".',
  'PICTURES: "show me a picture of a red panda" (AI-generated, about a cent). "Close the panels" tidies up.',
  'SEARCH: "search for electric cars under 30k" opens a panel of web results to tap.',
  'MUSIC: "play Mr Brightside", "put on some jazz" (opens it on YouTube).',
  'CALENDAR (Kinday): "what\'s on my calendar", "what\'s on tomorrow", "what\'s on my calendar on Friday"; live voice can add events.',
  'OUTLOOK: "what\'s on my work calendar tomorrow", "what meetings do I have", "what\'s my next meeting", "check my email", "search my email for invoices", "emails from Sarah", "read email 2", "what groups am I in".',
  'EMAIL: say or type "draft an email to Tom about …": it opens like an Outlook draft (To, Subject, text, signature). Tap EDIT to change it, then SEND or say "send it". "Show me the draft" brings it back. Set it up in Settings › OUTLOOK.',
  'NOTES: "take notes", then just talk: JARVIS stays silent and writes it down. "Stop notes" (or tap the core) saves it, sums it up and can draft an email of it to you. "Show my notes" lists them. Keep the screen on: iPhone stops the mic when it locks.',
  'SPEND: "how much have I spent", "set a daily limit of 2 dollars".',
  '"Clear the chat" starts a fresh conversation. "Lock" locks JARVIS.',
];

/** A local command, or null to send it to the AI. Pure; tested. */
export function parse(raw, now = new Date()) {
  const t = clean(raw);
  if (!t) return null;
  if (/^(help|what can you do|commands|show (me )?(the )?commands)$/.test(t)) return { type: 'help' };
  if (/^(?:start )?(?:take|taking) (?:some )?notes$|^(?:start )?note[- ]taking(?: mode)?$/.test(t)) return { type: 'notes_start' };
  if (/^(?:stop|end|finish)(?: taking)?(?: the| my)? notes$|^end of(?: my)? notes$|^notes off$/.test(t)) return { type: 'notes_stop' };
  if (/^(?:show|list|open|read) (?:me )?(?:my |the )?(?:saved |dictated )?notes$|^my notes$/.test(t)) return { type: 'notes_list' };
  if (/^(stop|be quiet|shut up|hang up|end (the )?call|goodbye|bye)$/.test(t)) return { type: 'stop' };
  if (/^(clear|reset|new) (the )?(chat|conversation)$|^start (a )?new (chat|conversation)$/.test(t)) return { type: 'clear_chat' };
  if (/^lock( jarvis| the app)?$/.test(t)) return { type: 'lock' };
  { const o = parseOutlook(t); if (o) return o; } // work Outlook: calendar, mail, sending a draft Ben has seen
  { const k = parseKinday(t); if (k) return k; } // "what's on my calendar tomorrow" (Kinday)
  { const c = parseCalc(t); if (c) return c; }
  { const r = parseTimer(t, now) || parseReminder(t, now) || parseReminderCommand(t); if (r) return r; }
  if (/^what do you (?:remember|know)(?: about me)?$|^what(?:'s| is) in your memory$|^show (?:me )?your (?:notes|memory)(?: about me)?$/.test(t)) return { type: 'recall' };
  let m = t.match(/^(?:remember|note|make a note) (?:that |this: )?(.{3,240})$/);
  if (m && !/^(?:me|it)$/.test(m[1])) { const i = String(raw).toLowerCase().indexOf(m[1]); return { type: 'remember', note: i >= 0 ? String(raw).trim().slice(i, i + m[1].length) : m[1] }; }
  m = t.match(/^forget (?:that |about |the note about |what i said about )?(.{3,120})$/);
  if (m && !/^(?:it|that|about it|this)$/.test(m[1])) return { type: 'forget', about: m[1] };
  { const p = parsePlay(t) || parseSearch(t); if (p) return p; }
  let im = t.match(/^(?:show me|draw|create|make|generate|give me)(?: me)? (?:an? |the )?(?:image|picture|photo|drawing|illustration) of (.{2,200})$/);
  if (im) return { type: 'image', description: im[1] };
  if (/^(?:close|hide|clear) (?:the |all )?(?:panels?|cards?|windows?|overlays?)$|^close (?:it|that|this)$/.test(t)) return { type: 'close_panels' };
  if (/^how much (?:have i|did i|i've) spen[dt]|^(?:what(?:'s| is) )?my (?:ai )?spend|^spend(?:ing)?(?: so far| this month| today)?$/.test(t)) return { type: 'spend' };
  m = t.match(/^(?:set |put )?(?:a |the |my )?(daily|monthly|month|day) (?:spend(?:ing)? |ai |cost |budget )?(?:limit|cap|budget) (?:to |of |at )?\$?(\d+(?:\.\d+)?)(?: dollars?| bucks)?$/);
  if (m) return { type: 'spend_cap', per: /day|daily/.test(m[1]) ? 'daily' : 'monthly', value: Number(m[2]) };
  if (/^(?:turn off|remove|clear) (?:the |my )?(?:spend(?:ing)? )?(?:limits?|caps?)$/.test(t)) return { type: 'spend_cap', per: 'both', value: 0 };
  return null;
}
