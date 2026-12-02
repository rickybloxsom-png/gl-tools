// Data Form — renders a 3D form (built-in botanical / architecture / terrain, an uploaded image
// as relief, or an uploaded OBJ / GLB model) as a flat shaded surface, a point cloud, or both,
// with optional numeric data labels and technical annotations. All output is 2D primitives,
// so it exports to PNG, SVG and video.

import { clamp, mulberry32, TAU, makeNoise } from '../util.js';

const MONO = '"SF Mono", "IBM Plex Mono", Menlo, Consolas, monospace';
const SANS = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const DEG = Math.PI / 180;

const isImg = (P) => P.source === 'image';
const isModel = (P) => P.source === 'model';
const showsSurface = (P) => P.form === 'surface' || P.form === 'hybrid';
const showsPoints = (P) => P.form === 'points' || P.form === 'hybrid' || P.form === 'lidar';
const SAMPLE = 'asset:assets/sample-portrait.svg';

const params = [
  // Source
  { key: 'source', label: 'Source', type: 'select', ui: 'grid', group: 'Source', essential: true, rerender: true, default: 'image',
    options: [['image', 'Image'], ['model', '3D model'], ['botanical', 'Botanical'], ['terrain', 'Terrain']] },
  { key: 'image', label: 'Image', type: 'media', accept: 'image/*', group: 'Source', essential: true, default: SAMPLE, when: isImg },
  { key: 'model', label: '3D model', type: 'media', accept: '.obj,.glb,model/gltf-binary,model/obj', group: 'Source', essential: true, default: null, when: isModel },
  { key: 'relief', label: 'Relief', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Source', essential: true, default: 0.45, when: isImg },
  { key: 'cutoff', label: 'Background cut-off', type: 'range', min: 0, max: 0.95, step: 0.01, unit: '%', group: 'Source', essential: true, default: 0.5, when: isImg },
  { key: 'invert', label: 'Invert brightness', type: 'toggle', group: 'Source', default: false, when: isImg },
  { key: 'detail', label: 'Detail', type: 'range', min: 0.2, max: 1, step: 0.01, unit: '%', group: 'Source', default: 0.6 },

  // Render
  { key: 'form', label: 'Effect', type: 'select', ui: 'grid', group: 'Render', essential: true, default: 'lidar', rerender: true,
    options: [['surface', 'Flat'], ['points', 'Points'], ['hybrid', 'Flat + points'], ['lidar', 'LiDAR'], ['xray', 'X-ray'], ['mri', 'MRI']] },
  { key: 'scanRows', label: 'Scan rows', type: 'range', min: 10, max: 220, step: 1, group: 'Render', essential: true, default: 90, when: (P) => P.form === 'lidar' },
  { key: 'scanBeam', label: 'Scan beam', type: 'toggle', group: 'Render', default: true, when: (P) => P.form === 'lidar' },
  { key: 'xrayPalette', label: 'Palette', type: 'select', ui: 'segmented', group: 'Render', essential: true, default: 'mono',
    when: (P) => P.form === 'xray' && isImg(P), options: [['mono', 'Mono'], ['colour', 'Colour']] },
  { key: 'xrayDensity', label: 'Density', type: 'range', min: 0, max: 1.5, step: 0.01, unit: '%', group: 'Render', essential: true, default: 0.8, when: (P) => P.form === 'xray' && isImg(P) },
  { key: 'grain', label: 'Grain', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Render', default: 0.35, when: (P) => P.form === 'xray' && isImg(P) },
  { key: 'streaks', label: 'Scan streaks', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Render', default: 0.3, when: (P) => P.form === 'xray' && isImg(P) },
  { key: 'xrayEdge', label: 'Edge definition', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Render', essential: true, default: 0.6, when: (P) => P.form === 'xray' },
  { key: 'xrayBody', label: 'Body density', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Render', default: 0.3, when: (P) => P.form === 'xray' && !isImg(P) },
  { key: 'sliceCount', label: 'Slices', type: 'range', min: 4, max: 80, step: 1, group: 'Render', essential: true, default: 30, when: (P) => P.form === 'mri' },
  { key: 'labels', label: 'Data labels', type: 'toggle', group: 'Render', essential: true, default: true, rerender: true },
  { key: 'annotations', label: 'Technical annotations', type: 'toggle', group: 'Render', essential: true, default: false, rerender: true },
  { key: 'lines', label: 'Structure lines', type: 'toggle', group: 'Render', default: true },
  { key: 'contours', label: 'Contours', type: 'toggle', group: 'Render', default: false, rerender: true },

  // Data
  { key: 'valueSource', label: 'Value', type: 'select', ui: 'grid', group: 'Data', default: 'height', when: (P) => P.labels,
    options: [['height', 'Height'], ['depth', 'Depth'], ['brightness', 'Brightness'], ['path', 'Path'], ['noise', 'Noise']] },
  { key: 'vmin', label: 'Range from', type: 'range', min: -100, max: 100, step: 0.01, snap: [0], group: 'Data', default: 0, when: (P) => P.labels },
  { key: 'vmax', label: 'Range to', type: 'range', min: -100, max: 100, step: 0.01, snap: [1], group: 'Data', default: 1, when: (P) => P.labels },
  { key: 'precision', label: 'Decimals', type: 'range', min: 0, max: 4, step: 1, group: 'Data', essential: true, default: 2, when: (P) => P.labels },
  { key: 'labelDensity', label: 'Label density', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Data', essential: true, default: 0.45, when: (P) => P.labels },
  { key: 'minSpacing', label: 'Minimum spacing', type: 'range', min: 4, max: 90, step: 1, group: 'Data', default: 24, when: (P) => P.labels },
  { key: 'callouts', label: 'Callouts', type: 'range', min: 0, max: 12, step: 1, group: 'Data', default: 5, when: (P) => P.annotations },

  // Type
  { key: 'font', label: 'Typeface', type: 'select', ui: 'segmented', group: 'Type', default: 'mono', when: (P) => P.labels || P.annotations,
    options: [['mono', 'Mono'], ['sans', 'Helvetica']] },
  { key: 'fontSize', label: 'Font size', type: 'range', min: 5, max: 36, step: 0.5, group: 'Type', essential: true, default: 12, when: (P) => P.labels },
  { key: 'tracking', label: 'Tracking', type: 'range', min: -1, max: 4, step: 0.05, group: 'Type', default: 0.5, when: (P) => P.labels },
  { key: 'labelOpacity', label: 'Label opacity', type: 'range', min: 0.05, max: 1, step: 0.01, unit: '%', group: 'Type', default: 0.96, when: (P) => P.labels },
  { key: 'knockout', label: 'Background knockout', type: 'toggle', group: 'Type', default: true, when: (P) => P.labels },

  // Structure
  { key: 'surfaceOpacity', label: 'Surface opacity', type: 'range', min: 0.05, max: 1, step: 0.01, unit: '%', group: 'Structure', essential: true, default: 0.7, when: showsSurface },
  { key: 'shading', label: 'Shading', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Structure', default: 0.6, when: showsSurface },
  { key: 'pointSize', label: 'Point size', type: 'range', min: 0.3, max: 8, step: 0.1, group: 'Structure', essential: true, default: 1.6, when: showsPoints },
  { key: 'pointDensity', label: 'Point density', type: 'range', min: 0.05, max: 1, step: 0.01, unit: '%', group: 'Structure', default: 0.7, when: (P) => P.form === 'points' || P.form === 'hybrid' },
  { key: 'lineWeight', label: 'Line weight', type: 'range', min: 0.2, max: 5, step: 0.05, group: 'Structure', default: 0.65, when: (P) => P.lines || P.contours },
  { key: 'lineOpacity', label: 'Line opacity', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Structure', default: 0.6, when: (P) => P.lines || P.contours },
  { key: 'contourCount', label: 'Contour count', type: 'range', min: 2, max: 40, step: 1, group: 'Structure', default: 12, when: (P) => P.contours },

  // Camera
  { key: 'orbit', label: 'Orbit', type: 'range', min: -180, max: 180, step: 1, unit: '°', snap: [-90, 0, 90], quickStep: 90, group: 'Camera', essential: true, default: 0 },
  { key: 'elevation', label: 'Elevation', type: 'range', min: -80, max: 80, step: 1, unit: '°', snap: [0], group: 'Camera', essential: true, default: 8 },
  { key: 'zoom', label: 'Zoom', type: 'range', min: 0.3, max: 3, step: 0.01, unit: '×', snap: [1], group: 'Camera', essential: true, default: 1 },
  { key: 'persp', label: 'Perspective', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Camera', default: 0.35 },
  { key: 'panX', label: 'Pan x', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },
  { key: 'panY', label: 'Pan y', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },

  // Atmosphere
  { key: 'depthFade', label: 'Depth fade', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Atmosphere', default: 0.4 },
  { key: 'title', label: 'Annotation title', type: 'textarea', group: 'Atmosphere', default: 'SCAN / 001', when: (P) => P.annotations },

  // Colour
  { key: 'bg', label: 'Background', type: 'color', group: 'Colour', essential: true, default: '#030504' },
  { key: 'ink', label: 'Ink', type: 'color', group: 'Colour', essential: true, default: '#f5f4f3' },
  { key: 'accent', label: 'Accent', type: 'color', group: 'Colour', default: '#c8f23c', when: (P) => P.annotations || P.form === 'lidar' || P.form === 'mri' },

  // Motion
  { key: 'behaviour', label: 'Animation', type: 'select', ui: 'segmented', group: 'Motion', default: 'still',
    options: [['still', 'Still'], ['reveal', 'Reveal'], ['count', 'Count up'], ['pulse', 'Pulse']] },
  { key: 'speed', label: 'Orbit speed', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Motion', default: 0.15 },
];

// ---------- presets ----------

const DARK = { bg: '#030504', ink: '#f5f4f3', accent: '#c8f23c' };
const starters = [
  { label: 'LiDAR scan', params: { ...DARK, source: 'image', image: SAMPLE, cutoff: 0.5, relief: 0.5, form: 'lidar', scanRows: 90,
    scanBeam: true, pointSize: 1.6, labels: false, annotations: true, title: 'LIDAR / 001', callouts: 3, lines: false, contours: false,
    orbit: -28, elevation: 8, zoom: 1, persp: 0.45, depthFade: 0.45, aspect: '1:1', speed: 0.15, seed: 7 } },
  { label: 'X-ray', params: { bg: '#f5f4f3', ink: '#030504', accent: '#c8f23c', source: 'image', image: SAMPLE, cutoff: 0.5, relief: 0.2,
    form: 'xray', xrayDensity: 0.8, xrayEdge: 0.5, grain: 0.35, streaks: 0.3, xrayBody: 0.35,
    labels: false, annotations: false, lines: false, contours: false, orbit: 0, elevation: 0, zoom: 1.1, persp: 0, depthFade: 0,
    aspect: '1:1', speed: 0, seed: 7 } },
  { label: 'X-ray colour', params: { bg: '#030504', ink: '#f5f4f3', accent: '#c8f23c', source: 'image', image: SAMPLE, cutoff: 0.5,
    relief: 0.2, form: 'xray', xrayPalette: 'colour', xrayDensity: 0.75, xrayEdge: 0.6, grain: 0.2, streaks: 0.15,
    labels: false, annotations: false, lines: false, contours: false, orbit: 0, elevation: 0, zoom: 1.1, persp: 0, depthFade: 0,
    aspect: '1:1', speed: 0, seed: 7 } },
  { label: 'MRI', params: { ...DARK, source: 'image', image: SAMPLE, cutoff: 0.5, relief: 0.35, form: 'mri', sliceCount: 30, lineWeight: 0.7,
    labels: false, annotations: true, title: 'SLICE / 030', callouts: 2, lines: false, contours: false, orbit: -18, elevation: 16,
    zoom: 1, persp: 0.4, depthFade: 0.35, aspect: '1:1', speed: 0.1, seed: 7 } },
  { label: 'Point cloud', params: { ...DARK, source: 'image', image: SAMPLE, cutoff: 0.5, relief: 0.5, form: 'points', pointSize: 1.4,
    pointDensity: 0.85, labels: false, annotations: false, lines: false, contours: false, orbit: -32, elevation: 6, zoom: 1,
    persp: 0.45, depthFade: 0.5, aspect: '1:1', speed: 0.2, seed: 7 } },
  { label: 'Data portrait', params: { ...DARK, source: 'image', image: SAMPLE, cutoff: 0.5, relief: 0.4, form: 'hybrid', surfaceOpacity: 0.35,
    pointSize: 1.1, pointDensity: 0.5, labels: true, valueSource: 'brightness', precision: 2, labelDensity: 0.5, fontSize: 10,
    knockout: true, annotations: true, title: 'SUBJECT / 001', callouts: 5, lines: false, contours: false, orbit: -20, elevation: 6,
    zoom: 1, persp: 0.4, depthFade: 0.3, aspect: '1:1', speed: 0.1, seed: 7 } },
  { label: 'Flat form', params: { ...DARK, source: 'botanical', form: 'surface', labels: true, annotations: false, lines: true, contours: false,
    valueSource: 'height', precision: 2, labelDensity: 0.5, fontSize: 12, knockout: true, surfaceOpacity: 0.6, orbit: 8, elevation: 8,
    zoom: 1.12, persp: 0.35, depthFade: 0.35, aspect: '1:1', speed: 0.1, seed: 7 } },
];

// ---------- geometry ----------
// geo = { pts: [x, y, z, a, s, r1, r2, key] * n, tris: [9 * m], segs: [6 * k], cons: [6 * j] }

const P_STRIDE = 8;

function makeGeo() {
  return { pts: [], tris: [], segs: [], cons: [] };
}

function finish(geo) {
  // Centre and scale everything into roughly [-1, 1].
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  const scan = (arr, stride) => { for (let i = 0; i < arr.length; i += stride) { mnx = Math.min(mnx, arr[i]); mxx = Math.max(mxx, arr[i]); mny = Math.min(mny, arr[i + 1]); mxy = Math.max(mxy, arr[i + 1]); mnz = Math.min(mnz, arr[i + 2]); mxz = Math.max(mxz, arr[i + 2]); } };
  scan(geo.pts, P_STRIDE);
  for (let i = 0; i < geo.tris.length; i += 3) { const x = geo.tris[i], y = geo.tris[i + 1], z = geo.tris[i + 2]; mnx = Math.min(mnx, x); mxx = Math.max(mxx, x); mny = Math.min(mny, y); mxy = Math.max(mxy, y); mnz = Math.min(mnz, z); mxz = Math.max(mxz, z); }
  if (!isFinite(mnx)) return geo;
  const cx = (mnx + mxx) / 2, cy = (mny + mxy) / 2, cz = (mnz + mxz) / 2;
  const sc = 1.8 / Math.max(mxx - mnx, mxy - mny, mxz - mnz, 1e-6);
  const fix3 = (arr, stride) => { for (let i = 0; i < arr.length; i += stride) { arr[i] = (arr[i] - cx) * sc; arr[i + 1] = (arr[i + 1] - cy) * sc; arr[i + 2] = (arr[i + 2] - cz) * sc; } };
  fix3(geo.pts, P_STRIDE);
  fix3(geo.tris, 3);
  fix3(geo.segs, 3);
  fix3(geo.cons, 3);
  if (geo.grid) fix3(geo.grid.pos, 3);
  // Height (0 bottom … 1 top) for labels and reveal.
  geo.yMin = (mny - cy) * sc;
  geo.yMax = (mxy - cy) * sc;
  return geo;
}

function addPoint(g, rng, x, y, z, a, s) {
  g.pts.push(x, y, z, a, s, rng(), rng(), 0);
}

function botanical(rng, detail) {
  const g = makeGeo();
  const stems = 5 + Math.floor(rng() * 3);
  const bez = (a, b, c, t) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
  for (let si = 0; si < stems; si++) {
    const base = [(rng() - 0.5) * 0.25, -1, (rng() - 0.5) * 0.25];
    const top = [(rng() - 0.5) * 1.15, -0.15 + rng() * 1.05, (rng() - 0.5) * 0.5];
    const ctrl = [base[0] + (rng() - 0.5) * 0.5, (base[1] + top[1]) / 2, base[2] + (rng() - 0.5) * 0.4];
    const N = 34;
    let prev = null;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const p = [bez(base[0], ctrl[0], top[0], t), bez(base[1], ctrl[1], top[1], t), bez(base[2], ctrl[2], top[2], t)];
      if (prev) g.segs.push(...prev, ...p);
      if (i % 2 === 0) addPoint(g, rng, ...p, 0.35, t);
      prev = p;
      // Leaves along the stem.
      if (i === Math.round(N * (0.3 + rng() * 0.1)) || i === Math.round(N * (0.55 + rng() * 0.1))) {
        const dir = rng() * TAU, len = 0.18 + rng() * 0.12, wid = len * 0.32, lift = 0.25 + rng() * 0.3;
        const ux = Math.cos(dir), uz = Math.sin(dir);
        const tip = [p[0] + ux * len, p[1] + lift * len, p[2] + uz * len];
        const side = [-uz, 0, ux];
        const M = 8;
        const outline = [];
        for (let k = 0; k <= M; k++) {
          const tt = k / M, wv = Math.sin(Math.PI * tt) * wid;
          const c = [p[0] + (tip[0] - p[0]) * tt, p[1] + (tip[1] - p[1]) * tt, p[2] + (tip[2] - p[2]) * tt];
          outline.push([c[0] + side[0] * wv, c[1] + wv * 0.15, c[2] + side[2] * wv], [c[0] - side[0] * wv, c[1] - wv * 0.15, c[2] - side[2] * wv]);
          if (k % 2 === 1) addPoint(g, rng, ...c, 0.55, t);
        }
        for (let k = 0; k < M; k++) {
          const [a1, b1] = [outline[k * 2], outline[k * 2 + 1]], [a2, b2] = [outline[k * 2 + 2], outline[k * 2 + 3]];
          g.tris.push(...a1, ...a2, ...b1, ...b1, ...a2, ...b2);
        }
        g.segs.push(...p, ...tip);
      }
    }
    // Flower head: two rings of petals around a dome.
    const R = 0.13 + rng() * 0.09;
    for (const [ring, petals, tilt] of [[1, 16, 0.25], [0.62, 12, 0.55]]) {
      for (let k = 0; k < petals; k++) {
        const a = (k / petals) * TAU + ring * 0.4, a1 = a - Math.PI / petals * 0.8, a2 = a + Math.PI / petals * 0.8;
        const r = R * ring;
        const tip = [top[0] + Math.cos(a) * r, top[1] + tilt * r * 0.6, top[2] + Math.sin(a) * r];
        const l = [top[0] + Math.cos(a1) * r * 0.55, top[1] + tilt * r * 0.3, top[2] + Math.sin(a1) * r * 0.55];
        const rr = [top[0] + Math.cos(a2) * r * 0.55, top[1] + tilt * r * 0.3, top[2] + Math.sin(a2) * r * 0.55];
        g.tris.push(...top, ...l, ...tip, ...top, ...tip, ...rr);
        addPoint(g, rng, (top[0] + tip[0]) / 2, (top[1] + tip[1]) / 2, (top[2] + tip[2]) / 2, 0.9, 1);
        addPoint(g, rng, ...tip, 1, 1);
      }
    }
    const dots = Math.round(40 * detail);
    for (let k = 0; k < dots; k++) {
      const a = rng() * TAU, r = Math.sqrt(rng()) * R * 0.5;
      addPoint(g, rng, top[0] + Math.cos(a) * r, top[1] + R * 0.18 * (1 - r / R), top[2] + Math.sin(a) * r, 0.8, 1);
    }
  }
  return g;
}

function architecture(rng, detail) {
  const g = makeGeo();
  let y = 0, w = 0.75, d = 0.55, cx = 0, cz = 0;
  const levels = 5 + Math.floor(rng() * 3);
  const step = 0.05 / Math.max(0.3, detail);
  for (let L = 0; L < levels; L++) {
    const h = 0.18 + rng() * 0.28;
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y0 = y, y1 = y + h;
    const C = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) g.segs.push(...C[a], ...C[b]);
    for (const [a, b, c, e] of [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]]) g.tris.push(...C[a], ...C[b], ...C[c], ...C[a], ...C[c], ...C[e]);
    // Windows on each side face.
    for (let yy = y0 + step * 0.8; yy < y1 - step * 0.4; yy += step) {
      for (let xx = x0 + step * 0.6; xx < x1 - step * 0.3; xx += step) { addPoint(g, rng, xx, yy, z0, L / levels, (yy - y0) / h); addPoint(g, rng, xx, yy, z1, L / levels, (yy - y0) / h); }
      for (let zz = z0 + step * 0.6; zz < z1 - step * 0.3; zz += step) { addPoint(g, rng, x0, yy, zz, L / levels, (yy - y0) / h); addPoint(g, rng, x1, yy, zz, L / levels, (yy - y0) / h); }
    }
    y = y1;
    cx += (rng() - 0.5) * 0.08; cz += (rng() - 0.5) * 0.08;
    w *= 0.72 + rng() * 0.18; d *= 0.72 + rng() * 0.18;
  }
  return g;
}

function heightfield(g, rng, gw, gh, H, mask, levels, opts) {
  // H(i, j) -> height 0..1, mask(i, j) -> bool, opts.xy(i, j) -> [x, z] plane coords
  const at = (i, j) => { const [x, z] = opts.xy(i, j); return [x, H(i, j) * opts.amp, z]; };
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    if (!mask(i, j)) continue;
    const [x, y, z] = at(i, j);
    addPoint(g, rng, x + (rng() - 0.5) * opts.jit, y, z + (rng() - 0.5) * opts.jit, H(i, j), i / gw);
    if (i < gw - 1 && j < gh - 1 && mask(i + 1, j) && mask(i, j + 1) && mask(i + 1, j + 1)) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
      g.tris.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  // Contours (marching squares) at evenly spaced levels.
  for (let l = 1; l <= levels; l++) {
    const lv = l / (levels + 1);
    for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
      if (!(mask(i, j) && mask(i + 1, j) && mask(i, j + 1) && mask(i + 1, j + 1))) continue;
      const a = H(i, j), b = H(i + 1, j), c = H(i + 1, j + 1), d = H(i, j + 1);
      const idx = (a > lv ? 8 : 0) | (b > lv ? 4 : 0) | (c > lv ? 2 : 0) | (d > lv ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const f = (p, q) => (lv - p) / (q - p || 1e-6);
      const E = { t: [i + f(a, b), j], r: [i + 1, j + f(b, c)], b: [i + f(d, c), j + 1], l: [i, j + f(a, d)] };
      const pairs = { 1: [['l', 'b']], 2: [['b', 'r']], 3: [['l', 'r']], 4: [['t', 'r']], 5: [['l', 't'], ['b', 'r']], 6: [['t', 'b']], 7: [['l', 't']],
        8: [['l', 't']], 9: [['t', 'b']], 10: [['t', 'r'], ['l', 'b']], 11: [['t', 'r']], 12: [['l', 'r']], 13: [['b', 'r']], 14: [['l', 'b']] }[idx];
      for (const [e1, e2] of pairs) {
        const [x1, z1] = opts.xyf(...E[e1]), [x2, z2] = opts.xyf(...E[e2]);
        g.cons.push(x1, lv * opts.amp, z1, x2, lv * opts.amp, z2);
      }
    }
  }
}

function terrain(rng, detail, seed, P) {
  const g = makeGeo();
  const N = makeNoise(seed * 31 + 3);
  const G = Math.round(30 + 60 * detail);
  const H = (i, j) => clamp(0.5 + N.fbm((i / G) * 2.2, (j / G) * 2.2, 0.3, 4) * 1.1, 0, 1);
  const xy = (i, j) => [(i / (G - 1)) * 2 - 1, (j / (G - 1)) * 2 - 1];
  heightfield(g, rng, G, G, H, () => true, P.contours ? P.contourCount : 0, { xy, xyf: xy, amp: 0.55, jit: 0.006 });
  return g;
}

function imageRelief(rng, detail, m, P) {
  const g = makeGeo();
  const long = Math.round(60 + 120 * detail);
  const aspect = m.w / m.h;
  const gw = aspect >= 1 ? long : Math.max(8, Math.round(long * aspect));
  const gh = aspect >= 1 ? Math.max(8, Math.round(long / aspect)) : long;
  const c = document.createElement('canvas');
  c.width = gw; c.height = gh;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#fff'; x.fillRect(0, 0, gw, gh);
  x.drawImage(m.el, 0, 0, gw, gh);
  const px = x.getImageData(0, 0, gw, gh).data;
  const lum = new Float32Array(gw * gh);
  for (let i = 0; i < lum.length; i++) {
    const v = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
    lum[i] = P.invert ? v : 1 - v; // density: dark = dense / raised by default
  }
  // Edge strength (Sobel) for the X-ray glow.
  const edge = new Float32Array(gw * gh);
  const L = (i, j) => lum[clamp(j, 0, gh - 1) * gw + clamp(i, 0, gw - 1)];
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const gx = L(i + 1, j - 1) + 2 * L(i + 1, j) + L(i + 1, j + 1) - L(i - 1, j - 1) - 2 * L(i - 1, j) - L(i - 1, j + 1);
    const gy = L(i - 1, j + 1) + 2 * L(i, j + 1) + L(i + 1, j + 1) - L(i - 1, j - 1) - 2 * L(i, j - 1) - L(i + 1, j - 1);
    edge[j * gw + i] = clamp(Math.hypot(gx, gy) * 0.5, 0, 1);
  }
  const H = (i, j) => lum[j * gw + i];
  const mask = (i, j) => H(i, j) > P.cutoff;
  const sx = aspect >= 1 ? 1 : aspect, sy = aspect >= 1 ? 1 / aspect : 1;
  const xy = (i, j) => [(i / (gw - 1) * 2 - 1) * sx, (1 - j / (gh - 1) * 2) * sy];
  const amp = P.relief * 0.6;
  const levels = P.form === 'mri' ? P.sliceCount : P.contours ? P.contourCount : 0;
  heightfield(g, rng, gw, gh, H, mask, levels, { xy, xyf: xy, amp, jit: 0 });
  // Grid positions (picture upright: x across, y up, relief towards the viewer).
  const pos = new Float32Array(gw * gh * 3);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const [px2, pz2] = xy(i, j), o = (j * gw + i) * 3;
    pos[o] = px2; pos[o + 1] = H(i, j) * amp; pos[o + 2] = pz2;
  }
  g.grid = { gw, gh, lum, edge, pos, cutoff: P.cutoff };
  const upright = (arr, stride) => { for (let i = 0; i < arr.length; i += stride) { const y = arr[i + 1], z = arr[i + 2]; arr[i + 1] = z; arr[i + 2] = -y; } };
  upright(g.pts, P_STRIDE); upright(g.tris, 3); upright(g.cons, 3); upright(pos, 3);
  return g;
}

/** Horizontal cross-sections through a triangle mesh (MRI slices for 3D sources). */
function sliceMesh(T, n, yMin, yMax) {
  const out = [];
  for (let l = 1; l <= n; l++) {
    const y0 = yMin + ((yMax - yMin) * l) / (n + 1);
    for (let o = 0; o < T.length; o += 9) {
      const ys = [T[o + 1], T[o + 4], T[o + 7]];
      if (Math.min(...ys) > y0 || Math.max(...ys) < y0) continue;
      const hit = [];
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
        const ya = ys[a], yb = ys[b];
        if ((ya - y0) * (yb - y0) > 0 || ya === yb) continue;
        const k = (y0 - ya) / (yb - ya);
        hit.push(T[o + a * 3] + k * (T[o + b * 3] - T[o + a * 3]), y0, T[o + a * 3 + 2] + k * (T[o + b * 3 + 2] - T[o + a * 3 + 2]));
      }
      if (hit.length >= 6) out.push(...hit.slice(0, 6));
    }
  }
  return out;
}

// ---- 3D models (OBJ / GLB) ----

function parseOBJ(text) {
  const v = [], idx = [];
  for (const line of text.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') v.push(+p[1], +p[2], +p[3]);
    else if (p[0] === 'f') {
      const ids = p.slice(1).map((s) => { const n = parseInt(s.split('/')[0], 10); return n < 0 ? v.length / 3 + n : n - 1; });
      for (let k = 1; k < ids.length - 1; k++) idx.push(ids[0], ids[k], ids[k + 1]);
    }
  }
  return { positions: v, indices: idx };
}

function parseGLB(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file');
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const binStart = 20 + jsonLen + 8;
  const read = (ai) => {
    const a = json.accessors[ai], bv = json.bufferViews[a.bufferView];
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType];
    const off = binStart + (bv.byteOffset || 0) + (a.byteOffset || 0);
    const stride = bv.byteStride || n * T.BYTES_PER_ELEMENT;
    const out = new Array(a.count * n);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) {
      const o = off + i * stride + k * T.BYTES_PER_ELEMENT;
      out[i * n + k] = T === Float32Array ? dv.getFloat32(o, true) : T === Uint32Array ? dv.getUint32(o, true) : T === Uint16Array ? dv.getUint16(o, true) : dv.getUint8(o);
    }
    return out;
  };
  const positions = [], indices = [];
  for (const mesh of json.meshes || []) for (const prim of mesh.primitives) {
    if (prim.mode != null && prim.mode !== 4) continue;
    const base = positions.length / 3;
    const pos = read(prim.attributes.POSITION);
    positions.push(...pos);
    const ind = prim.indices != null ? read(prim.indices) : Array.from({ length: pos.length / 3 }, (_, i) => i);
    for (const i of ind) indices.push(base + i);
  }
  return { positions, indices };
}

const modelCache = new Map();
function modelGeo(rng, detail, m) {
  let mesh = modelCache.get(m.url);
  if (!mesh) {
    mesh = /\.glb$/i.test(m.name) || new Uint32Array(m.buffer.slice(0, 4))[0] === 0x46546c67
      ? parseGLB(m.buffer) : parseOBJ(new TextDecoder().decode(m.buffer));
    modelCache.set(m.url, mesh);
  }
  const g = makeGeo();
  const { positions: V, indices: I } = mesh;
  const triCount = I.length / 3;
  const keep = Math.max(1, Math.ceil(triCount / 40000)); // decimate very heavy meshes
  const areas = [];
  let total = 0;
  for (let t = 0; t < triCount; t += keep) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const A = [V[a], V[a + 1], V[a + 2]], B = [V[b], V[b + 1], V[b + 2]], C = [V[c], V[c + 1], V[c + 2]];
    g.tris.push(...A, ...B, ...C);
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    const ar = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    total += ar;
    areas.push(total);
  }
  // Points scattered over the surface, proportional to area.
  const n = Math.round(1500 + 6000 * detail);
  const tris = g.tris;
  for (let k = 0; k < n && areas.length; k++) {
    const r = rng() * total;
    let lo = 0, hi = areas.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (areas[mid] < r) lo = mid + 1; else hi = mid; }
    let u = rng(), v = rng();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const o = lo * 9;
    const p = [0, 1, 2].map((d) => tris[o + d] + u * (tris[o + 3 + d] - tris[o + d]) + v * (tris[o + 6 + d] - tris[o + d]));
    addPoint(g, rng, ...p, 0.5, k / n);
  }
  return g;
}

let geoCache = { key: null, geo: null };
function getGeo(P, env) {
  const id = isImg(P) ? P.image : isModel(P) ? P.model : null;
  let m = null;
  if (isImg(P) || isModel(P)) {
    m = id ? env.media(id) : null;
    if (!m || m.status !== 'ready') return { status: m ? m.status : 'empty' };
    if (isModel(P) && m.kind !== 'model') return { status: 'empty' };
  }
  const key = JSON.stringify([P.source, id, P.seed, P.detail, P.relief, P.cutoff, P.invert, P.contours && P.contourCount, P.form === 'mri' && P.sliceCount]);
  if (geoCache.key !== key) {
    const rng = mulberry32((P.seed | 0) * 977 + 13);
    let g;
    if (P.source === 'architecture') g = architecture(rng, P.detail);
    else if (P.source === 'terrain') g = terrain(rng, P.detail, P.seed | 0, P);
    else if (isImg(P)) g = imageRelief(rng, P.detail, m, P);
    else if (isModel(P)) g = modelGeo(rng, P.detail, m);
    else g = botanical(rng, P.detail);
    finish(g);
    // MRI on 3D sources: true slices through the mesh.
    if (P.form === 'mri' && !g.grid && g.tris.length) g.slices = sliceMesh(g.tris, P.sliceCount, g.yMin, g.yMax);
    // Reveal order: bottom to top with a little noise.
    const span = Math.max(1e-6, g.yMax - g.yMin);
    for (let i = 0; i < g.pts.length; i += P_STRIDE) g.pts[i + 7] = ((g.pts[i + 1] - g.yMin) / span) * 0.85 + g.pts[i + 5] * 0.15;
    geoCache = { key, geo: g };
  }
  return { geo: geoCache.geo, status: 'ok' };
}

// ---------- colour ----------

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function mix(a, b, t) {
  const A = hex(a), B = hex(b);
  return `#${A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

// False-colour scan palette: violet-blue → blue → cyan → green → yellow → orange.
const SCAN_STOPS = [[0, [52, 40, 150]], [0.22, [88, 98, 222]], [0.42, [70, 150, 235]], [0.6, [90, 215, 200]], [0.76, [190, 235, 110]], [0.9, [245, 215, 70]], [1, [240, 110, 60]]];
function lut(v) {
  for (let i = 1; i < SCAN_STOPS.length; i++) {
    const [p1, c1] = SCAN_STOPS[i];
    if (v <= p1) {
      const [p0, c0] = SCAN_STOPS[i - 1];
      const t = (v - p0) / (p1 - p0);
      return c0.map((c, k) => Math.round(c + (c1[k] - c) * t));
    }
  }
  return SCAN_STOPS[SCAN_STOPS.length - 1][1];
}

// ---------- X-ray (images): a radiograph-style raster ----------
// Ink at per-pixel opacity: denser (darker) areas are more opaque, edges are defined,
// with film grain and faint scan streaks. Transparent where empty, so any background works.
const xrayCache = new Map();
function xrayRaster(m, P) {
  const key = JSON.stringify([m.url, P.ink, P.xrayPalette, P.xrayDensity, P.xrayEdge, P.grain, P.streaks, P.invert, P.cutoff, P.seed]);
  const hit = xrayCache.get(key);
  if (hit) return hit;
  const long = 1100;
  const a = m.w / m.h;
  const W = a >= 1 ? long : Math.round(long * a), H = a >= 1 ? Math.round(long / a) : long;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  x.drawImage(m.el, 0, 0, W, H);
  const src = x.getImageData(0, 0, W, H).data;
  const d = new Float32Array(W * H);
  const lo = P.cutoff;
  for (let i = 0; i < d.length; i++) {
    const l = (0.2126 * src[i * 4] + 0.7152 * src[i * 4 + 1] + 0.0722 * src[i * 4 + 2]) / 255;
    const v = P.invert ? l : 1 - l;
    d[i] = clamp((v - lo) / (1 - lo), 0, 1);
  }
  const rng = mulberry32((P.seed | 0) * 71 + 3);
  const col = new Float32Array(W), row = new Float32Array(H);
  for (let i = 0; i < W; i++) col[i] = (rng() - 0.5) * (rng() < 0.15 ? 2.2 : 0.6);
  for (let j = 0; j < H; j++) row[j] = (rng() - 0.5) * 0.4;
  const [ir, ig, ib] = [1, 3, 5].map((k) => parseInt(P.ink.slice(k, k + 2), 16));
  const out = x.createImageData(W, H);
  const colour = P.xrayPalette === 'colour';
  const D = (i, j) => d[clamp(j, 0, H - 1) * W + clamp(i, 0, W - 1)];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i;
    const gx = D(i + 1, j - 1) + 2 * D(i + 1, j) + D(i + 1, j + 1) - D(i - 1, j - 1) - 2 * D(i - 1, j) - D(i - 1, j + 1);
    const gy = D(i - 1, j + 1) + 2 * D(i, j + 1) + D(i + 1, j + 1) - D(i - 1, j - 1) - 2 * D(i, j - 1) - D(i + 1, j - 1);
    const e = Math.min(1, Math.hypot(gx, gy) * 0.35);
    let al = P.xrayDensity * Math.pow(d[k], 1.15) * 0.82 + P.xrayEdge * e * 0.9;
    if (al > 0.004) al += (P.streaks * (col[i] + row[j]) * 0.06 + (rng() - 0.5) * P.grain * 0.12) * (0.4 + al);
    if (colour) {
      // False-colour scan: density (plus edges) picks the colour, opacity rises quickly.
      const [cr, cg, cb] = lut(clamp(al * 1.3 + e * 0.4, 0, 1));
      out.data[k * 4] = cr; out.data[k * 4 + 1] = cg; out.data[k * 4 + 2] = cb;
      out.data[k * 4 + 3] = Math.round(clamp(al * 3.6, 0, 1) * 255);
    } else {
      out.data[k * 4] = ir; out.data[k * 4 + 1] = ig; out.data[k * 4 + 2] = ib;
      out.data[k * 4 + 3] = Math.round(clamp(al, 0, 1) * 255);
    }
  }
  x.putImageData(out, 0, 0);
  const r = { canvas: c, W, H, _href: null, get href() { return (this._href ||= c.toDataURL('image/png')); } };
  if (xrayCache.size > 6) xrayCache.clear();
  xrayCache.set(key, r);
  return r;
}

// ---------- render ----------

function render(p, P, env) {
  const { w, h } = env;
  const t = env.t || 0;
  p.clear(env.transparent ? null : P.bg);
  const { geo, status } = getGeo(P, env);
  if (!geo) return { status };

  const s = Math.min(w, h) / 1080;
  const ay = (P.orbit + t * P.speed * 30) * DEG, ax = P.elevation * DEG;
  const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
  const rot = (x, y, z) => {
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
    return [x1, y * cx - z1 * sx, y * sx + z1 * cx];
  };
  const S = Math.min(w, h) * 0.42 * P.zoom;
  const D = P.persp > 0.001 ? 3 / P.persp : Infinity;
  const ox = w / 2 + (P.panX * w) / 2, oy = h / 2 + (P.panY * h) / 2;
  const proj = (x, y, z) => {
    const [X, Y, Z] = rot(x, y, z);
    const f = D === Infinity ? 1 : D / (D + Z);
    return [ox + X * f * S, oy - Y * f * S, Z, f];
  };
  const fadeAt = (Z) => 1 - P.depthFade * clamp((Z + 1.2) / 2.4, 0, 1) * 0.9;
  const q = (a) => Math.round(clamp(a, 0, 1) * 20) / 20;

  // Animation
  const cycle = (t * (0.08 + P.speed * 0.25)) % 1.25;
  const progress = P.behaviour === 'reveal' ? clamp(cycle / 1.0, 0, 1) : 1;
  const counting = P.behaviour === 'count' ? clamp(t * (0.1 + P.speed * 0.4), 0, 1) : 1;
  const pulse = (k) => (P.behaviour === 'pulse' ? 0.55 + 0.45 * Math.sin(t * 2.4 - k * 9) : 1);

  // 1. Flat surface, depth-sorted and shaded per face.
  if (showsSurface(P) && geo.tris.length) {
    const T = geo.tris, m = T.length / 9;
    const faces = [];
    const L = [-0.4, 0.75, -0.55];
    for (let i = 0; i < m; i++) {
      const o = i * 9;
      const a = proj(T[o], T[o + 1], T[o + 2]), b = proj(T[o + 3], T[o + 4], T[o + 5]), c = proj(T[o + 6], T[o + 7], T[o + 8]);
      const ny = ((T[o + 1] + T[o + 4] + T[o + 7]) / 3 - geo.yMin) / Math.max(1e-6, geo.yMax - geo.yMin);
      if (ny > progress + 0.02) continue;
      // Face normal in camera space for lighting.
      const A = rot(T[o], T[o + 1], T[o + 2]), B = rot(T[o + 3], T[o + 4], T[o + 5]), C = rot(T[o + 6], T[o + 7], T[o + 8]);
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      let nx = uy * vz - uz * vy, nyy = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, nyy, nz) || 1;
      nx /= nl; nyy /= nl; nz /= nl;
      if (nz > 0) { nx = -nx; nyy = -nyy; nz = -nz; } // two-sided
      const light = clamp(nx * L[0] + nyy * L[1] + nz * L[2], 0, 1);
      const tone = Math.round((0.35 + 0.65 * (1 - P.shading + P.shading * light)) * 10) / 10;
      faces.push([(a[2] + b[2] + c[2]) / 3, [a[0], a[1], b[0], b[1], c[0], c[1]], tone]);
    }
    faces.sort((u, v) => v[0] - u[0]);
    let batch = null;
    const flush = () => { if (batch) p.polys(batch.list, batch.col, batch.alpha); batch = null; };
    for (const [Z, pts, tone] of faces) {
      const col = mix(P.bg, P.ink, tone * 0.85);
      const alpha = q(P.surfaceOpacity * fadeAt(Z));
      if (!batch || batch.col !== col || batch.alpha !== alpha) { flush(); batch = { col, alpha, list: [] }; }
      batch.list.push(pts);
    }
    flush();
  }

  const ySpan = Math.max(1e-6, geo.yMax - geo.yMin);
  const bucketDraw = (buckets, draw) => { for (const [al, list] of [...buckets].sort((a, b) => a[0] - b[0])) draw(list, al); };

  // Effects ---------------------------------------------------------------
  if (P.form === 'xray') {
    // Dense areas glow faintly; edges glow strongly. Images use the pixel grid,
    // 3D sources use a fresnel-like silhouette glow on the faces.
    const buckets = new Map();
    const put = (al, poly) => { if (!buckets.has(al)) buckets.set(al, []); buckets.get(al).push(poly); };
    if (geo.grid && env.media(P.image)?.status === 'ready') {
      // Radiograph raster drawn on the picture plane through the camera.
      const R = xrayRaster(env.media(P.image), P);
      const { gw, gh, pos } = geo.grid;
      const xL = pos[0], xR = pos[(gw - 1) * 3], yT = pos[1 + 0], yB = pos[(gh - 1) * gw * 3 + 1];
      const cxw = (xL + xR) / 2, cyw = (yT + yB) / 2, hw = (xR - xL) / 2, hh = (yT - yB) / 2;
      const q0 = proj(cxw, cyw, 0), qx = proj(cxw + hw, cyw, 0), qy = proj(cxw, cyw + hh, 0);
      const m = [(qx[0] - q0[0]) / (R.W / 2), (qx[1] - q0[1]) / (R.W / 2), -(qy[0] - q0[0]) / (R.H / 2), -(qy[1] - q0[1]) / (R.H / 2), q0[0], q0[1]];
      p.imageM(R.canvas, m, R.W, R.H, 1, p.parts ? R.href : undefined);
    } else if (geo.grid) {
      const { gw, gh, lum, edge, pos } = geo.grid;
      const step = gw > 150 ? 2 : 1;
      for (let j = 0; j < gh - step; j += step) for (let i = 0; i < gw - step; i += step) {
        const o = j * gw + i;
        const body = lum[o] > geo.grid.cutoff ? (lum[o] - geo.grid.cutoff) / Math.max(0.05, 1 - geo.grid.cutoff) : 0;
        const v = clamp(P.xrayBody * (0.25 + body) * (body > 0 ? 0.8 : 0) + P.xrayEdge * edge[o] * 2.4 - 0.04, 0, 1);
        if (v < 0.03) continue;
        const c = [o, o + step, o + step * gw + step, o + step * gw].map((k) => proj(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]));
        if (((pos[o * 3 + 1] - geo.yMin) / ySpan) > progress + 0.02) continue;
        put(q(v * fadeAt(c[0][2])), [c[0][0], c[0][1], c[1][0], c[1][1], c[2][0], c[2][1], c[3][0], c[3][1]]);
      }
    } else {
      const T = geo.tris;
      const faces = [];
      for (let o = 0; o < T.length; o += 9) {
        const A = rot(T[o], T[o + 1], T[o + 2]), B = rot(T[o + 3], T[o + 4], T[o + 5]), C = rot(T[o + 6], T[o + 7], T[o + 8]);
        const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const facing = Math.abs(nz) / (Math.hypot(nx, ny, nz) || 1);
        const v = clamp(Math.pow(1 - facing, 2) * P.xrayEdge * 0.9 + P.xrayBody * 0.08, 0, 1);
        if (v < 0.02) continue;
        const a = proj(T[o], T[o + 1], T[o + 2]), b = proj(T[o + 3], T[o + 4], T[o + 5]), c = proj(T[o + 6], T[o + 7], T[o + 8]);
        put(q(v * fadeAt((a[2] + b[2] + c[2]) / 3)), [a[0], a[1], b[0], b[1], c[0], c[1]]);
      }
    }
    bucketDraw(buckets, (list, al) => p.polys(list, P.ink, al));
  }

  if (P.form === 'mri') {
    // Stacked cross-sections: brightness contours on images, true slices through 3D meshes,
    // over a faint body fill.
    if (geo.grid) {
      const { gw, gh, lum, pos } = geo.grid;
      const fill = new Map();
      const step = gw > 150 ? 2 : 1;
      for (let j = 0; j < gh - step; j += step) for (let i = 0; i < gw - step; i += step) {
        const o = j * gw + i;
        if (lum[o] <= geo.grid.cutoff) continue;
        const c = [o, o + step, o + step * gw + step, o + step * gw].map((k) => proj(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]));
        const al = q(0.12 * lum[o] * fadeAt(c[0][2]));
        if (!fill.has(al)) fill.set(al, []);
        fill.get(al).push([c[0][0], c[0][1], c[1][0], c[1][1], c[2][0], c[2][1], c[3][0], c[3][1]]);
      }
      bucketDraw(fill, (list, al) => p.polys(list, P.ink, al));
    }
    const SL = geo.grid ? geo.cons : geo.slices || [];
    const buckets = new Map();
    for (let i = 0; i < SL.length; i += 6) {
      const a = proj(SL[i], SL[i + 1], SL[i + 2]), b = proj(SL[i + 3], SL[i + 4], SL[i + 5]);
      const al = q(0.85 * fadeAt((a[2] + b[2]) / 2));
      if (!buckets.has(al)) buckets.set(al, []);
      buckets.get(al).push(a[0], a[1], b[0], b[1]);
    }
    bucketDraw(buckets, (list, al) => p.lines(list, P.ink, Math.max(0.4, P.lineWeight * s * 1.2), al));
  }

  if (P.form === 'lidar') {
    // Scan rows of depth-shaded points; a bright beam sweeps through.
    const beam = P.scanBeam ? (0.62 + t * 0.12 * (0.4 + P.speed * 2)) % 1 : -1;
    const buckets = new Map(), hot = [];
    const dot = (X, Y, Z, f, ny) => {
      if (ny > progress + 0.01) return;
      const r = Math.max(0.35, P.pointSize * s * f * 0.75);
      if (beam >= 0 && Math.abs(ny - beam) < 0.012) { hot.push(X, Y, r * 1.5); return; }
      const near = beam >= 0 ? clamp(1 - Math.abs(ny - beam) * 6, 0, 1) * 0.35 : 0;
      const al = q(fadeAt(Z) * (0.85 + near));
      if (!buckets.has(al)) buckets.set(al, []);
      buckets.get(al).push(X, Y, r);
    };
    if (geo.grid) {
      const { gw, gh, lum, pos } = geo.grid;
      const step = Math.max(1, Math.round(gh / P.scanRows));
      for (let j = 0; j < gh; j += step) for (let i = 0; i < gw; i++) {
        const o = j * gw + i;
        if (lum[o] <= geo.grid.cutoff) continue;
        const [X, Y, Z, f] = proj(pos[o * 3], pos[o * 3 + 1], pos[o * 3 + 2]);
        dot(X, Y, Z, f, (pos[o * 3 + 1] - geo.yMin) / ySpan);
      }
    } else {
      const G0 = geo.pts;
      for (let o = 0; o < G0.length; o += P_STRIDE) {
        const ny = (G0[o + 1] - geo.yMin) / ySpan;
        if ((ny * P.scanRows) % 1 > 0.3) continue; // keep thin horizontal slabs
        const [X, Y, Z, f] = proj(G0[o], G0[o + 1], G0[o + 2]);
        dot(X, Y, Z, f, ny);
      }
    }
    bucketDraw(buckets, (list, al) => p.circles(list, P.ink, al));
    if (hot.length) p.circles(hot, P.accent, 1);
  }

  // 2. Structure lines and contours.
  const lineSets = [];
  if (P.lines && geo.segs.length) lineSets.push(geo.segs);
  if (P.contours && geo.cons.length && P.form !== 'mri') lineSets.push(geo.cons);
  for (const L of lineSets) {
    const buckets = new Map();
    for (let i = 0; i < L.length; i += 6) {
      const ny = ((L[i + 1] + L[i + 4]) / 2 - geo.yMin) / Math.max(1e-6, geo.yMax - geo.yMin);
      if (ny > progress + 0.02) continue;
      const a = proj(L[i], L[i + 1], L[i + 2]), b = proj(L[i + 3], L[i + 4], L[i + 5]);
      const al = q(P.lineOpacity * fadeAt((a[2] + b[2]) / 2));
      if (!buckets.has(al)) buckets.set(al, []);
      buckets.get(al).push(a[0], a[1], b[0], b[1]);
    }
    for (const [al, list] of buckets) p.lines(list, P.ink, Math.max(0.3, P.lineWeight * s), al);
  }

  // 3. Points.
  const G = geo.pts, n = G.length / P_STRIDE;
  const scr = [];
  for (let i = 0; i < n; i++) {
    const o = i * P_STRIDE;
    if (G[o + 7] > progress) continue;
    const [X, Y, Z, f] = proj(G[o], G[o + 1], G[o + 2]);
    if (X < -20 || Y < -20 || X > w + 20 || Y > h + 20) continue;
    scr.push([i, X, Y, Z, f]);
  }
  if (P.form === 'points' || P.form === 'hybrid') {
    const buckets = new Map();
    for (const [i, X, Y, Z, f] of scr) {
      if (G[i * P_STRIDE + 6] > P.pointDensity) continue;
      const al = q(fadeAt(Z) * pulse(G[i * P_STRIDE + 7]));
      if (!buckets.has(al)) buckets.set(al, []);
      buckets.get(al).push(X, Y, Math.max(0.35, P.pointSize * s * f * 0.75));
    }
    for (const [al, list] of [...buckets].sort((a, b) => a[0] - b[0])) p.circles(list, P.ink, al);
  }

  // 4. Data labels: nearest first, spaced on a grid so they don't collide.
  const fam = P.font === 'sans' ? SANS : MONO;
  const span = Math.max(1e-6, geo.yMax - geo.yMin);
  const noise = P.valueSource === 'noise' ? makeNoise((P.seed | 0) + 5) : null;
  const valueOf = (i, Z) => {
    const o = i * P_STRIDE;
    switch (P.valueSource) {
      case 'depth': return 1 - clamp((Z + 1.2) / 2.4, 0, 1);
      case 'brightness': return G[o + 3];
      case 'path': return G[o + 4];
      case 'noise': return clamp(0.5 + noise.noise3(G[o] * 2, G[o + 1] * 2, G[o + 2] * 2 + t * 0.2) * 0.9, 0, 1);
      default: return (G[o + 1] - geo.yMin) / span;
    }
  };
  const fmt = (v) => (P.vmin + (P.vmax - P.vmin) * v * counting).toFixed(P.precision | 0);
  if (P.labels) {
    const fs = P.fontSize * s;
    const cell = Math.max(4, P.minSpacing * s);
    const used = new Set();
    const cand = scr.filter(([i]) => G[i * P_STRIDE + 5] < P.labelDensity).sort((a, b) => a[3] - b[3]);
    const cw = fs * (P.font === 'sans' ? 0.56 : 0.62) + P.tracking * s;
    let count = 0;
    const knock = [], texts = [];
    for (const [i, X, Y, Z] of cand) {
      if (count > 1400) break;
      const txt = fmt(valueOf(i, Z));
      const tw = txt.length * cw;
      const gx = Math.floor(X / cell), gy = Math.floor(Y / cell);
      const span2 = Math.max(1, Math.ceil(tw / cell));
      let free = true;
      for (let k = 0; k < span2 && free; k++) if (used.has(`${gx + k},${gy}`)) free = false;
      if (!free) continue;
      for (let k = 0; k < span2; k++) used.add(`${gx + k},${gy}`);
      const x0 = X + fs * 0.35;
      if (P.knockout) knock.push(x0 - fs * 0.15, Y - fs * 0.62, tw + fs * 0.3, fs * 1.2);
      texts.push([txt, x0, Y, q(P.labelOpacity * fadeAt(Z) * pulse(G[i * P_STRIDE + 7]))]);
      count++;
    }
    if (knock.length) p.rects(knock, P.bg, 0.92);
    for (const [txt, x0, Y, al] of texts) p.text(txt, x0, Y, { size: fs, family: fam, fill: P.ink, opacity: al, baseline: 'middle', tracking: P.tracking * s });
  }

  // 5. Technical annotations: frame marks, corner labels and accent callouts.
  if (P.annotations) {
    const fs = 11 * s, m = 28 * s, tick = 10 * s;
    const o = { size: fs, family: fam, fill: P.ink, opacity: 0.7, tracking: 0.4 * s };
    p.lines([m, m, m + tick, m, m, m, m, m + tick, w - m, m, w - m - tick, m, w - m, m, w - m, m + tick,
      m, h - m, m + tick, h - m, m, h - m, m, h - m - tick, w - m, h - m, w - m - tick, h - m, w - m, h - m, w - m, h - m - tick], P.ink, Math.max(0.6, s), 0.7);
    p.text(String(P.title || '').toUpperCase(), m + tick + 8 * s, m + fs * 0.4, { ...o, baseline: 'middle' });
    p.text(`${w} × ${h}`, m + tick + 8 * s, h - m - fs * 0.4, { ...o, baseline: 'middle' });
    p.text(`${scr.length.toLocaleString()} POINTS`, w - m - tick - 8 * s, h - m - fs * 0.4, { ...o, align: 'right', baseline: 'middle' });
    // Callouts: accent marker on a point, leader line, value tag.
    const rng = mulberry32((P.seed | 0) * 53 + 1);
    const pool = scr.filter(([, X, Y]) => X > w * 0.12 && X < w * 0.88 && Y > h * 0.12 && Y < h * 0.88);
    const N = Math.min(P.callouts | 0, pool.length);
    for (let k = 0; k < N; k++) {
      const [i, X, Y, Z] = pool[Math.floor(rng() * pool.length)];
      const dx = (rng() < 0.5 ? -1 : 1) * (40 + rng() * 60) * s, dy = (rng() - 0.5) * 90 * s;
      const mk = 7 * s;
      p.rects([X - mk / 2, Y - mk / 2, mk, mk], P.accent);
      p.lines([X, Y, X + dx, Y + dy], P.ink, Math.max(0.6, s * 0.9), 0.9);
      const txt = fmt(valueOf(i, Z));
      const tw = txt.length * fs * 0.64 + 10 * s;
      const bx = dx > 0 ? X + dx : X + dx - tw;
      p.rects([bx, Y + dy - fs * 0.85, tw, fs * 1.7], P.ink);
      p.text(txt, bx + 5 * s, Y + dy, { size: fs, family: fam, fill: P.bg, baseline: 'middle', tracking: 0.3 * s });
    }
  }
  return { status: 'ok' };
}

export default {
  id: 'dataform',
  name: 'Data Form',
  locked: true, // shown as 'Coming soon' in the switcher; set to false to open it up
  tagline: 'Turn forms, images and 3D models into points, surfaces and data',
  params,
  starters,
  groupOrder: ['Format', 'Source', 'Render', 'Data', 'Type', 'Structure', 'Camera', 'Atmosphere', 'Colour', 'Motion'],
  seedGroup: 'Source',
  starterSet: 2, // bumped when presets change before release
  acceptsMedia: (file) => {
    if (/\.(obj|glb)$/i.test(file.name)) return { param: 'model', patch: { source: 'model' }, kind: 'model' };
    if (file.type.startsWith('image')) return { param: 'image', patch: { source: 'image' }, kind: 'image' };
    return null;
  },
  render,
};
