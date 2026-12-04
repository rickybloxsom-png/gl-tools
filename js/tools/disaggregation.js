// Disaggregation: one shape (live type, a square, a circle or a crosshair) built from a stack of
// identical layers. Looking straight down (2D) the layers line up into a single flat shape; turning
// the camera down to eye level (3D) pulls the stack apart into separate planes in perspective.
// With Offset pattern on, the shape is run through Offset and every mark it makes is given to one
// layer: the layers have no backing, so in 2D they add back up to the full Offset image, and in 3D
// each layer shows only its own share of the detail.
// Everything is drawn as flat polygons, so it exports to PNG, SVG and video like the other tools.

import { clamp, TAU } from '../util.js';
import offset, { layout } from './steps.js';

const DEG = Math.PI / 180;
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const isText = (P) => P.shape === 'text';
const isCross = (P) => P.shape === 'crosshair';
const on = (P) => !!P.offsetOn;

// Offset's own controls, shown once Offset pattern is on: the pattern and warp groups, how the
// pattern meets the shape, and its drift. Generator-only controls stay hidden (no Generate source here).
const SOURCE_KEYS = ['placement', 'spill', 'spillReach', 'threshold', 'tone', 'toneSteps', 'maxFill'];
const MOTION_KEYS = ['speed', 'stepMotion'];
const gate = (d, group) => ({ ...d, group: group || d.group, essential: d.key === 'placement' || d.essential, when: (P) => on(P) && (!d.when || d.when(P)) });
const offsetSource = SOURCE_KEYS.map((k) => offset.params.find((d) => d.key === k)).filter(Boolean)
  .map((d) => gate(d.key === 'placement' ? { ...d, default: 'inside' } : d, 'Pattern'));
const offsetPattern = offset.params.filter((d) => d.group === 'Pattern' || d.group === 'Warp').map((d) => gate(d));
const offsetMotion = MOTION_KEYS.map((k) => offset.params.find((d) => d.key === k)).filter(Boolean).map((d) => gate(d));

