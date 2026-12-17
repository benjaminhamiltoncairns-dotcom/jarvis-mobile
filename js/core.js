// The JARVIS core, as on the laptop (Jarvis_2.0 ui/js/core3d.js): a plexus orb with a gold inner lattice, segmented
// HUD rings and amber arcs, drawn here with a plain 2D canvas (no WebGL needed, light on the battery).
// Colour follows the state (idle cyan, listening green, thinking amber, speaking light cyan, error red) and the orb
// pulses with the voice: setLevel() takes the live audio level of Ben's mic or JARVIS's voice.

export const COLOURS = { idle: [25, 227, 255], listening: [61, 255, 176], thinking: [255, 182, 39], speaking: [125, 243, 255], error: [255, 77, 109] };
const GOLD = [255, 207, 90], AMBER = [255, 182, 39];

/** Points on a sphere (Fibonacci) with slight jitter. Pure apart from the random jitter. */
export function spherePoints(n, rnd = Math.random) {
  const out = [], golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), th = golden * i, j = 0.94 + rnd() * 0.12;
    out.push([Math.cos(th) * r * j, y * j, Math.sin(th) * r * j]);
  }
  return out;
}

/** Plexus links: each point joins up to 3 near neighbours. Pure; tested. */
export function plexusLinks(pts, maxD2) {
  const links = [];
  for (let i = 0; i < pts.length; i++) {
    let c = 0;
    for (let k = i + 1; k < pts.length && c < 3; k++) {
      const dx = pts[i][0] - pts[k][0], dy = pts[i][1] - pts[k][1], dz = pts[i][2] - pts[k][2];
      if (dx * dx + dy * dy + dz * dz < maxD2) { links.push(i, k); c++; }
    }
  }
  return links;
}

/** Icosahedron edges (the gold inner lattice). Pure; tested (30 edges). */
export function icosahedron(r) {
  const p = (1 + Math.sqrt(5)) / 2, raw = [[-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p], [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1]];
  const s = r / Math.hypot(1, p), v = raw.map((a) => a.map((x) => x * s)), e = [];
  const edge2 = (2 * s) ** 2 * 1.01;
  for (let i = 0; i < 12; i++) for (let k = i + 1; k < 12; k++) {
    const d = (v[i][0] - v[k][0]) ** 2 + (v[i][1] - v[k][1]) ** 2 + (v[i][2] - v[k][2]) ** 2;
    if (d <= edge2) e.push(i, k);
  }
  return { v, e };
}

/** Pulse size for a state and audio level (0-1) at time t (s). Pure; tested. */
export function pulseFor(state, level, t) {
  if (level > 0.02 && (state === 'speaking' || state === 'listening')) return 1 + Math.min(1, level) * 0.14;
  if (state === 'listening') return 1 + Math.sin(t * 6) * 0.04;
  if (state === 'speaking') return 1 + Math.abs(Math.sin(t * 11)) * 0.05;
  if (state === 'thinking') return 1 + Math.sin(t * 3) * 0.02;
  return 1;
}

const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

