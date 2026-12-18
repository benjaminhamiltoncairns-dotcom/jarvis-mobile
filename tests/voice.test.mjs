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
