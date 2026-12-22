import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveVoice } from '../js/voice.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
function rig(onTool) {
  const sent = [];
  const v = new LiveVoice({ onTool });
  v.connected = true; v.dc = { readyState: 'open', send: (m) => sent.push(JSON.parse(m)) };
  const creates = () => sent.filter((e) => e.type === 'response.create').length;
  return { v, sent, creates };
}
const call = (id, name) => ({ type: 'response.function_call_arguments.done', call_id: id, name, arguments: '{}' });

test('two calendar tools in one turn get ONE reply, after both results are in', async () => {
  const wait = {}; const done = (n) => wait[n]('ok ' + n);
  const { v, sent, creates } = rig((name) => new Promise((r) => { wait[name] = r; }));
  v._event({ type: 'response.created' });
  v._event(call('c1', 'kinday_events')); v._event(call('c2', 'outlook_calendar'));
  v._event({ type: 'response.done', response: {} });
  done('kinday_events'); await tick();
  assert.equal(creates(), 0, 'no reply while Outlook is still loading');
  done('outlook_calendar'); await tick();
  assert.equal(creates(), 1);
  assert.equal(sent.filter((e) => e.item?.type === 'function_call_output').length, 2);
  v._event({ type: 'response.created' }); v._event({ type: 'response.done', response: {} });
  assert.equal(creates(), 1, 'no second reply');
});

test('a tool that finishes before the next call arrives still waits for it', async () => {
  const { v, creates } = rig(async (name) => `ok ${name}`);
  v._event({ type: 'response.created' });
  v._event(call('c1', 'calculate')); await tick();
  v._event(call('c2', 'kinday_events'));
  v._event({ type: 'response.done', response: {} });
  await tick();
  assert.equal(creates(), 1);
  v._event({ type: 'response.created' }); v._event({ type: 'response.done', response: {} });
  assert.equal(creates(), 1);
});

test('one tool: one reply; the same call id is never run twice', async () => {
  let runs = 0;
  const { v, creates } = rig(async () => { runs++; return 'ok'; });
  v._event({ type: 'response.created' });
  v._event(call('c1', 'kinday_events')); v._event(call('c1', 'kinday_events'));
  v._event({ type: 'response.done', response: {} }); await tick();
  assert.equal(runs, 1); assert.equal(creates(), 1);
});

const out = (id) => ({ type: 'conversation.item.added', item: { type: 'function_call_output', call_id: id } });
const speak = (v) => { v._event({ type: 'input_audio_buffer.speech_started' }); v._event({ type: 'input_audio_buffer.speech_stopped' }); };
const reply = (v) => { v._event({ type: 'response.created' }); v._event({ type: 'response.done', response: {} }); };

test('Ben speaks while a calendar is loading: OpenAI answers his turn, JARVIS does not ask for a second answer', async () => {
  const wait = {};
  const { v, creates } = rig((name) => new Promise((r) => { wait[name] = r; }));
  v._event({ type: 'response.created' }); v._event(call('c1', 'kinday_events')); v._event({ type: 'response.done', response: {} });
  v._event({ type: 'input_audio_buffer.speech_started' });
  wait.kinday_events('ok'); await tick(); v._event(out('c1'));
  assert.equal(creates(), 0, 'not while he is speaking');
  v._event({ type: 'input_audio_buffer.speech_stopped' });
  reply(v); // OpenAI's own reply to his turn, which has seen the result
  assert.equal(creates(), 0, 'no second answer');
  v._teardown();
});

test('a result the running reply had not seen still gets an answer', async () => {
  const wait = {};
  const { v, creates } = rig((name) => new Promise((r) => { wait[name] = r; }));
  v._event({ type: 'response.created' }); v._event(call('c1', 'kinday_events')); v._event({ type: 'response.done', response: {} });
  speak(v); v._event({ type: 'response.created' }); // replying to him before the calendar arrives
  wait.kinday_events('ok'); await tick(); v._event(out('c1'));
  assert.equal(creates(), 0);
  v._event({ type: 'response.done', response: {} });
  assert.equal(creates(), 1); reply(v); assert.equal(creates(), 1);
  v._teardown();
});

test('a noise that gets no reply from OpenAI does not leave the result unanswered', async () => {
  const { v, creates } = rig(async () => 'ok'); v.turnWaitMs = 5;
  v._event({ type: 'response.created' }); v._event(call('c1', 'kinday_events'));
  v._event({ type: 'input_audio_buffer.speech_started' }); v._event({ type: 'response.done', response: {} }); await tick();
  assert.equal(creates(), 0);
  v._event({ type: 'input_audio_buffer.speech_stopped' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(creates(), 1); v._teardown();
});

test('asked while OpenAI was already replying: asks once more afterwards, only if the reply missed the result', async () => {
  const refused = { type: 'error', error: { message: 'Conversation already has an active response in progress' } };
  for (const seen of [false, true]) {
    const { v, creates } = rig(async () => 'ok');
    v._event({ type: 'response.created' }); v._event(call('c1', 'kinday_events')); v._event({ type: 'response.done', response: {} }); await tick();
    assert.equal(creates(), 1);
    if (seen) v._event(out('c1'));
    v._event({ type: 'response.created' }); // OpenAI's own, not ours
    v._event(refused); v._event({ type: 'response.done', response: {} });
    assert.equal(creates(), seen ? 1 : 2);
    v._teardown();
  }
});

test('typed text gets one reply', () => {
  const { v, creates } = rig(async () => 'ok');
  v.sendText('hello'); assert.equal(creates(), 1); reply(v); assert.equal(creates(), 1);
});