export class Core {
  constructor(canvas) {
    this.canvas = canvas; this.g = canvas.getContext('2d');
    this.pts = spherePoints(300); this.links = plexusLinks(this.pts, 0.075);
    this.ico = icosahedron(0.55);
    this.dust = Array.from({ length: 140 }, () => [Math.random(), Math.random(), 0.3 + Math.random() * 0.7]);
    this.state = 'idle'; this.color = [...COLOURS.idle]; this.level = 0; this.levelIn = 0;
    this.dock = 0; this.dockT = 0;
    this.rot = { y: 0, x: 0.35, inner: 0, innerX: 0, band: 0, ticks: 0, amber: 0, amber2: Math.PI, dust: 0 };
    this._loop = this._loop.bind(this);
    this.resize(); addEventListener('resize', () => this.resize());
    requestAnimationFrame(this._loop);
  }
  resize() {
    const pr = Math.min(devicePixelRatio || 1, 2), w = innerWidth, h = innerHeight;
    this.canvas.width = Math.round(w * pr); this.canvas.height = Math.round(h * pr);
    this.pr = pr; this.w = w; this.h = h;
  }
  setState(s) { this.state = s in COLOURS ? s : 'idle'; }
  /** Live audio level, 0-1 (0 when there is no audio). */
  setLevel(v) { this.levelIn = Math.max(0, Math.min(1, Number(v) || 0)); }
  setDocked(on) { this.dockT = on ? 1 : 0; }
  /** Centre and radius on screen (CSS px), for hit-testing taps on the orb. */
  screenInfo() { return { x: this.cx, y: this.cy, r: this.unit * 1.6 }; }
  _loop(now) {
    requestAnimationFrame(this._loop);
    if (document.hidden) return; // no drawing in the background
    const dt = Math.min(0.05, (now - (this._last || now)) / 1000); this._last = now;
    const t = now / 1000, k = dt * 60;
    const tc = COLOURS[this.state];
    for (let i = 0; i < 3; i++) this.color[i] += (tc[i] - this.color[i]) * Math.min(1, 0.08 * k);
    this.level += (this.levelIn - this.level) * Math.min(1, (this.levelIn > this.level ? 0.5 : 0.15) * k);
    const fast = this.state === 'thinking' ? 4 : 1, R = this.rot;
    R.y += 0.0025 * fast * k; R.inner -= 0.004 * fast * k; R.innerX += 0.003 * k; R.band += 0.0025 * fast * k; R.ticks -= 0.001 * k;
    R.amber -= 0.012 * fast * k; R.amber2 += 0.006 * k; R.dust += 0.0002 * k;
    this.dock += (this.dockT - this.dock) * Math.min(1, dt * 4);
    this._draw(t);
  }
  _draw(t) {
    const g = this.g, { w, h, pr } = this, c = this.color, R = this.rot;
    g.setTransform(pr, 0, 0, pr, 0, 0); g.clearRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    // dust
    for (const d of this.dust) {
      const x = ((d[0] + R.dust * d[2]) % 1) * w, y = d[1] * h;
      g.fillStyle = rgba([95, 216, 255], 0.35 * d[2]); g.fillRect(x, y, 1.3, 1.3);
    }
    const pulse = pulseFor(this.state, this.level, t);
    const base = Math.min(w, h * 0.9) / 4.2; // 1 world unit in px (rings reach ~2 units)
    this.unit = base * (1 - this.dock * 0.45) * pulse;
    this.cx = w / 2; this.cy = h * (0.46 - this.dock * 0.24);
    const u = this.unit, cx = this.cx, cy = this.cy;
    // glow
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, u * 1.7);
    const ga = 0.3 + (pulse - 1) * 4;
    gr.addColorStop(0, rgba(c, ga)); gr.addColorStop(0.25, rgba(c, ga * 0.45)); gr.addColorStop(1, rgba(c, 0));
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, u * 1.7, 0, Math.PI * 2); g.fill();
    // orb: rotate (y then x), simple perspective (camera at z = 6)
    const cy0 = Math.cos(R.y), sy0 = Math.sin(R.y), cx0 = Math.cos(R.x), sx0 = Math.sin(R.x);
    const proj = (p, extraY = 0, extraX = 0) => {
      let [x, y, z] = p;
      if (extraY) { const a = Math.cos(extraY), b = Math.sin(extraY); [x, z] = [x * a + z * b, -x * b + z * a]; }
      if (extraX) { const a = Math.cos(extraX), b = Math.sin(extraX); [y, z] = [y * a - z * b, y * b + z * a]; }
      [x, z] = [x * cy0 + z * sy0, -x * sy0 + z * cy0];
      [y, z] = [y * cx0 - z * sx0, y * sx0 + z * cx0];
      const s = 6 / (6 - z);
      return [cx + x * u * s, cy - y * u * s, z];
    };
    const P = this.pts.map((p) => proj(p));
    g.lineWidth = 0.7; g.strokeStyle = rgba(c, 0.28); g.beginPath();
    for (let i = 0; i < this.links.length; i += 2) { const a = P[this.links[i]], b = P[this.links[i + 1]]; g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }
    g.stroke();
    for (const p of P) { g.fillStyle = rgba(c, p[2] > 0 ? 0.95 : 0.45); g.fillRect(p[0] - 1, p[1] - 1, 2, 2); }
    // gold inner lattice
    const V = this.ico.v.map((p) => proj(p, R.innerX, R.inner));
    g.strokeStyle = rgba(GOLD, 0.35); g.beginPath();
    for (let i = 0; i < this.ico.e.length; i += 2) { const a = V[this.ico.e[i]], b = V[this.ico.e[i + 1]]; g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }
    g.stroke();
    // HUD rings
    const ring = (r, a, lw = 1) => { g.lineWidth = lw; g.strokeStyle = rgba(c, a); g.beginPath(); g.arc(cx, cy, r * u, 0, Math.PI * 2); g.stroke(); };
    const arc = (r0, r1, a0, len, col, a) => { g.fillStyle = rgba(col, a); g.beginPath(); g.arc(cx, cy, r1 * u, -a0, -a0 - len, true); g.arc(cx, cy, r0 * u, -a0 - len, -a0, false); g.closePath(); g.fill(); };
    for (let i = 0; i < 36; i++) arc(1.42, 1.55, R.band + i * Math.PI / 18, Math.PI / 18 * 0.8, c, 0.22);
    ring(1.38, 0.5); ring(1.6, 0.4); ring(1.95, 0.18);
    g.strokeStyle = rgba(c, 0.45); g.lineWidth = 1; g.beginPath();
    for (let i = 0; i < 120; i++) { const a = R.ticks + i / 120 * Math.PI * 2, l = i % 10 === 0 ? 0.14 : 0.06; g.moveTo(cx + Math.cos(a) * 1.7 * u, cy - Math.sin(a) * 1.7 * u); g.lineTo(cx + Math.cos(a) * (1.7 + l) * u, cy - Math.sin(a) * (1.7 + l) * u); }
    g.stroke();
    arc(1.3, 1.335, R.amber, Math.PI * 0.42, AMBER, 0.9);
    arc(1.62, 1.64, R.amber2, Math.PI * 0.25, AMBER, 0.6);
    g.strokeStyle = rgba(c, 0.35); g.beginPath(); g.ellipse(cx, cy, 1.22 * u, 1.22 * u * Math.cos(1.2), 0, 0, Math.PI * 2); g.stroke();
    g.globalCompositeOperation = 'source-over';
  }
}

/** Live level (0-1) of a MediaStream, via an AnalyserNode. Returns { level(), stop() } or null if audio analysis fails. */
export function audioMeter(stream, ctx) {
  try {
    const src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser();
    an.fftSize = 512; src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    return {
      level() { an.getByteTimeDomainData(buf); let s = 0; for (const v of buf) { const x = (v - 128) / 128; s += x * x; } return Math.min(1, Math.sqrt(s / buf.length) * 4); },
      stop() { try { src.disconnect(); } catch { /* */ } },
    };
  } catch { return null; }
}
