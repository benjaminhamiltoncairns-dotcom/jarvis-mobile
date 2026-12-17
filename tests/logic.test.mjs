import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, clean } from '../js/commands.js';
import { Store, capState, noteProblem } from '../js/store.js';
import { seal, open, Vault, validPin, looksLikeKey, lockoutSeconds } from '../js/vault.js';
import { cleanReply, parseResponse, partialCard, readStream, assist, sessionConfig, characterSection, VOICE_TOOLS } from '../js/openai.js';
import { reasoningCost, voiceCost } from '../js/catalog.js';
import { buildIcs } from '../js/ics.js';

class Mem { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } key(i) { return [...this.m.keys()][i] ?? null; } get length() { return this.m.size; } }
const FAKE_KEY = 'sk-' + 'test'.repeat(8); // not a real key
const NOW = new Date(2026, 11, 17, 18, 0, 0);

test('local commands: maths, timers, reminders, memory, spend', () => {
  assert.equal(clean('Hey Jarvis, what is 12 times 7?'), 'what is 12 times 7');
  assert.deepEqual(parse('what is 12 times 7'), { type: 'calc', text: '12 times 7 is 84.', result: 84 });
  assert.equal(parse('5 miles in km').text, '5 miles is 8.05 kilometres.');
  const t = parse('set a timer for 10 minutes', NOW); assert.equal(t.type, 'remind'); assert.equal(new Date(t.due) - NOW, 600000);
  const r = parse('remind me to call mum at 6', new Date(2026, 11, 17, 15, 0)); assert.equal(r.text, 'to call mum'); assert.equal(new Date(r.due).getHours(), 18);
  assert.equal(parse('what are my reminders').type, 'reminders');
  assert.deepEqual(parse('Remember that I prefer Celsius'), { type: 'remember', note: 'I prefer Celsius' });
  assert.equal(parse('forget celsius').type, 'forget');
  assert.equal(parse('how much have I spent').type, 'spend');
  assert.deepEqual(parse('set a daily limit of 2 dollars'), { type: 'spend_cap', per: 'daily', value: 2 });
  assert.equal(parse('clear the chat').type, 'clear_chat');
  assert.equal(parse('who won the 1966 world cup'), null); // goes to the AI
});

test('store: settings coercion, notes guard, reminders, spend caps, wipe', () => {
  let t = NOW; const s = new Store(new Mem(), () => t);
  assert.equal(s.settings.model, 'gpt-6.2-sol');
  s.setSettings({ cap_daily: '2', web_search: 'false', bogus: 1, cap_monthly: -5 });
  assert.equal(s.settings.cap_daily, 2); assert.equal(s.settings.web_search, false); assert.equal(s.settings.cap_monthly, 20);
  assert.throws(() => s.remember('my password is hunter2'), /password/);
  assert.equal(s.remember('Ben likes tea').saved, true); assert.equal(s.remember('ben likes tea').duplicate, true);
  assert.deepEqual(s.forget('tea'), ['Ben likes tea']);
  s.addReminder({ text: 'to call mum', due: new Date(NOW.getTime() + 60000).toISOString(), lead: 0 });
  assert.equal(s.takeDue().length, 0); t = new Date(NOW.getTime() + 61000); assert.equal(s.takeDue().length, 1); assert.equal(s.reminders.length, 0);
  s.addSpend(1.7); assert.equal(s.cap().level, 'warn'); s.addSpend(0.5); assert.equal(s.cap().level, 'over');
  assert.deepEqual(capState({ today: 0, month: 0 }, {}), { level: 'ok', per: null });
  assert.equal(noteProblem('card 4111 1111 1111 1111'), 'looks like a card or account number');
  s.wipe(); assert.equal(s.s.length, 0);
});

