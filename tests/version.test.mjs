import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The service worker's cache name comes from its VERSION: if it doesn't change, phones keep the old files.
test('version is the same in package.json, app.js and sw.js', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
  const app = fs.readFileSync('js/app.js', 'utf8').match(/export const VERSION = '([^']+)'/)[1];
  const sw = fs.readFileSync('sw.js', 'utf8').match(/const VERSION = '([^']+)'/)[1];
  assert.equal(app, pkg); assert.equal(sw, pkg);
  // index.html asks for this version's stylesheet and script, so a phone never pairs new HTML with old CSS or JS.
  const html = fs.readFileSync('index.html', 'utf8');
  assert.ok(html.includes(`href="css/app.css?v=${pkg}"`), 'index.html must load css/app.css?v=' + pkg);
  assert.ok(html.includes(`src="js/app.js?v=${pkg}"`), 'index.html must load js/app.js?v=' + pkg);
});

test('the service worker skips the HTTP cache, so updates arrive whole', () => {
  const sw = fs.readFileSync('sw.js', 'utf8');
  assert.ok(/cache: 'reload'/.test(sw) && /cache: 'no-cache'/.test(sw));
});

test('every file the app loads is in the offline cache list, and no secrets are in the repo', () => {
  const sw = fs.readFileSync('sw.js', 'utf8');
  for (const f of fs.readdirSync('js')) assert.ok(sw.includes(`'js/${f}'`), `sw.js is missing js/${f}`);
  for (const f of ['index.html', 'sw.js', ...fs.readdirSync('js').map((f) => 'js/' + f)]) assert.ok(!/sk-(?:proj-)?[A-Za-z0-9]{30,}/.test(fs.readFileSync(f, 'utf8')), `${f} contains something that looks like a key`);
});

test('the app never adds inline styles (the CSP forbids them)', () => {
  for (const f of ['index.html', ...fs.readdirSync('js').map((f) => 'js/' + f)]) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/<style|style="|\.style\.|createElement\(['"]style/.test(src), `${f} uses an inline style`);
  }
});
