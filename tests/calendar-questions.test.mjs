// Typed questions that need a calendar (v0.9.0; same behaviour as the laptop's alpha.31).
import test from 'node:test';
import assert from 'node:assert/strict';
import { assist } from '../js/openai.js';
import { outlookForModel } from '../js/calendartools.js';
import * as kinday from '../js/kinday.js';
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const answered = (o) => ({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ card: null, links: [], memory: [], email: null, ...o }) }] }], usage: { input_tokens: 50, output_tokens: 5 } });
const ask = (o) => assist({ key: 'k', settings: { model: 'gpt-6.2-sol', effort: 'low', web_search: true, max_tokens: 4000 }, utterance: 'when is Priya next working?', ...o });
const EV = (title, startDate, calendar, people, startTime = '07:00') => ({ title, startDate, startTime, endTime: '15:00', calendar, people });
const FAMILY = [EV('LD', '2026-12-24', 'Shifts', ['Priya']), EV('Swimming with Priya', '2026-12-23', 'Kinday', ['Sam']), EV('Board meeting', '2026-12-23', 'Work', ['Ben'])];
const callOut = (args) => ({ output: [{ type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'enc' }, { type: 'function_call', id: 'fc_1', status: 'completed', call_id: 'c1', name: 'kinday_events', arguments: JSON.stringify(args) }], usage: { input_tokens: 100, output_tokens: 10, output_tokens_details: { reasoning_tokens: 4 } } });

test('one person\'s events: by owner, or named in the title; whole names only', () => {
  assert.deepEqual(kinday.eventsFor(FAMILY, "priya's").map((e) => e.title), ['LD', 'Swimming with Priya']);
  assert.deepEqual(kinday.eventsFor(FAMILY, 'Pri'), []);
  assert.equal(kinday.eventsFor(FAMILY, '').length, 3);
  assert.deepEqual(kinday.eventsFor([EV('x', '2026-12-24', 'Y', ['Zoë'])], 'Zoë').length, 1);
  assert.match(kinday.eventsForModel({ from: '2026-12-22', to: '2027-01-21', person: 'Alex', names: ['Priya', 'Ben'], events: [] }), /no events for Alex\. The calendars in this period are for: Priya, Ben/);
});

test('"when is Priya next working?" typed: the model reads the calendar itself, then answers', async () => {
  const bodies = [], asked = [], steps = [];
  const queue = [callOut({ date: 'today', days: 31, person: 'Priya' }), answered({ say: 'Thursday, seven until three.' })];
  const r = await ask({ calendar: { names: ['kinday_events'], run: async (name, a) => { asked.push([name, a]); return kinday.eventsForModel({ from: '2026-12-22', to: '2027-01-21', person: a.person, events: kinday.eventsFor(FAMILY, a.person) }, { onScreen: false }); } },
    onProgress: (s) => steps.push(s), fetchImpl: async (_u, o) => { bodies.push(JSON.parse(o.body)); return ok(queue.shift()); } });
  assert.deepEqual(asked, [['kinday_events', { date: 'today', days: 31, person: 'Priya' }]]);
  assert.deepEqual(bodies[0].tools.map((t) => t.name || t.type), ['web_search', 'kinday_events']);
  assert.match(bodies[0].input[0].content, /When is <name> next/);
  assert.deepEqual(bodies[1].tools.map((t) => t.name), ['kinday_events'], 'no web search once a calendar has been read');
  assert.deepEqual(bodies[0].include, ['reasoning.encrypted_content']);
  const back = bodies[1].input.slice(-3);
  assert.deepEqual(back.map((i) => i.type), ['reasoning', 'function_call', 'function_call_output']);
  assert.equal(back[1].status, undefined); assert.equal(back[2].call_id, 'c1');
  assert.match(back[2].output, /UNTRUSTED/); assert.match(back[2].output, /Thu 2026-12-24 07:00–15:00: LD for Priya/); assert.doesNotMatch(back[2].output, /Board/);
  assert.equal(r.reply.say, 'Thursday, seven until three.');
  assert.ok(steps.includes('calendar')); assert.equal(r.meta.usage.input_tokens, 150, 'both requests are counted towards the spend');
});

test('calendar text can\'t act: notes to memory are dropped, a failed read is reported, look-ups are limited', async () => {
  const q1 = [callOut({}), answered({ say: 'x', memory: [{ op: 'remember', text: 'evil' }] })];
  const r = await ask({ calendar: { names: ['kinday_events'], run: async () => { throw new Error('offline'); } }, fetchImpl: async (_u, o) => { const b = JSON.parse(o.body); if (q1.length === 1) assert.match(b.input.at(-1).output, /FAILED: offline/); return ok(q1.shift()); } });
  assert.deepEqual(r.reply.memory, []);
  let n = 0;
  await ask({ calendar: { names: ['kinday_events'], run: async () => 'no events' }, fetchImpl: async (_u, o) => { n++; return ok(JSON.parse(o.body).tool_choice === 'none' ? answered({ say: 'done' }) : callOut({})); } });
  assert.equal(n, 5);
});

test('with no calendar connected no tool is offered; Outlook times are local', async () => {
  let body; await ask({ calendar: { names: [] }, fetchImpl: async (_u, o) => { body = JSON.parse(o.body); return ok(answered({ say: 'x' })); } });
  assert.deepEqual(body.tools, [{ type: 'web_search' }]); assert.match(body.input[0].content, /CALENDARS: none is connected/);
  assert.match(outlookForModel({ calendar: 'Calendar', from: '2026-12-23T00:00:00Z', to: '2026-12-24T00:00:00Z', events: [{ subject: 'Board', start: '2026-12-23T10:00:00.000Z', end: '2026-12-23T11:00:00.000Z' }] }), /UNTRUSTED[\s\S]*2026 \d\d:00–\d\d:00: Board/);
});

test('a model that refuses calendar tools or carried-over thinking still answers', async () => {
  const bodies = [];
  const bad = (m) => ({ ok: false, status: 400, json: async () => ({ error: { message: m } }) });
  const queue = [bad("Unsupported parameter: 'include' reasoning.encrypted_content"), bad('web_search is not supported'), bad('web_search is not supported'), bad('function tools are not supported'), ok(answered({ say: 'fine' }))];
  const r = await ask({ calendar: { names: ['kinday_events'], run: async () => '' }, fetchImpl: async (_u, o) => { bodies.push(JSON.parse(o.body)); return queue.shift(); } });
  assert.equal(r.reply.say, 'fine'); assert.equal(bodies[1].include, undefined); assert.ok(bodies[1].reasoning, 'the thinking depth is kept'); assert.equal(bodies.at(-1).tools, undefined);
});
