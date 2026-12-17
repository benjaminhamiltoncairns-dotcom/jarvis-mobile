// Offline calculator and unit conversion: "what's 15% of 240", "12 times 7", "square root of 81", "5 miles in km",
// "convert 100 fahrenheit to celsius". Answered on the device, no AI. Pure module (no DOM), tested.
// Expressions are parsed by a small arithmetic parser, never eval().

const WORD_OPS = [
  [/\bmultiplied by\b|\btimes\b|\bx\b|×/g, '*'], [/\bdivided by\b|\bover\b|÷/g, '/'], [/\bplus\b|\band\b/g, '+'], [/\bminus\b|\btake away\b/g, '-'],
  [/\bto the power of\b|\braised to(?: the power of)?\b/g, '^'], [/\bsquared\b/g, '^2'], [/\bcubed\b/g, '^3'],
  [/\bpercent of\b|% of\b/g, '%of'], [/\bpercent\b/g, '%'], [/\b(?:the )?square root of\b/g, 'sqrt'],
];

/** Tokenise and evaluate + - * / ^ % (of) sqrt and parentheses. Returns a number or null. Pure; tested. */
export function evaluate(src) {
  let s = String(src).toLowerCase().replace(/,(?=\d{3}\b)/g, '').trim();
  for (const [re, op] of WORD_OPS) s = s.replace(re, ` ${op} `);
  const toks = s.match(/\d*\.?\d+(?:e[+-]?\d+)?|%of|sqrt|[-+*/^()%]/g);
  if (!toks || toks.join('') !== s.replace(/\s+/g, '')) return null; // something we don't understand
  let i = 0;
  const peek = () => toks[i], take = () => toks[i++];
  function primary() {
    const t = take();
    if (t === '(') { const v = expr(); if (take() !== ')') throw new Error('bracket'); return v; }
    if (t === '-') return -factor();
    if (t === '+') return factor();
    if (t === 'sqrt') { const v = factor(); if (v < 0) throw new Error('neg'); return Math.sqrt(v); }
    if (t != null && /^\d*\.?\d+/.test(t)) return Number(t);
    throw new Error('syntax');
  }
  function postfix() { let v = primary(); while (peek() === '%') { take(); v /= 100; } return v; }
  function factor() { const b = postfix(); if (peek() === '^') { take(); return b ** factor(); } return b; }
  function term() {
    let v = factor();
    for (;;) {
      const op = peek();
      if (op === '*') { take(); v *= factor(); } else if (op === '/') { take(); const d = factor(); if (d === 0) throw new Error('div0'); v /= d; }
      else if (op === '%of') { take(); v = v / 100 * factor(); } else return v;
    }
  }
  function expr() { let v = term(); while (peek() === '+' || peek() === '-') { const op = take(); v = op === '+' ? v + term() : v - term(); } return v; }
  try { const v = expr(); return i === toks.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

// Units: factor to the base unit of each kind (metre, kilogram, litre, m/s). UK pints and gallons.
const UNITS = {
  length: { mm: 0.001, millimetre: 0.001, cm: 0.01, centimetre: 0.01, m: 1, metre: 1, km: 1000, kilometre: 1000, inch: 0.0254, in: 0.0254,
    foot: 0.3048, feet: 0.3048, ft: 0.3048, yard: 0.9144, yd: 0.9144, mile: 1609.344, mi: 1609.344 },
  mass: { g: 0.001, gram: 0.001, kg: 1, kilo: 1, kilogram: 1, oz: 0.028349523125, ounce: 0.028349523125, lb: 0.45359237, pound: 0.45359237,
    stone: 6.35029318, st: 6.35029318, tonne: 1000 },
  volume: { ml: 0.001, millilitre: 0.001, l: 1, litre: 1, pint: 0.56826125, gallon: 4.54609, cup: 0.25, teaspoon: 0.005, tablespoon: 0.015 },
  speed: { mph: 0.44704, 'miles per hour': 0.44704, kph: 1 / 3.6, 'km/h': 1 / 3.6, 'kilometres per hour': 1 / 3.6, 'm/s': 1, knot: 0.514444 },
  temp: { c: 'c', celsius: 'c', centigrade: 'c', f: 'f', fahrenheit: 'f', k: 'k', kelvin: 'k' },
};
const NAMES = { c: 'degrees Celsius', f: 'degrees Fahrenheit', k: 'kelvin' };
// spoken names [one, many]
const SAY = { mm: ['millimetre', 'millimetres'], cm: ['centimetre', 'centimetres'], m: ['metre', 'metres'], km: ['kilometre', 'kilometres'],
  in: ['inch', 'inches'], inch: ['inch', 'inches'], ft: ['foot', 'feet'], foot: ['foot', 'feet'], feet: ['foot', 'feet'], yd: ['yard', 'yards'], mi: ['mile', 'miles'],
  g: ['gram', 'grams'], kg: ['kilogram', 'kilograms'], kilo: ['kilogram', 'kilograms'], oz: ['ounce', 'ounces'], lb: ['pound', 'pounds'], st: ['stone', 'stone'], stone: ['stone', 'stone'],
  ml: ['millilitre', 'millilitres'], l: ['litre', 'litres'], mph: ['mile per hour', 'miles per hour'], 'miles per hour': ['mile per hour', 'miles per hour'],
  kph: ['kilometre per hour', 'kilometres per hour'], 'km/h': ['kilometre per hour', 'kilometres per hour'], 'kilometres per hour': ['kilometre per hour', 'kilometres per hour'],
  'm/s': ['metre per second', 'metres per second'] };
const norm = (u) => String(u).toLowerCase().replace(/\./g, '').replace(/^(?:degrees? |°)/, '').replace(/kilometers?/, 'kilometre').replace(/meters?/, 'metre').replace(/liters?/, 'litre')
  .replace(/(metre|litre|gram|ounce|pound|mile|yard|inch|foot|kilo|pint|gallon|cup|spoon|tonne|knot)(?:e?s)$/, '$1').replace(/^inche$/, 'inch').replace(/^lbs$/, 'lb').replace(/^kms$/, 'km');
function unitOf(u) { const n = norm(u); for (const [kind, map] of Object.entries(UNITS)) if (n in map) return { kind, f: map[n], key: n }; return null; }
const toK = (v, u) => (u === 'c' ? v + 273.15 : u === 'f' ? (v - 32) * 5 / 9 + 273.15 : v);
const fromK = (v, u) => (u === 'c' ? v - 273.15 : u === 'f' ? (v - 273.15) * 9 / 5 + 32 : v);

/** Nice number for speech: up to 3 significant decimals, thousands separators. Pure. */
export function fmt(v) {
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v), d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : 4;
  return Number(v.toFixed(d)).toLocaleString('en-GB', { maximumFractionDigits: d });
}

/** Unit conversion "5 miles in km" -> {from, to, value, result} or null. Pure; tested. */
export function convert(t) {
  const q = String(t).match(/^how many ([a-z°/ .]+?) (?:are )?in (-?\d*\.?\d+) ?([a-z°/ .]+?)$/); // "how many pints in 2 litres"
  if (q) return convert(`${q[2]} ${q[3]} in ${q[1]}`);
  const m = String(t).match(/^(?:convert |how many |what(?:'s| is) )?(-?\d*\.?\d+) ?([a-z°/ .]+?) (?:in|into|to|as) ([a-z°/ .]+?)(?: is that| are there)?$/);
  if (!m) return null;
  const a = unitOf(m[2]), b = unitOf(m[3]);
  if (!a || !b || a.kind !== b.kind) return null;
  const v = Number(m[1]);
  const r = a.kind === 'temp' ? fromK(toK(v, a.f), b.f) : v * a.f / b.f;
  const name = (u, n) => (u.kind === 'temp' ? NAMES[u.f] : SAY[u.key] ? SAY[u.key][Math.abs(n) === 1 ? 0 : 1] : `${u.key}${Math.abs(n) === 1 ? '' : 's'}`);
  return { value: v, result: r, text: `${fmt(v)} ${name(a, v)} is ${fmt(r)} ${name(b, r)}.` };
}

/** "what's 15% of 240" / "calculate 3 + 4 * 2" / "5 miles in km" -> {type:'calc', text} or null. Pure; tested. */
export function parseCalc(t) {
  const c = convert(t.replace(/^(?:what is|what's|how much is) /, ''));
  if (c) return { type: 'calc', text: c.text, result: c.result };
  const m = t.match(/^(?:what(?:'s| is)|how much is|calculate|calc|compute|work out|whats) (.+?)(?: equal| equals)?$/) || t.match(/^((?:the )?square root of [\d.]+)$/) || t.match(/^(-?[\d(][\d\s.+\-*/^()%x×÷,]*[\d)%])$/);
  if (!m) return null;
  const e = m[1];
  if (!/\d/.test(e) || !/[-+*/^%x×÷]|plus|minus|times|divided|over|power|squared|cubed|percent|root/.test(e)) return null;
  const v = evaluate(e);
  if (v == null) return null;
  return { type: 'calc', text: `${e.replace(/\s+/g, ' ').trim()} is ${fmt(v)}.`, result: v };
}
