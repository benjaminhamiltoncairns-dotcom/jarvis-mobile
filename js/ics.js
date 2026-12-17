// "Add to Calendar" for reminders: a web app can't ring when it is closed, so each reminder can also be saved to the
// iPhone's own calendar with an alert at the right time. Pure; tested.

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** iCalendar text for one reminder {id, text, due, lead}. */
export function buildIcs(r, now = new Date()) {
  const start = new Date(r.due), end = new Date(start.getTime() + 5 * 60000), lead = Math.max(0, Math.round(r.lead || 0));
  const title = r.text.charAt(0).toUpperCase() + r.text.slice(1);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//JARVIS Lite//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:jarvis-${r.id}@jarvis-lite`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(title)}`, 'DESCRIPTION:Set by JARVIS', 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`,
    `TRIGGER:-PT${lead}M`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
