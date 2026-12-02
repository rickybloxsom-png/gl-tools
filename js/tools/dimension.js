// Dimension: the Offset pattern in 3D. Every Offset control and preset works here; the
// rectangles it makes are lifted onto planes (split by layer, band, band group or tone),
// pushed apart in depth and sideways, given thickness, and seen through an orbiting camera.
// Everything is drawn as flat polygons, so it exports to PNG, SVG and video like Offset.

import { clamp, mulberry32, TAU, makeNoise } from '../util.js';
import offset, { layout } from './steps.js';

const DEG = Math.PI / 180;
const multi = (P) => P.split !== 'none' && (P.split === 'layers' || (P.planes ?? 2) > 1);
const ordered = (P) => ['bands', 'groups', 'tone'].includes(P.split);
const spatial = (P) => P.split === 'regions' || P.split === 'smooth';
const isCorridor = (P) => P.surface === 'corridor';

const params3d = [
  // Planes
  { key: 'split', label: 'Split into planes', type: 'select', ui: 'grid', group: 'Planes', essential: true, rerender: true, default: 'layers',
    options: [['layers', 'Stripes / shape'], ['bands', 'Bands'], ['groups', 'Band groups'], ['tone', 'Tone'], ['elements', 'Every element'], ['regions', 'Regions'], ['smooth', 'Smooth']] },
  // How many distinct depths: 1 = flat, more = finer, up to every element on its own depth.
  { key: 'planes', label: 'Planes', type: 'range', min: 1, max: 64, step: 1, group: 'Planes', essential: true, default: 24, when: (P) => P.split !== 'layers' && P.split !== 'none' },
  { key: 'regionSize', label: 'Region size', type: 'range', min: 0.05, max: 1, step: 0.01, unit: '%', group: 'Planes', essential: true, default: 0.25, when: spatial },
  { key: 'spreadZ', label: 'Depth spread', type: 'range', min: 0, max: 3, step: 0.01, group: 'Planes', essential: true, default: 0.4, when: multi },
  { key: 'spreadX', label: 'Sideways spread', type: 'range', min: -2, max: 2, step: 0.01, snap: [0], group: 'Planes', essential: true, default: 0.1, when: multi },
  { key: 'spreadY', label: 'Vertical spread', type: 'range', min: -2, max: 2, step: 0.01, snap: [0], group: 'Planes', default: 0, when: multi },
  { key: 'order', label: 'Plane order', type: 'select', ui: 'segmented', group: 'Planes', default: 'stack', when: (P) => multi(P) && ordered(P),
    options: [['stack', 'Stack'], ['alternate', 'Alternate'], ['random', 'Random'], ['wave', 'Wave']] },
  { key: 'thickness', label: 'Thickness', type: 'range', min: 0, max: 0.4, step: 0.002, group: 'Planes', essential: true, default: 0.02 },
  { key: 'edge', label: 'Edge light', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Planes', default: 0.6 },
  { key: 'heightTone', label: 'Tone by height', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Planes', default: 0, when: multi },
  { key: 'paths', label: 'Pathways', type: 'toggle', group: 'Planes', essential: true, rerender: true, default: false },
  { key: 'pathsOn', label: 'Pathways on', type: 'select', ui: 'segmented', group: 'Planes', default: 'shape', when: (P) => P.paths,
    options: [['shape', 'Shapes'], ['all', 'Everything']] },
  { key: 'pathColor', label: 'Pathway colour', type: 'color', group: 'Planes', default: '#ffffff', when: (P) => P.paths },
  { key: 'pathX', label: 'Pathway offset x', type: 'range', min: -0.2, max: 0.2, step: 0.002, snap: [0], group: 'Planes', essential: true, default: -0.02, when: (P) => P.paths },
  { key: 'pathY', label: 'Pathway offset y', type: 'range', min: -0.2, max: 0.2, step: 0.002, snap: [0], group: 'Planes', essential: true, default: 0.02, when: (P) => P.paths },
  { key: 'pathDepth', label: 'Pathway depth', type: 'range', min: 0, max: 0.5, step: 0.002, group: 'Planes', default: 0.03, when: (P) => P.paths },
  { key: 'base', label: 'Base plane', type: 'toggle', group: 'Planes', default: false },

  // Camera
  { key: 'surface', label: 'Surface', type: 'select', ui: 'segmented', group: 'Camera', essential: true, rerender: true, default: 'plane',
    options: [['plane', 'Plane'], ['corridor', 'Corridor']] },
  { key: 'corridorLength', label: 'Corridor length', type: 'range', min: 1, max: 8, step: 0.05, unit: '×', group: 'Camera', default: 3, when: isCorridor },
  { key: 'rotY', label: 'Orbit', type: 'range', min: -180, max: 180, step: 1, unit: '°', snap: [-180, -90, -45, 0, 45, 90, 180], quickStep: 90, group: 'Camera', essential: true, default: -20 },
  { key: 'rotX', label: 'Tilt', type: 'range', min: -90, max: 90, step: 1, unit: '°', snap: [-90, -45, 0, 45, 90], group: 'Camera', essential: true, default: 45 },
  { key: 'rotZ', label: 'Roll', type: 'range', min: -180, max: 180, step: 1, unit: '°', snap: [-90, 0, 90], quickStep: 90, group: 'Camera', default: 0 },
  { key: 'persp', label: 'Perspective', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Camera', essential: true, default: 0.5 },
  { key: 'zoom', label: 'Zoom', type: 'range', min: 0.2, max: 4, step: 0.01, unit: '×', snap: [1], group: 'Camera', essential: true, default: 0.85 },
  { key: 'panX', label: 'Pan x', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },
  { key: 'panY', label: 'Pan y', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },
  { key: 'depthFade', label: 'Depth fade', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Camera', default: 0.2 },

  // Motion (Offset's drift controls follow)
  { key: 'orbit', label: 'Orbit speed', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Motion', default: 0.15 },
  { key: 'sway', label: 'Tilt sway', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Motion', default: 0 },
];

// Offset's own controls, with Dimension's 3D controls in front.
const params = [...params3d, ...offset.params];

// ---------- presets: Offset's, each with a 3D treatment ----------

const LOOKS = {
  Steps: { split: 'layers', spreadZ: 0.3, spreadX: 0.06, spreadY: -0.03, thickness: 0.03, edge: 0.7, paths: true, pathX: -0.03, pathY: 0.03, pathDepth: 0.05,
    fill: '#9d9d98', rotY: -24, rotX: 48, persp: 0.55, zoom: 0.85, orbit: 0.1 },
  Scatter: { split: 'elements', planes: 64, spreadZ: 0.16, spreadX: 0, spreadY: 0, thickness: 0, surface: 'corridor', corridorLength: 4,
    bg: '#f5f4f3', ink: '#cfcfcb', fill: '#f5f4f3', rotY: 0, rotX: 0, persp: 0.9, zoom: 0.6, depthFade: 0.9, orbit: 0 },
  'Shape fill': { split: 'tone', planes: 24, spreadZ: 0.45, spreadX: 0.04, spreadY: 0, thickness: 0.012, edge: 0.5, heightTone: 0.35,
    rotY: 28, rotX: 38, persp: 0.5, zoom: 1.05, orbit: 0.12 },
  Lines: { split: 'bands', planes: 22, order: 'wave', spreadZ: 0.9, spreadX: 0, spreadY: 0, thickness: 0.01, edge: 0.4,
    rotY: -30, rotX: 52, persp: 0.6, zoom: 0.8, orbit: 0.1 },
  Pinched: { split: 'smooth', planes: 10, regionSize: 0.35, spreadZ: 0.9, spreadX: 0.3, spreadY: 0, thickness: 0, edge: 0.3, depthFade: 0.4,
    rotY: 35, rotX: 25, persp: 0.55, zoom: 0.8, orbit: 0.08 },
  Modular: { split: 'regions', planes: 6, regionSize: 0.16, spreadZ: 0.5, spreadX: 0, spreadY: 0, thickness: 0.035, edge: 0.75, heightTone: 0.5,
    paths: true, pathColor: '#ffffff', pathX: -0.02, pathY: 0.02, pathDepth: 0.05, ink: '#b4b4b0', fill: '#7a7a77', bg: '#dadad8',
    rotY: -8, rotX: 42, persp: 0.6, zoom: 0.85, orbit: 0.06 },
  Interference: { split: 'elements', planes: 12, spreadZ: 0.7, spreadX: -0.06, spreadY: 0.04, thickness: 0.008, edge: 0.5, heightTone: 0.3,
    rotY: 40, rotX: 58, persp: 0.5, zoom: 0.82, orbit: 0.1 },
  Scanlines: { split: 'bands', planes: 19, order: 'stack', spreadZ: 0.8, spreadX: 0.2, spreadY: 0, thickness: 0.006, edge: 0.4,
    rotY: 52, rotX: 14, persp: 0.6, zoom: 0.78, orbit: 0.08 },
};

const starters = offset.starters.map((st) => ({ label: st.label, params: { ...st.params, ...(LOOKS[st.label] || {}) } }));

// ---------- colour ----------

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mixCache = new Map();
function mix(a, b, t) {
  if (t <= 0) return a;
  const key = `${a}${b}${t}`;
  let c = mixCache.get(key);
  if (c) return c;
  const A = hex(a), B = hex(b);
  c = `#${A.map((v, i) => Math.round(v + (B[i] - v) * clamp(t, 0, 1)).toString(16).padStart(2, '0')).join('')}`;
  if (mixCache.size > 4000) mixCache.clear();
  mixCache.set(key, c);
  return c;
}
const q8 = (v) => Math.round(v * 8) / 8;

// ---------- planes ----------

const noises = new Map();
function noiseFor(seed) {
  if (!noises.has(seed)) noises.set(seed, makeNoise(seed * 4999 + 11));
  return noises.get(seed);
}

/** Position of plane idx (of n) between -0.5 and 0.5, by the chosen order. */
function planePos(P, idx, n) {
  if (n <= 1) return 0;
  switch (P.order) {
    case 'alternate': return idx % 2 ? 0.5 : -0.5;
    case 'random': return mulberry32((P.seed | 0) * 977 + idx * 131 + 3)() - 0.5;
    case 'wave': return 0.5 * Math.sin((TAU * idx) / n);
    default: return idx / (n - 1) - 0.5;
  }
}

// Surfaces: local (u, v, h) on the frame → world, and back. h is height off the surface.
const SURFACES = {
  plane: { toWorld: (u, v, h) => [u, v, -h], toLocal: ([x, y, z]) => [x, y, -z] },
  floor: { toWorld: (u, v, h, L) => [u, -1 + h, v * L], toLocal: ([x, y, z], L) => [x, z / L, y + 1] },
  ceiling: { toWorld: (u, v, h, L) => [u, 1 - h, v * L], toLocal: ([x, y, z], L) => [x, z / L, 1 - y] },
};

// Side shading per face direction (-u, +u, -v, +v), so blocks read as solid.
const SIDE_SHADE = [0.55, 0.85, 1, 0.35];

// ---------- render ----------

function render(p, P, env) {
  const { w, h } = env;
  const t = env.t || 0;
  p.clear(env.transparent ? null : P.bg);
  const L = layout(P, env);
  if (L.status !== 'ok') return { status: L.status };

  // Camera
  const ax = (P.rotX + Math.sin(t * 1.1) * (P.sway || 0) * 14) * DEG;
  const ay = (P.rotY + t * (P.orbit || 0) * 30) * DEG;
  const az = (P.rotZ || 0) * DEG;
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
  const rot = (x, y, z) => {
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy; // orbit
    const y2 = y * cx - z1 * sx, z2 = y * sx + z1 * cx; // tilt
    return [x1 * cz - y2 * sz, x1 * sz + y2 * cz, z2]; // roll
  };
  const S = (Math.min(w, h) / 2) * P.zoom;
  const ortho = !(P.persp > 0.001);
  const D = ortho ? 1e6 : 2.6 / P.persp;
  const near = -D * 0.96;
  const ox = w / 2 + (P.panX * w) / 2;
  const oy = h / 2 + (P.panY * h) / 2;
  // Camera position in world space (inverse of the rotation applied to (0, 0, -D)).
  const cam = [D * cx * sy, -D * sx, -D * cx * cy];

  // Frame pixels → surface units: the short side spans -1…1.
  const S0 = Math.min(w, h) / 2;
  const corridor = isCorridor(P);
  const CL = P.corridorLength || 3;
  const surfaces = corridor ? ['floor', 'ceiling'] : ['plane'];

  // Where each rect sits between the back (-0.5) and front (0.5) of the spread.
  const B = L.bands;
  const per = Math.max(1, L.groupRows);
  const toneLevels = P.toneSteps >= 2 ? P.toneSteps : 5;
  const ordinal = (idx, n) => planePos(P, idx, n);
  const hash = (a, b2, c) => { const x = Math.sin(a * 12.9898 + b2 * 78.233 + c * 37.719 + (P.seed | 0) * 0.618) * 43758.5453; return x - Math.floor(x); };
  const N = P.split === 'smooth' ? noiseFor(P.seed | 0) : null;
  const rs = Math.max(0.02, P.regionSize || 0.25);
  let rawPos;
  switch (P.split) {
    case 'layers': rawPos = (kind) => (kind ? 0.5 : -0.5); break;
    case 'bands': rawPos = (kind, b) => ordinal(b, B); break;
    case 'groups': rawPos = (kind, b) => ordinal(Math.floor(b / per), Math.ceil(B / per)); break;
    case 'tone': rawPos = (kind, b, tone) => ordinal(kind === 0 && tone < 0.01 ? 0 : 1 + Math.round(clamp(tone, 0, 1) * (toneLevels - 1)), toneLevels + 1); break;
    // Every element: its own depth, fixed to its band and stripe so it holds still while the pattern drifts.
    case 'elements': rawPos = (kind, b, tone, c) => hash(b, c, kind) - 0.5; break;
    // Regions: one depth per patch of the frame. Smooth: rolling hills.
    case 'regions': rawPos = (kind, b, tone, c, u, v) => hash(Math.floor(u / (rs * 2)), Math.floor(v / (rs * 2)), 3) - 0.5; break;
    case 'smooth': rawPos = (kind, b, tone, c, u, v) => clamp(N.fbm(u / (rs * 2), v / (rs * 2), 0.5, 3) * 1.6, -0.5, 0.5); break;
    default: rawPos = () => 0;
  }
  // Planes: snap to that many depths (1 = flat).
  const levels = P.split === 'layers' ? 2 : P.split === 'none' ? 1 : Math.max(1, P.planes | 0 || 1);
  const snap = levels <= 1 ? () => 0 : (q) => Math.round((q + 0.5) * (levels - 1)) / (levels - 1) - 0.5;

  // Items: [u0, v0, u1, v1, level, colour]
  const items = [];
  const thick = Math.max(0, P.thickness || 0);
  let lvMin = Infinity, lvMax = -Infinity;
  // Shapes = the filled areas (or, with the pattern inside the shape, the marks that make it).
  const inside = P.placement === 'inside' && P.source !== 'generate';
  const isShape = (kind, tone) => (kind === 1 ? true : inside || tone > 0.5);
  const addRects = (R, M, kind, col) => {
    for (let i = 0, j = 0; i < R.length; i += 4, j += 3) {
      if (R[i + 2] < 0.3 || R[i + 3] < 0.3) continue;
      const uc = (R[i] + R[i + 2] / 2 - w / 2) / S0, vc = (h / 2 - R[i + 1] - R[i + 3] / 2) / S0;
      const q = snap(rawPos(kind, M[j], M[j + 1], M[j + 2], uc, vc));
      const du = q * (P.spreadX || 0), dv = q * (P.spreadY || 0), lv = q * (P.spreadZ || 0);
      const u0 = (R[i] - w / 2) / S0 + du, u1 = (R[i] + R[i + 2] - w / 2) / S0 + du;
      const v1 = (h / 2 - R[i + 1]) / S0 + dv, v0 = (h / 2 - R[i + 1] - R[i + 3]) / S0 + dv;
      items.push([u0, v0, u1, v1, lv, col, isShape(kind, M[j + 1])]);
      lvMin = Math.min(lvMin, lv);
      lvMax = Math.max(lvMax, lv);
    }
  };
  addRects(L.inkR, L.inkM, 0, P.ink);
  addRects(L.fillR, L.fillM, 1, P.fill);
  if (!items.length && !P.base) return { status: 'ok' };
  if (!isFinite(lvMin)) lvMin = lvMax = 0;

  // Tone by height: higher planes darker (or lighter).
  const span = lvMax - lvMin;
  if (P.heightTone && span > 1e-6) {
    const toward = P.heightTone > 0 ? '#000000' : '#ffffff';
    for (const it of items) it[5] = mix(it[5], toward, q8(Math.abs(P.heightTone) * 0.55 * ((it[4] - lvMin) / span)));
  }
  // Pathways: a light copy of every shape just behind it, nudged sideways, so it peeks out as a rim.
  if (P.paths) {
    const k = items.length;
    for (let i = 0; i < k; i++) {
      const [u0, v0, u1, v1, lv, , shape] = items[i];
      if (P.pathsOn !== 'all' && !shape) continue;
      items.push([u0 + P.pathX, v0 + P.pathY, u1 + P.pathX, v1 + P.pathY, lv - P.pathDepth, P.pathColor]);
    }
  }
  if (P.base) {
    const a = w / S0 / 2, b = h / S0 / 2, m = 0.15;
    items.push([-a - m, -b - m, a + m, b + m, lvMin - Math.max(0.04, P.pathDepth || 0, span * 0.15), mix(P.bg, P.ink, 0.07)]);
  }

  // Polygon output: clip to the near plane, project, batch by colour.
  const project = (pts) => {
    // Sutherland–Hodgman against Z = near
    let out = pts;
    if (!ortho && pts.some((q) => q[2] < near)) {
      out = [];
      for (let i = 0; i < pts.length; i++) {
        const A = pts[i], Bp = pts[(i + 1) % pts.length];
        const ain = A[2] >= near, bin = Bp[2] >= near;
        if (ain) out.push(A);
        if (ain !== bin) {
          const k = (near - A[2]) / (Bp[2] - A[2]);
          out.push([A[0] + (Bp[0] - A[0]) * k, A[1] + (Bp[1] - A[1]) * k, near]);
        }
      }
      if (out.length < 3) return null;
    }
    const flat = [];
    for (const [X, Y, Z] of out) {
      const f = ortho ? 1 : D / (D + Z);
      flat.push(ox + X * f * S, oy - Y * f * S);
    }
    return flat;
  };

  // Depth fade: by each item's distance from the camera, in 8 steps (precomputed per colour).
  const fade = P.depthFade || 0;
  const fadeRamps = new Map();
  const faded = (col, d) => {
    let r = fadeRamps.get(col);
    if (!r) fadeRamps.set(col, (r = Array.from({ length: 9 }, (_, k) => mix(col, P.bg, (fade * 0.9 * k) / 8))));
    return r[Math.round(d * 8)];
  };

  for (const sname of surfaces) {
    const sf = SURFACES[sname];
    const toW = (u, v, hh) => rot(...sf.toWorld(u, v, hh, CL));
    const [cu, cv, ch] = sf.toLocal(cam, CL);

    // Item depth range for fading
    let zMin = Infinity, zMax = -Infinity;
    const zs = new Float64Array(items.length);
    if (fade > 0) {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const z = toW((it[0] + it[2]) / 2, (it[1] + it[3]) / 2, it[4])[2];
        zs[i] = z;
        zMin = Math.min(zMin, z);
        zMax = Math.max(zMax, z);
      }
    }
    const zSpan = Math.max(1e-6, zMax - zMin);

    // Group by level; draw levels furthest from the camera (along the surface normal) first.
    const levels = new Map();
    items.forEach((it, i) => {
      const key = Math.round(it[4] * 1e4);
      let g = levels.get(key);
      if (!g) levels.set(key, (g = { lv: it[4], list: [] }));
      g.list.push(i);
    });
    const order = [...levels.values()].sort((a, b) => Math.abs(b.lv - thick / 2 - ch) - Math.abs(a.lv - thick / 2 - ch));

    for (const g of order) {
      const top = g.lv, bot = g.lv - thick;
      const capH = ch >= top ? top : bot;
      const capVisible = ch >= top || ch <= bot;
      const sides = new Map();
      const caps = new Map();
      const put = (map, col, poly) => {
        if (!poly) return;
        let inX = false, inY = false;
        for (let k = 0; k < poly.length; k += 2) {
          if (poly[k] > -2 && poly[k] < w + 2) inX = true;
          if (poly[k + 1] > -2 && poly[k + 1] < h + 2) inY = true;
        }
        if (!inX || !inY) return;
        let l = map.get(col);
        if (!l) map.set(col, (l = []));
        l.push(poly);
      };
      for (const i of g.list) {
        const [u0, v0, u1, v1, , col0] = items[i];
        const col = fade > 0 ? faded(col0, (zs[i] - zMin) / zSpan) : col0;
        if (thick > 1e-5) {
          const side = (k, a, b) => {
            const c = mix(col, P.edge >= 0 ? '#ffffff' : '#000000', q8(Math.abs(P.edge || 0) * SIDE_SHADE[k]));
            put(sides, c, project([toW(a[0], a[1], bot), toW(b[0], b[1], bot), toW(b[0], b[1], top), toW(a[0], a[1], top)]));
          };
          if (cu < u0) side(0, [u0, v0], [u0, v1]);
          if (cu > u1) side(1, [u1, v0], [u1, v1]);
          if (cv < v0) side(2, [u0, v0], [u1, v0]);
          if (cv > v1) side(3, [u0, v1], [u1, v1]);
        }
        if (capVisible || thick <= 1e-5) {
          const c = ch >= top || thick <= 1e-5 ? col : mix(col, '#000000', 0.12);
          put(caps, c, project([toW(u0, v0, capH), toW(u1, v0, capH), toW(u1, v1, capH), toW(u0, v1, capH)]));
        }
      }
      for (const [c, l] of sides) p.polys(l, c, 1);
      for (const [c, l] of caps) p.polys(l, c, 1);
    }
  }
  return { status: 'ok' };
}

export default {
  id: 'dimension',
  name: 'Dimension',
  locked: false, // true shows it as 'Coming soon' in the switcher
  tagline: 'Offset patterns split onto planes in 3D',
  params,
  starters,
  groupOrder: ['Format', 'Planes', 'Camera', 'Source', 'Pattern', 'Warp', 'Composition', 'Colour', 'Motion'],
  seedGroup: 'Pattern',
  defaultSeed: offset.defaultSeed,
  starterSet: 3,
  // Drag on the canvas to orbit (x → Orbit, y → Tilt).
  orbitDrag: { x: 'rotY', y: 'rotX' },
  acceptsMedia: offset.acceptsMedia,
  isVideo: offset.isVideo,
  render,
};
