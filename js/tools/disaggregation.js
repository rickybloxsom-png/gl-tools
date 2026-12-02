// Disaggregation: one shape (live type, a square, a circle or a crosshair) built from a stack of
// identical layers. Looking straight down (2D) the layers line up into a single flat shape; turning
// the camera down to eye level (3D) pulls the stack apart into separate planes in perspective.
// Everything is drawn as flat polygons, so it exports to PNG, SVG and video like the other tools.

import { clamp, TAU } from '../util.js';

const DEG = Math.PI / 180;
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const isText = (P) => P.shape === 'text';
const isCross = (P) => P.shape === 'crosshair';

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

  // Camera
  { key: 'view', label: '2D ↔ 3D', type: 'range', min: 0, max: 1, step: 0.005, unit: '%', snap: [0, 0.5, 1], group: 'Camera', essential: true, default: 0 },
  { key: 'orbit', label: 'Orbit', type: 'range', min: -180, max: 180, step: 1, unit: '°', snap: [-90, -45, 0, 45, 90], quickStep: 45, group: 'Camera', default: 0 },
  { key: 'persp', label: 'Perspective', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Camera', default: 0.56 },
  { key: 'panX', label: 'Pan x', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },
  { key: 'panY', label: 'Pan y', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },

  // Colour
  { key: 'bg', label: 'Background', type: 'color', group: 'Colour', essential: true, default: '#030504' },
  { key: 'fill', label: 'Layers', type: 'color', group: 'Colour', essential: true, default: '#ffffff' },

  // Motion (play the stage, or export video)
  { key: 'flip', label: '2D ↔ 3D cycle', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Motion', default: 0 },
  { key: 'spin', label: 'Orbit speed', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Motion', default: 0 },
];

// ---------- presets ----------

const starters = [
  { label: '2D view', params: { shape: 'square', aspect: '16:9', view: 0 } },
  { label: '3D view', params: { shape: 'square', aspect: '16:9', view: 1 } },
  { label: 'Type', params: { shape: 'text', text: 'Gimlet', aspect: '16:9', size: 0.4, view: 0.72, layers: 5, spacing: 0.42 } },
  { label: 'Circle', params: { shape: 'circle', aspect: '1:1', size: 0.5, view: 0.85, layers: 9, spacing: 0.26 } },
  { label: 'Crosshair', params: { shape: 'crosshair', aspect: '1:1', size: 0.5, view: 0.7, orbit: 35, layers: 5, spacing: 0.42, arm: 0.18 } },
  { label: 'Cycle', params: { shape: 'square', aspect: '16:9', view: 0, flip: 0.35 } },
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
  const reach = Math.hypot(1.4, ((n - 1) / 2) * gap + 0.01);
  const pk = (P.persp || 0) * view;
  const D = pk > 0.001 ? Math.max(2.6 / pk, reach * 1.6) : Infinity;
  const ox = w / 2 + (P.panX * w) / 2, oy = h / 2 + (P.panY * h) / 2;

  const project = (pts, hh) => {
    const out = new Array(pts.length);
    for (let i = 0; i < pts.length; i += 2) {
      const u = pts[i] * cy - pts[i + 1] * sy, v = pts[i] * sy + pts[i + 1] * cy;
      const ys = v * sp - hh * cp; // screen y, down
      const z = v * cp + hh * sp; // toward the camera
      const f = D === Infinity ? 1 : D / (D - z);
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
  const tone = (i) => {
    const edgeOn = 1 - open[i] / maxOpen; // 0 = the most open layer, 1 = seen on its edge
    const pos = n > 1 ? i / (n - 1) : 0.5; // 0 top … 1 bottom
    const lit = P.light >= 0 ? pos : 1 - pos; // 1 = nearest the light
    const dark = P.shading * (0.78 * edgeOn) + Math.abs(P.light || 0) * 0.16 * (1 - lit);
    return mix(P.fill, P.bg, dark);
  };

  // Painter's order: layers furthest from the camera's height first.
  const order = [...Array(n).keys()].sort((a, b) => Math.abs(camH - H(b)) - Math.abs(camH - H(a)));
  for (const i of order) {
    const hh = H(i);
    p.polys(polys.map((pts) => project(pts, hh)), tone(i), 1);
  }
  return { status: 'ok' };
}

export default {
  id: 'disaggregation',
  name: 'Disaggregation',
  locked: false, // true shows it as 'Coming soon' in the switcher
  tagline: 'Type and shapes split into stacked layers, from 2D to 3D',
  params,
  starters,
  groupOrder: ['Format', 'Source', 'Layers', 'Camera', 'Colour', 'Motion'],
  seedGroup: 'Hidden', // no randomness here, so the shared Variation control stays out of the panel
  starterSet: 2, // bump when the presets change
  render,
};