test('vault: key sealed with a PIN, wrong PIN rejected, lockout grows', async () => {
  assert.ok(looksLikeKey(FAKE_KEY)); assert.ok(!looksLikeKey('hello')); assert.ok(validPin('1234')); assert.ok(!validPin('12a4'));
  const blob = await seal(FAKE_KEY, '2468');
  assert.ok(!JSON.stringify(blob).includes(FAKE_KEY));
  assert.equal(await open(blob, '2468'), FAKE_KEY);
  await assert.rejects(open(blob, '1111'), /Wrong PIN/);
  assert.equal(lockoutSeconds(4), 0); assert.equal(lockoutSeconds(5), 30); assert.equal(lockoutSeconds(7), 120);
  let clock = 0; const mem = new Mem(), v = new Vault(mem, globalThis.crypto, () => clock);
  await v.save(FAKE_KEY, '2468'); v.lock(); assert.equal(v.unlocked, false);
  for (let i = 0; i < 5; i++) await assert.rejects(v.unlock('0000'));
  await assert.rejects(v.unlock('2468'), /Too many/);
  clock += 31000; assert.equal(await v.unlock('2468'), true); assert.equal(v.key, FAKE_KEY);
  assert.ok(![...mem.m.values()].some((x) => x.includes(FAKE_KEY)), 'key never stored in plain text');
});

