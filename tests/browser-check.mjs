// End-to-end check in a real browser at iPhone size, with OpenAI mocked (no key, no cost): setup with a PIN,
// the JARVIS core drawing, no transcript, offline maths, a streamed AI answer as a panel, a picture, a timer that
// fires, music, settings, lock and unlock, offline cache.
// Runs WebKit (Safari's engine) when installed, and Chromium. Usage: node tests/browser-check.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const f = p.endsWith('/') ? path.join(p, 'index.html') : p;
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${server.address().port}/`;
const FAKE_KEY = 'sk-' + 'test'.repeat(8); // not a real key
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='; // 1x1 picture

const answer = { say: 'Paris, sir. Lovely in the spring.', card: { title: 'Capital of France', body: 'Paris is the capital.\n- Population about 2.1 million\n- On the Seine' }, links: [], memory: [] };
const sse = [{ type: 'response.created' }, { type: 'response.web_search_call.in_progress' },
  { type: 'response.output_text.delta', delta: JSON.stringify(answer).slice(0, 60) },
  { type: 'response.completed', response: { output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }], usage: { input_tokens: 2000, output_tokens: 300 } } }]
  .map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');

async function run(name, browserType, ctxOpts, { sw = true } = {}) {
  let browser;
  try { browser = await browserType.launch(); } catch (e) { console.log(`SKIP ${name}: ${e.message.split('\n')[0]}`); return null; }
  const ctx = await browser.newContext({ ...ctxOpts, serviceWorkers: sw ? 'allow' : 'block' }); // WebKit: Playwright can't mock requests that pass a service worker
  const page = await ctx.newPage();
  const problems = [], seenKeys = [];
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  // Playwright's own injected helper (its highlight pane) adds a <style> element that our CSP blocks in WebKit. The app
  // itself never creates <style> or style="" (tests/version.test.mjs checks), so only that message is ignored.
  const harness = /^Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline'/;
  page.on('console', (m) => { if (m.type() === 'error' && !harness.test(m.text())) problems.push('console: ' + m.text()); });
  await ctx.route('https://api.openai.com/**', async (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors }); // CORS preflight (WebKit sends it)
    seenKeys.push(req.headers().authorization);
    if (req.url().endsWith('/models')) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}', headers: cors });
    if (req.url().endsWith('/images/generations')) return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ data: [{ b64_json: PNG }] }) });
    if (req.url().endsWith('/responses') && /Search the web for what Ben asks/.test(req.postData() || '')) return route.fulfill({ status: 200, contentType: 'application/json', headers: cors,
      body: JSON.stringify({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Results.', annotations: [{ type: 'url_citation', url: 'https://www.bbc.co.uk/weather?utm_source=x', title: 'BBC Weather' }, { type: 'url_citation', url: 'http://insecure.example/', title: 'Insecure' }] }] }], usage: { input_tokens: 400, output_tokens: 40 } }) });
    if (req.url().endsWith('/responses') && /YouTube video/.test(req.postData() || '')) return route.fulfill({ status: 200, contentType: 'application/json', headers: cors,
      body: JSON.stringify({ output: [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', text: 'Here it is.', annotations: [{ type: 'url_citation', url: 'https://www.youtube.com/watch?v=gGdGFtwCNBE', title: 'The Killers - Mr. Brightside - YouTube' }] }] }], usage: { input_tokens: 500, output_tokens: 50 } }) });
    if (req.url().endsWith('/responses')) return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse, headers: cors });
    return route.fulfill({ status: 404, body: '{}', headers: cors });
  });
  // No transcript: answers are spoken (speech is turned off below so they show as a toast) and cards open as panels.
  const feedHas = (re, ms = 8000) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#toast').textContent + ' ' + document.querySelector('#panels').textContent), re.source, { timeout: ms }).then(() => true, () => false);
  const ask = async (t) => { if (await page.isHidden('#ask')) await page.click('#kb'); await page.fill('#q', t); await page.click('#send'); };
  const r = {};
  await page.goto(URL_);
  r.setupShown = await page.isVisible('#setup');
  await page.fill('#su-key', FAKE_KEY); await page.fill('#su-pin', '2468'); await page.fill('#su-pin2', '2468'); await page.click('#su-go');
  if (!(await page.waitForSelector('#app:not([hidden])', { timeout: 20000 }).then(() => true, () => false))) {
    console.log(`FAIL ${name} setup did not finish: "${await page.textContent('#su-msg')}" problems=${JSON.stringify(problems)}`); await browser.close(); return false;
  }
  r.keyNotPlain = await page.evaluate((k) => !Object.values(localStorage).some((v) => v.includes(k)), FAKE_KEY);
  await page.evaluate(() => localStorage.setItem('jarvis.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('jarvis.settings') || '{}'), speak_answers: false })));
  r.noTranscript = !(await page.$('#feed')) && /^(TAP TO TALK|SPEAKING)$/.test(await page.textContent('#state')); // WebKit may still be speaking the greeting
  r.coreDrawn = await page.evaluate(() => { const c = document.querySelector('#core'), g = c.getContext('2d'), d = g.getImageData(c.width / 2 - 40, c.height * 0.46 - 40, 80, 80).data; let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 60) lit++; return lit > 50; });
  await ask('what is 12 times 7'); r.calc = await feedHas(/12 times 7 is 84/);
  await ask('what is the capital of France'); r.ai = await page.waitForSelector('#panels .card h3 >> text=Capital of France', { timeout: 8000 }).then(() => true, () => false) && await page.evaluate(() => document.querySelector('#app').classList.contains('docked'));
  await ask('close the panels'); r.panelsClosed = await page.evaluate(() => !document.querySelector('#panels').children.length && !document.querySelector('#app').classList.contains('docked'));
  await ask('show me a picture of a red panda'); r.picture = await page.waitForSelector('#panels img.gen', { timeout: 8000 }).then(() => true, () => false);
  r.keySentOnlyToOpenAI = seenKeys.length > 0 && seenKeys.every((h) => h === `Bearer ${FAKE_KEY}`);
  r.spendChip = await page.textContent('#spend');
  await ask('set a timer for 5 seconds'); r.timerSet = await feedHas(/Timer set: 5 seconds/);
  r.timerFired = await feedHas(/Time's up|That's your 5 second timer|5 second timer has finished/, 12000);
  await ask('remind me to call mum at 6'); r.reminder = await page.waitForSelector('#panels a.cal', { timeout: 8000 }).then(() => true, () => false);
  await ask('search for the weather in leeds');
  r.search = await page.waitForSelector('#panels .results a[href="https://www.bbc.co.uk/weather"]', { timeout: 8000 }).then(() => true, () => false) && !(await page.$('#panels .results a[href^="http:"]'));
  await ask('play mr brightside');
  r.music = await page.waitForFunction(() => document.querySelector('a.play')?.href === 'https://www.youtube.com/watch?v=gGdGFtwCNBE', null, { timeout: 8000 }).then(() => true, () => false)
    && /Play The Killers - Mr\. Brightside/.test(await page.textContent('a.play'));
  await page.click('#open-settings'); r.settings = await page.isVisible('#settings:not([hidden])') && (await page.textContent('#s-rem')).includes('call mum');
  const txt = (name, body) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(body) });
  await page.setInputFiles('#s-files', [txt('persona.txt', '# comment\nYou are JARVIS, test persona.'), txt('memory.txt', '- Ben likes tea\n- password: hunter2'),
    txt('family.txt', 'Test family: Alex (brother).'), txt('Jarvis OpenAI Key.txt', 'not opened')]);
  r.laptopFiles = await page.waitForFunction(() => /family\.txt/.test(document.querySelector('#s-refs').textContent), null, { timeout: 5000 }).then(() => true, () => false)
    && (await page.inputValue('#s-persona')) === 'You are JARVIS, test persona.' && (await page.textContent('#s-notes')).includes('Ben likes tea')
    && !(await page.textContent('#s-notes')).includes('hunter2') && /Skipped Jarvis OpenAI Key\.txt/.test(await page.textContent('#toast'));
  await page.click('#close-settings');
  await ask('lock'); r.locked = await page.isVisible('#lock:not([hidden])');
  await page.fill('#lk-pin', '1111'); await page.click('#lk-go');
  r.wrongPin = await page.waitForFunction(() => /Wrong PIN/.test(document.querySelector('#lk-msg').textContent), null, { timeout: 15000 }).then(() => true, () => false);
  await page.fill('#lk-pin', '2468'); await page.click('#lk-go'); r.unlocked = await page.waitForSelector('#app:not([hidden])', { timeout: 15000 }).then(() => true, () => false);
  r.offlineCache = !sw ? 0 : await page.evaluate(async () => { await navigator.serviceWorker?.ready; const keys = await caches.keys(); const c = keys[0] && await caches.open(keys[0]); return c ? (await c.keys()).length : 0; }).catch(() => 0);
  await page.screenshot({ path: `/tmp/jarvis-lite-${name}.png`, caret: 'initial' }); // the default injects a <style>, which our CSP rightly refuses
  await browser.close();
  const ok = r.setupShown && r.keyNotPlain && r.noTranscript && r.coreDrawn && r.calc && r.ai && r.panelsClosed && r.picture && r.search && r.keySentOnlyToOpenAI && r.timerSet && r.timerFired && r.reminder && r.settings && r.laptopFiles && r.music && r.locked && r.wrongPin && r.unlocked && (!sw || r.offlineCache >= 10) && !problems.length;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(r)}${problems.length ? ' problems=' + JSON.stringify(problems) : ''}`);
  return ok;
}

const iphone = devices['iPhone 15'] || devices['iPhone 14'];
const results = [];
results.push(await run('webkit-iphone', webkit, iphone, { sw: false }));
const { defaultBrowserType, ...asChromium } = iphone; // same size and touch, in Chromium
results.push(await run('chromium-iphone-size', chromium, asChromium));
server.close();
const ran = results.filter((x) => x !== null);
if (!ran.length || ran.includes(false)) { console.log('BROWSER CHECK FAILED'); process.exit(1); }
console.log('BROWSER CHECK OK');