const params = [
  // Source
  { key: 'shape', label: 'Input', type: 'select', ui: 'segmented', group: 'Source', essential: true, rerender: true, default: 'square',
    options: [['text', 'Type'], ['square', 'Square'], ['circle', 'Circle'], ['crosshair', 'Crosshair']] },
  { key: 'text', label: 'Text', type: 'textarea', group: 'Source', essential: true, default: 'Gimlet', when: isText },
  { key: 'weight', label: 'Weight', type: 'select', ui: 'segmented', group: 'Source', default: '500', when: isText,
    options: [['400', 'Regular'], ['500', 'Medium'], ['700', 'Bold']] },
  { key: 'tracking', label: 'Letter spacing', type: 'range', min: -0.15, max: 0.6, step: 0.005, snap: [0], group: 'Source', default: -0.04, when: isText },
  { key: 'leading', label: 'Line height', type: 'range', min: 0.6, max: 1.6, step: 0.01, group: 'Source', default: 0.92, when: isText },
  { key: 'arm', label: 'Line weight', type: 'range', min: 0.04, max: 0.6, step: 0.01, unit: '%', group: 'Source', essential: true, default: 0.2, when: isCross },
  { key: 'size', label: 'Size', type: 'range', min: 0.1, max: 1.5, step: 0.01, unit: '%', snap: [0.58], group: 'Source', essential: true, default: 0.58 },

  // Layers
  { key: 'layers', label: 'Layers', type: 'range', min: 1, max: 32, step: 1, group: 'Layers', essential: true, default: 4 },
  { key: 'spacing', label: 'Spacing', type: 'range', min: 0, max: 1.5, step: 0.01, group: 'Layers', essential: true, default: 0.55 },
  { key: 'shading', label: 'Shading', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Layers', default: 0.75 },
  { key: 'light', label: 'Light from', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Layers', default: 0.35 },

  // Pattern: Offset on each layer
  { key: 'offsetOn', label: 'Offset pattern', type: 'toggle', group: 'Pattern', essential: true, rerender: true, default: false },
  { key: 'split', label: 'Split across layers', type: 'select', ui: 'segmented', group: 'Pattern', essential: true, default: 'stripes', when: on,
    options: [['stripes', 'Stripes'], ['bands', 'Bands'], ['random', 'Random'], ['none', 'Full']] },
  // Each layer runs its own version of the pattern, stepped through the stack.
  { key: 'layerMode', label: 'Layer offset by', type: 'select', ui: 'segmented', group: 'Pattern', essential: true, default: 'warp', when: on,
    options: [['warp', 'Warp'], ['stagger', 'Stagger'], ['density', 'Density'], ['variation', 'Variation']] },
  { key: 'layerOffset', label: 'Layer offset', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', snap: [0], group: 'Pattern', essential: true, default: 0.35,
    when: on },
  ...offsetSource,
  ...offsetPattern,

  // Camera
  { key: 'view', label: '2D ↔ 3D', type: 'range', min: 0, max: 1, step: 0.005, unit: '%', snap: [0, 0.5, 1], group: 'Camera', essential: true, default: 0 },
  { key: 'orbit', label: 'Orbit', type: 'range', min: -180, max: 180, step: 1, unit: '°', snap: [-90, -45, 0, 45, 90], quickStep: 45, group: 'Camera', default: 0 },
  { key: 'persp', label: 'Perspective', type: 'range', min: 0, max: 2, step: 0.01, unit: '%', snap: [1], group: 'Camera', default: 0.56 },
  // Fans the layers open toward the camera in the 3D view, so more of each surface shows without
  // pushing the perspective (and its distortion) further. Fades out toward 2D.
  { key: 'layerAngle', label: 'Layer angle', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', snap: [0], group: 'Camera', essential: true, default: 0.35 },
  { key: 'panX', label: 'Pan x', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },
  { key: 'panY', label: 'Pan y', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },

  // Colour
  { key: 'bg', label: 'Background', type: 'color', group: 'Colour', essential: true, default: '#030504' },
  { key: 'fill', label: 'Layers', type: 'color', group: 'Colour', essential: true, default: '#ffffff' },
  { key: 'ink', label: 'Stripes', type: 'color', group: 'Colour', essential: true, default: '#ffffff', when: (P) => on(P) && P.placement !== 'inside' },

  // Motion (play the stage, or export video)
  { key: 'flip', label: '2D ↔ 3D cycle', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Motion', default: 0 },
  { key: 'spin', label: 'Orbit speed', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Motion', default: 0 },
  ...offsetMotion,
];

// ---------- presets ----------

const PATTERN = { offsetOn: true, split: 'stripes', placement: 'inside', threshold: 0.45, tone: 'solid',
  bands: 8, columns: 200, bar: 0.7, compression: 0.6, jitter: 0.25, stepShift: 0.03, seed: 7, layers: 4, spacing: 0.55, layerMode: 'warp', layerOffset: 0.5 };

const starters = [
  { label: '2D view', params: { shape: 'square', aspect: '16:9', view: 0 } },
  { label: '3D view', params: { shape: 'square', aspect: '16:9', view: 1 } },
  { label: 'Type', params: { shape: 'text', text: 'Gimlet', aspect: '16:9', size: 0.4, view: 0.72, layers: 5, spacing: 0.42 } },
  { label: 'Circle', params: { shape: 'circle', aspect: '1:1', size: 0.5, view: 0.85, layers: 9, spacing: 0.26 } },
  { label: 'Crosshair', params: { shape: 'crosshair', aspect: '1:1', size: 0.5, view: 0.7, orbit: 35, layers: 5, spacing: 0.42, arm: 0.18 } },
  { label: 'Cycle', params: { shape: 'square', aspect: '16:9', view: 0, flip: 0.35 } },
  // Offset on every layer: one pattern, its stripes dealt out across the stack.
  { label: 'Offset 2D', params: { ...PATTERN, shape: 'square', aspect: '16:9', view: 0 } },
  { label: 'Offset 3D', params: { ...PATTERN, shape: 'square', aspect: '16:9', view: 0.85 } },
  { label: 'Offset type', params: { ...PATTERN, shape: 'text', text: 'Gimlet', aspect: '16:9', size: 0.4, view: 0.62, layers: 4, spacing: 0.5,
    split: 'random', bands: 10, columns: 320, compression: 0.5, bar: 0.75, layerMode: 'variation', layerOffset: 0.6 } },
];

// ---------- colour ----------

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function mix(a, b, t) {
  t = clamp(t, 0, 1);
  if (t <= 0) return a;
  const A = hex(a), B = hex(b);
  return `#${A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

// ---------- shape geometry ----------
// Polygons in shape units: x right, y toward the viewer in 3D (down the screen in 2D).
// The square spans -1…1; everything else is sized to sit with it.

function regular(n, r) {
  const pts = [];
  for (let i = 0; i < n; i++) pts.push(r * Math.cos((TAU * i) / n), r * Math.sin((TAU * i) / n));
  return pts;
}

function cross(a) {
  const t = clamp(a, 0.02, 0.98); // half the bar thickness, as a share of the half-length
  return [-t, -1, t, -1, t, -t, 1, -t, 1, t, t, t, t, 1, -t, 1, -t, t, -1, t, -1, -t, -t, -t];
}

// Live type: drawn to a mask, read back as horizontal runs, runs with the same ends on
// neighbouring rows merged into rectangles. Each rectangle becomes one polygon.
const mcanvas = document.createElement('canvas');
const mctx = mcanvas.getContext('2d', { willReadFrequently: true });
let textCache = { key: null, polys: null };

function textPolys(P, halfW) {
  const lines = String(P.text ?? '').split('\n');
  const key = [P.text, P.weight, P.tracking, P.leading, Math.round(halfW * 100)].join('|');
  if (textCache.key === key) return textCache.polys;
  const polys = [];
  textCache = { key, polys };
  if (!lines.some((l) => l.trim())) return polys;

  const ROWS = 360; // vertical resolution of the type, in mask rows
  const c = mctx;
  const ls = 'letterSpacing' in c;
  c.font = `${P.weight} 100px ${FONT}`;
  if (ls) c.letterSpacing = `${P.tracking * 100}px`;
  const widths = lines.map((l) => Math.max(1, c.measureText(l).width - (ls && l.length ? P.tracking * 100 : 0)));
  const CAP = 0.72; // Helvetica cap height
  const DESC = 0.22; // room for descenders on the last line
  const blockW = Math.max(...widths);
  const blockH = (P.leading * (lines.length - 1) + CAP + DESC) * 100;
  const s = ROWS / blockH;
  const mw = Math.max(1, Math.ceil(blockW * s) + 4), mh = ROWS + 4;
  mcanvas.width = mw;
  mcanvas.height = mh;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, mw, mh);
  c.font = `${P.weight} ${100 * s}px ${FONT}`;
  if (ls) c.letterSpacing = `${P.tracking * 100 * s}px`;
  c.fillStyle = '#000';
  c.textBaseline = 'alphabetic';
  c.textAlign = 'center';
  lines.forEach((l, i) => c.fillText(l, mw / 2, 2 + 100 * s * (CAP + i * P.leading)));

  const px = c.getImageData(0, 0, mw, mh).data;
  // Fit the block inside the frame's width and the square's height (shape units).
  const k = Math.min(2 / mh, (1.9 * halfW) / mw);
  const ox = -(mw * k) / 2, oy = -(mh * k) / 2;
  let open = new Map(); // "x0,x1" -> rect [x0, y0, x1, y1] still growing
  const close = (r) => polys.push([ox + r[0] * k, oy + r[1] * k, ox + r[2] * k, oy + r[1] * k, ox + r[2] * k, oy + r[3] * k, ox + r[0] * k, oy + r[3] * k]);
  for (let y = 0; y < mh; y++) {
    const next = new Map();
    let x = 0;
    while (x < mw) {
      while (x < mw && px[(y * mw + x) * 4] >= 128) x++;
      if (x >= mw) break;
      const x0 = x;
      while (x < mw && px[(y * mw + x) * 4] < 128) x++;
      const id = `${x0},${x}`;
      const r = open.get(id);
      if (r) { r[3] = y + 1; open.delete(id); next.set(id, r); }
      else next.set(id, [x0, y, x, y + 1]);
    }
    for (const r of open.values()) close(r);
    open = next;
  }
  for (const r of open.values()) close(r);
  return polys;
}

function shapePolys(P, halfW) {
  switch (P.shape) {
    case 'text': return textPolys(P, halfW);
    case 'circle': return [regular(160, 1)];
    case 'crosshair': return [cross(P.arm)];
    default: return [[-1, -1, 1, -1, 1, 1, -1, 1]];
  }
}

// ---------- render ----------

function render(p, P, env) {
  const { w, h } = env;
  const t = env.t || 0;
  p.clear(env.transparent ? null : P.bg);
  const S0 = Math.min(w, h) / 2;
  const scale = S0 * P.size;
  const polys = shapePolys(P, w / 2 / scale); // frame half-width in shape units
  if (!polys.length) return { status: 'ok' };

  // Camera: View 0 looks straight down; View 1 looks along the layers at eye level.
  const flip = P.flip > 0 ? 0.5 - 0.5 * Math.cos(t * TAU * P.flip * 0.5) : 0;
  const view = clamp(P.flip > 0 ? flip : P.view, 0, 1);
  const pitch = (1 - view) * 90 * DEG;
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  const yaw = ((P.orbit || 0) + t * (P.spin || 0) * 30) * DEG;
  const sy = Math.sin(yaw), cy = Math.cos(yaw);

  const n = Math.max(1, Math.round(P.layers || 1));
  const gap = P.spacing || 0;
  const H = (i) => ((n - 1) / 2 - i) * gap; // layer 0 at the top
  // Perspective grows in with the turn, so the 2D view stays perfectly flat.
  // How far the content reaches from the stack's centre: the shape, or the whole frame when the
  // Offset pattern fills around it. The camera keeps just outside that, however strong Perspective is.
  let ext = 0.2;
  for (const pts of polys) for (let k = 0; k < pts.length; k++) ext = Math.max(ext, Math.abs(pts[k]));
  if (on(P) && P.placement !== 'inside') ext = Math.max(ext, Math.hypot(w, h) / 2 / scale);
  const reach = Math.hypot(ext, ((n - 1) / 2) * gap + 0.01);
  const pk = (P.persp || 0) * view;
  const D = pk > 0.001 ? Math.max(2.6 / pk, reach * 1.02) : Infinity;
  const ox = w / 2 + (P.panX * w) / 2, oy = h / 2 + (P.panY * h) / 2;

  // Layer angle: each layer turns about its own crosswise axis (as the camera sees it), more the
  // further it sits from the middle of the stack, so its face opens toward the camera.
  const hMax = Math.max(gap * 0.5, ((n - 1) / 2) * gap) || 1;
  const tiltK = (P.layerAngle || 0) * view * 40 * DEG / hMax; // radians per unit of height
  const project = (pts, hh) => {
    const out = new Array(pts.length);
    const th = hh * tiltK, ct = Math.cos(th), st = Math.sin(th);
    for (let i = 0; i < pts.length; i += 2) {
      const u = pts[i] * cy - pts[i + 1] * sy, v0 = pts[i] * sy + pts[i + 1] * cy;
      const v = v0 * ct, hh2 = hh + v0 * st; // tilted layer
      const ys = v * sp - hh2 * cp; // screen y, down
      const z = v * cp + hh2 * sp; // toward the camera
      const f = D === Infinity ? 1 : D / Math.max(D * 0.08, D - z); // never through the camera
      out[i] = ox + u * f * scale;
      out[i + 1] = oy + ys * f * scale;
    }
    return out;
  };

  // Shading: layers seen more edge-on get darker; Light from tints top vs bottom.
  const camH = D === Infinity ? (sp > 1e-6 ? 1e9 : 0) : D * sp; // camera height above the stack's centre
  const camV = D === Infinity ? 0 : D * cp;
  const open = [];
  for (let i = 0; i < n; i++) {
    const dh = camH - H(i);
    open.push(D === Infinity ? sp : Math.abs(dh) / Math.hypot(dh, camV));
  }
  const maxOpen = Math.max(1e-6, ...open);
  const layerTone = (col, i) => {
    const edgeOn = 1 - open[i] / maxOpen; // 0 = the most open layer, 1 = seen on its edge
    const pos = n > 1 ? i / (n - 1) : 0.5; // 0 top … 1 bottom
    const lit = P.light >= 0 ? pos : 1 - pos; // 1 = nearest the light
    const dark = P.shading * (0.78 * edgeOn) + Math.abs(P.light || 0) * 0.16 * (1 - lit);
    return mix(col, P.bg, dark);
  };

  // Painter's order: layers furthest from the camera's height first.
  const order = [...Array(n).keys()].sort((a, b) => Math.abs(camH - H(b)) - Math.abs(camH - H(a)));

  if (!on(P)) {
    for (const i of order) p.polys(polys.map((pts) => project(pts, H(i))), layerTone(P.fill, i), 1);
    return { status: 'ok' };
  }

  // Offset pattern over the shape, laid out in frame pixels as if seen flat, then dealt to layers.
  // Each layer gets its own version (Layer offset); with no offset they all share one layout.
  const mask = shapeMask(P, polys, w, h, scale);
  const varies = P.layerMode === 'variation' ? n > 1 : (P.layerOffset || 0) > 0 && n > 1;
  const layouts = [];
  let status = 'ok';
  for (let i = 0; i < n; i++) {
    if (i && !varies) { layouts.push(layouts[0]); continue; }
    const L = layout({ ...layerParams(P, i, n), orient: 'auto' }, { w, h, t, mask });
    if (L.status && L.status !== 'ok') status = L.status;
    layouts.push(L);
  }
  const toUnits = (x, y) => [(x - w / 2) / scale, (y - h / 2) / scale];
  const pick = P.split === 'bands' ? (b) => ((b % n) + n) % n
    : P.split === 'random' ? (b, c) => Math.min(n - 1, Math.floor(hash2(b, c) * n))
    : (b, c) => ((c % n) + n) % n;
  const full = P.split === 'none';
  const ink = Array.from({ length: n }, () => []);
  const fil = Array.from({ length: n }, () => []);
  // Layer k keeps the marks of its own layout that the split gives to it (all of them with Full).
  const deal = (R, M, into, k) => {
    for (let i = 0, j = 0; i < R.length; i += 4, j += 3) {
      if (R[i + 2] < 0.2 || R[i + 3] < 0.2) continue;
      if (!full && pick(M[j], M[j + 2]) !== k) continue;
      const [u0, v0] = toUnits(R[i], R[i + 1]);
      const [u1, v1] = toUnits(R[i] + R[i + 2], R[i + 1] + R[i + 3]);
      into[k].push([u0, v0, u1, v0, u1, v1, u0, v1]);
    }
  };
  for (let k = 0; k < n; k++) {
    deal(layouts[k].inkR, layouts[k].inkM, ink, k);
    deal(layouts[k].fillR, layouts[k].fillM, fil, k);
  }
  const inkCol = P.placement === 'inside' ? P.fill : P.ink;
  for (const i of order) {
    const hh = H(i);
    p.polys(ink[i].map((pts) => project(pts, hh)), layerTone(inkCol, i), 1);
    p.polys(fil[i].map((pts) => project(pts, hh)), layerTone(P.fill, i), 1);
  }
  return { status };
}

/** Offset settings for layer i of n: the Layer offset steps one setting through the stack. */
function layerParams(P, i, n) {
  if (n <= 1) return P;
  const a = P.layerOffset || 0;
  const f = i / (n - 1) - 0.5; // -0.5 top … 0.5 bottom
  switch (P.layerMode) {
    // Stagger: each layer's staircase leans a different way.
    case 'stagger': return { ...P, stepShift: (P.stepShift || 0) + a * 0.3 * f * 2 };
    case 'density': return { ...P, columns: Math.max(4, Math.round(P.columns * (1 + a * 1.6 * f))) };
    // Variation: a different seed per layer, plus a random warp position as far as the slider allows.
    case 'variation': return { ...P, seed: (P.seed | 0) + i * 101, focus: (P.focus ?? 0.5) + a * hash2(i + 1, (P.seed | 0) + 0.5) };
    // Warp: each layer's squeeze point sits further along, evenly around the cycle at 100%.
    default: return { ...P, focus: (P.focus ?? 0.5) + (a * i) / n };
  }
}

const hash2 = (b, c) => { const x = Math.sin(b * 12.9898 + c * 78.233) * 43758.5453; return x - Math.floor(x); };

// The shape as Offset's source mask: darkness = shape, in the frame's own proportions.
const scanvas = document.createElement('canvas');
const sctx = scanvas.getContext('2d', { willReadFrequently: true });
let maskCache = { key: null, mask: null };

function shapeMask(P, polys, w, h, scale) {
  const LONG = 720;
  const mw = w >= h ? LONG : Math.max(1, Math.round((LONG * w) / h));
  const mh = w >= h ? Math.max(1, Math.round((LONG * h) / w)) : LONG;
  const key = [P.shape, P.text, P.weight, P.tracking, P.leading, P.arm, P.size, mw, mh].join('|');
  if (maskCache.key === key) return maskCache.mask;
  scanvas.width = mw;
  scanvas.height = mh;
  sctx.fillStyle = '#fff';
  sctx.fillRect(0, 0, mw, mh);
  sctx.fillStyle = '#000';
  const k = (scale / w) * mw;
  sctx.beginPath();
  for (const pts of polys) {
    for (let i = 0; i < pts.length; i += 2) {
      const x = mw / 2 + pts[i] * k, y = mh / 2 + pts[i + 1] * k;
      if (i) sctx.lineTo(x, y); else sctx.moveTo(x, y);
    }
    sctx.closePath();
  }
  sctx.fill();
  const px = sctx.getImageData(0, 0, mw, mh).data;
  const data = new Float32Array(mw * mh);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = 1 - px[j] / 255;
  maskCache = { key, mask: { data, mw, mh } };
  return maskCache.mask;
}

export default {
  id: 'disaggregation',
  name: 'Disaggregation',
  locked: false, // true shows it as 'Coming soon' in the switcher
  tagline: 'Type and shapes split into stacked layers, from 2D to 3D',
  params,
  starters,
  groupOrder: ['Format', 'Source', 'Layers', 'Pattern', 'Warp', 'Camera', 'Colour', 'Motion'],
  seedGroup: 'Pattern',
  seedWhen: on, // the Variation seed only matters to the Offset pattern
  defaultSeed: offset.defaultSeed,
  starterSet: 5, // bump when the presets change
  render,
};