test('openai: parse, clean (links only from citations), partial card', () => {
  const data = { output: [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', text: '{"say":"Hi"}', annotations: [{ type: 'url_citation', url: 'https://bbc.co.uk/x', title: 'BBC' }] }] }] };
  const p = parseResponse(data); assert.equal(p.searches, 1); assert.equal(p.sources.length, 1);
  const r = cleanReply({ say: 'Hi', card: { title: 'T', body: 'B' }, links: [{ title: 'Evil', url: 'https://evil.example' }, { title: 'BBC', url: 'https://bbc.co.uk/x' }], memory: [{ op: 'remember', text: 'x' }, { op: 'hack', text: 'y' }] }, p.sources);
  assert.deepEqual(r.links, [{ title: 'BBC', url: 'https://bbc.co.uk/x' }]); assert.equal(r.memory.length, 1);
  assert.deepEqual(partialCard('{"say":"x","card":{"title":"Weather","body":"Sunny and'), { title: 'Weather', body: 'Sunny and' });
  assert.equal(partialCard('{"card": null'), null);
  assert.match(characterSection({ persona: 'P', memory: '- a' }), /PERSONA \(written by Ben\):\nP/);
});

const sse = (events) => new Response(new ReadableStream({ start(c) { for (const e of events) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`)); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });

test('assist: streams, falls back when a model rejects effort, prices the call', async () => {
  const calls = [];
  const final = { output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ say: 'Paris.', card: null, links: [], memory: [] }) }] }], usage: { input_tokens: 1000, output_tokens: 100 } };
  const fetchImpl = async (url, o) => {
    const body = JSON.parse(o.body); calls.push(body);
    assert.equal(url, 'https://api.openai.com/v1/responses'); assert.equal(o.headers.Authorization, `Bearer ${FAKE_KEY}`);
    if (body.reasoning) return new Response(JSON.stringify({ error: { message: 'reasoning.effort is not supported' } }), { status: 400 });
    return sse([{ type: 'response.created' }, { type: 'response.output_text.delta', delta: '{"say":"Paris."' }, { type: 'response.completed', response: final }]);
  };
  const steps = [];
  const s = { model: 'gpt-6.2-sol', effort: 'low', web_search: true, max_tokens: 4000, memory_mode: 'auto' };
  const { reply, meta } = await assist({ key: FAKE_KEY, settings: s, persona: 'P', memory: '', history: [], utterance: 'capital of France', onProgress: (st) => steps.push(st), fetchImpl });
  assert.equal(reply.say, 'Paris.'); assert.equal(calls.length, 2); assert.equal(calls[1].reasoning, undefined); assert.equal(calls[1].store, false);
  assert.ok(steps.includes('thinking') && steps.includes('writing'));
  assert.equal(reasoningCost('gpt-6.2-sol', meta.usage), (1000 * 2 + 100 * 10) / 1e6);
  await assert.rejects(assist({ key: '', settings: s, utterance: 'x', fetchImpl }), /locked/);
});

test('voice session config, voice cost and calendar file', () => {
  const cfg = sessionConfig({ voice_model: 'gpt-realtime-2.1-mini', voice_name: 'cedar', memory_mode: 'auto' }, { persona: 'P', voice: 'V', memory: '' }, NOW);
  assert.equal(cfg.model, 'gpt-realtime-2.1-mini'); assert.equal(cfg.audio.output.voice, 'cedar'); assert.equal(cfg.tools, VOICE_TOOLS); assert.match(cfg.instructions, /VOICE AND MANNER:\nV/);
  assert.ok(voiceCost('gpt-realtime-2.1-mini', { input_tokens: 100, output_tokens: 100 }) > 0);
  const ics = buildIcs({ id: 'abc', text: 'call mum, then tea', due: '2026-12-17T18:00:00.000Z', lead: 5 }, NOW);
  assert.match(ics, /DTSTART:20261217T180000Z/); assert.match(ics, /TRIGGER:-PT5M/); assert.match(ics, /SUMMARY:Call mum\\, then tea/); assert.ok(ics.includes('\r\n'));
});

test('laptop files: sorted into persona, voice, memory and background; secrets never kept', async () => {
  const { sortFiles, memoryFile, stripComments, holdsSecret } = await import('../js/laptop.js');
  const got = sortFiles([
    { name: 'persona.txt', text: '# comment\r\nYou are JARVIS.\r\n' },
    { name: 'voice.txt', text: 'Calm and measured.' },
    { name: 'memory.txt', text: '# header\n- Ben likes tea\n* PIN is 1234\n- card 4111 1111 1111 1111' },
    { name: 'family.txt', text: 'Alex is Ben\'s brother.' },
    { name: 'Jarvis OpenAI Key.txt', text: FAKE_KEY },
    { name: 'notes.txt', text: 'my password: hunter2' },
    { name: 'README - what these files are.txt', text: 'x' },
    { name: 'photo.jpg', text: '' },
  ]);
  assert.equal(got.persona, 'You are JARVIS.');
  assert.equal(got.voice, 'Calm and measured.');
  assert.deepEqual(got.notes, ['Ben likes tea']);
  assert.deepEqual(got.refs, [{ name: 'family.txt', text: "Alex is Ben's brother." }]);
  assert.deepEqual(got.skipped.map((x) => x.name), ['Jarvis OpenAI Key.txt', 'notes.txt', 'README - what these files are.txt', 'photo.jpg']);
  assert.equal(holdsSecret('Never ask Ben for a password.'), false); // talking about passwords is fine
  assert.equal(stripComments('#a\nb', 10), 'b');
  assert.equal(memoryFile([{ text: 'Ben likes tea' }]), '# JARVIS MEMORY: notes about Ben, one per line. Edit or delete lines freely.\r\n- Ben likes tea\r\n');

  const s = new Store(new Mem(), () => NOW);
  s.remember('Ben likes tea');
  assert.equal(s.mergeNotes(['Ben likes tea', 'Ben lives in London']), 1);
  s.setRefs(got.refs); s.setRefs([{ name: 'FAMILY.txt', text: 'updated' }]);
  assert.equal(s.refs.length, 1); assert.equal(s.refsText(), '[FAMILY.txt]\nupdated');
  const prompt = characterSection({ persona: 'p', memory: '', refs: s.refsText() });
  assert.match(prompt, /BACKGROUND FROM BEN'S FILES[\s\S]*updated/);
  assert.match(sessionConfig({ voice_model: 'v', voice_name: 'cedar', memory_mode: 'auto' }, { refs: s.refsText() }).instructions, /updated/);
});

test('music: "play <song>" parsing, YouTube links only from citations', async () => {
  const { parsePlay, youtubeId, youtubeSearchUrl, pickVideo, findVideo } = await import('../js/music.js');
  assert.deepEqual(parse('Hey Jarvis, play Mr Brightside by The Killers'), { type: 'play', query: 'mr brightside by the killers' });
  assert.deepEqual(parse('put on some jazz please'), { type: 'play', query: 'jazz' });
  assert.deepEqual(parse('play the song called yellow on youtube'), { type: 'play', query: 'yellow' });
  assert.equal(parsePlay('play'), null); assert.equal(parsePlay('play some music'), null);
  assert.equal(youtubeSearchUrl('mr brightside'), 'https://www.youtube.com/results?search_query=mr%20brightside');
  assert.equal(youtubeId('https://www.youtube.com/watch?v=gGdGFtwCNBE&t=3'), 'gGdGFtwCNBE');
  assert.equal(youtubeId('https://youtu.be/gGdGFtwCNBE'), 'gGdGFtwCNBE');
  assert.equal(youtubeId('https://evil.example/watch?v=gGdGFtwCNBE'), null);
  assert.equal(youtubeId('https://www.youtube.com/watch?v=short'), null);
  const cited = (url, text = '') => ({ output: [{ type: 'message', content: [{ type: 'output_text', text, annotations: url ? [{ type: 'url_citation', url, title: 'Song - YouTube' }] : [] }] }] });
  assert.deepEqual(pickVideo(cited('https://m.youtube.com/watch?v=gGdGFtwCNBE')), { url: 'https://www.youtube.com/watch?v=gGdGFtwCNBE', title: 'Song' });
  assert.equal(pickVideo(cited(null, 'https://www.youtube.com/watch?v=gGdGFtwCNBE')), null); // uncited link in the text: ignored
  const calls = [];
  const fake = async (url, opts) => { const b = JSON.parse(opts.body); calls.push(b); return { ok: calls.length > 1, status: calls.length > 1 ? 200 : 400, json: async () => (calls.length > 1 ? cited('https://youtu.be/gGdGFtwCNBE') : { error: { message: 'filters not supported' } }) }; };
  const r = await findVideo({ key: FAKE_KEY, model: 'gpt-6.2-sol', query: 'mr brightside', fetchImpl: fake });
  assert.equal(r.video.url, 'https://www.youtube.com/watch?v=gGdGFtwCNBE');
  assert.deepEqual(calls[0].tools[0].filters, { allowed_domains: ['youtube.com'] }); assert.equal(calls[1].tools[0].filters, undefined);
  assert.ok(VOICE_TOOLS.some((t) => t.name === 'play_music'));
});

test('core and pictures: laptop-style orb geometry, pulse with the voice, clean image data only', async () => {
  const { spherePoints, plexusLinks, icosahedron, pulseFor, COLOURS } = await import('../js/core.js');
  const { imageUrl } = await import('../js/images.js');
  const pts = spherePoints(300, () => 0.5); assert.equal(pts.length, 300);
  assert.ok(pts.every((p) => Math.abs(Math.hypot(...p) - 1) < 1e-9));
  const links = plexusLinks(pts, 0.075); assert.ok(links.length / 2 > 300 && links.length / 2 <= 900);
  assert.equal(icosahedron(0.55).e.length / 2, 30);
  assert.deepEqual(Object.keys(COLOURS), ['idle', 'listening', 'thinking', 'speaking', 'error']);
  assert.equal(pulseFor('idle', 0, 1), 1);
  assert.ok(pulseFor('speaking', 0.8, 1) > pulseFor('speaking', 0.1, 1)); // louder voice, bigger pulse
  assert.ok(pulseFor('listening', 0, 0.3) !== 1); // no audio level: gentle breathing instead
  assert.match(imageUrl('A'.repeat(60) + '=='), /^data:image\/png;base64,A+==$/);
  assert.equal(imageUrl('"><script>'), null); assert.equal(imageUrl(''), null);
  assert.deepEqual(parse('show me a picture of a red panda'), { type: 'image', description: 'a red panda' });
  assert.deepEqual(parse('close the panels'), { type: 'close_panels' });
  assert.ok(['show_image', 'close_panels'].every((n) => VOICE_TOOLS.some((t) => t.name === n)));
});

test('search: "search for …" opens a results panel built only from cited https pages', async () => {
  const { parseSearch, cleanResults } = await import('../js/search.js');
  assert.deepEqual(parse('search for electric cars under 30k'), { type: 'search', query: 'electric cars under 30k' });
  assert.deepEqual(parse('Jarvis, google best pubs in leeds'), { type: 'search', query: 'best pubs in leeds' });
  assert.deepEqual(parseSearch('search the web for leeds weather'), { type: 'search', query: 'leeds weather' });
  assert.equal(parse('what is the capital of France'), null); // questions still get a spoken answer
  assert.deepEqual(cleanResults([{ url: 'https://www.bbc.co.uk/news?utm_source=x#top', title: 'BBC' }, { url: 'https://www.bbc.co.uk/news', title: 'dup' },
    { url: 'http://plain.example/', title: 'x' }, { url: 'javascript:alert(1)', title: 'y' }]), [{ url: 'https://www.bbc.co.uk/news', title: 'BBC', host: 'bbc.co.uk' }]);
  assert.ok(VOICE_TOOLS.some((t) => t.name === 'show_search_results'));
});
