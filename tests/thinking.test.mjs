// v0.8.1: thinking depth and the live thinking label (same rules as the laptop's alpha.29).
import test from 'node:test';
import assert from 'node:assert/strict';
import { assist, readStream, depthFor, effortFor, thoughtHead, VOICE_TOOLS } from '../js/openai.js';

const answer = { output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ say: 'ok', card: null, links: [], memory: [], email: null }), annotations: [] }] }], usage: {} };
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const err = (status, message) => ({ ok: false, status, json: async () => ({ error: { message } }) });
const S = { model: 'gpt-6.2-sol', effort: 'low', web_search: false, max_tokens: 4000 };

test('depth from words, effort per depth', () => {
  assert.equal(depthFor('think hard about my pension options'), 'deep');
  assert.equal(depthFor('quick, how tall is Ben Nevis'), 'quick');
  assert.equal(depthFor('how tall is Ben Nevis'), 'standard');
  assert.equal(effortFor('low', 'deep'), 'high'); assert.equal(effortFor('high', 'quick'), 'low'); assert.equal(effortFor('medium', 'standard'), 'medium');
});
test('deep asks for high effort, room to think and reasoning summaries; a refused summary is dropped alone', async () => {
  const bodies = []; const q = [err(400, "Unsupported parameter: 'reasoning.summary'"), ok(answer)];
  const r = await assist({ key: 'k', settings: S, utterance: 'x', depth: 'deep', fetchImpl: async (_u, o) => { bodies.push(JSON.parse(o.body)); return q.shift(); } });
  assert.deepEqual(bodies[0].reasoning, { effort: 'high', summary: 'auto' });
  assert.equal(bodies[0].max_output_tokens, 16000);
  assert.deepEqual(bodies[1].reasoning, { effort: 'high' });
  assert.equal(r.meta.depth, 'deep');
});
test('the stream passes on thinking summaries and searches', async () => {
  const ev = [{ type: 'response.reasoning_summary_text.delta', delta: '**Checking prices** now' },
    { type: 'response.output_item.done', item: { type: 'web_search_call', action: { query: 'petrol price UK' } } },
    { type: 'response.completed', response: { output: [] } }];
  const bytes = new TextEncoder().encode(ev.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')); let sent = false;
  const steps = [];
  await readStream({ body: { getReader: () => ({ read: async () => (sent ? { done: true } : (sent = true, { value: bytes, done: false })) }) } }, (s, x) => steps.push([s, x]));
  assert.ok(steps.some(([s, x]) => s === 'thinking' && /Checking prices/.test(x?.thought)));
  assert.ok(steps.some(([s, x]) => s === 'searching' && x?.query === 'petrol price UK'));
});
test('label under the core: latest heading, upper case, short', () => {
  assert.equal(thoughtHead('**Reading the question**\n\nx\n\n**Comparing tariffs**\n\ny'), 'COMPARING TARIFFS');
  assert.equal(thoughtHead('Looking at the data. Then more'), 'LOOKING AT THE DATA');
  assert.ok(thoughtHead('**' + 'very long heading words '.repeat(4) + '**').length <= 34);
  assert.deepEqual(VOICE_TOOLS.find((t) => t.name === 'deep_think').parameters.properties.depth.enum, ['quick', 'standard', 'deep']);
});
