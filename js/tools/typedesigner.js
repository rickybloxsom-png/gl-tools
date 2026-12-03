// Type Designer: live type filled with a grid of shapes, built from a stack of layers (after
// Disaggregation). Every layer carries the same text; the grid's cells are shared out between the
// layers, and each layer draws its cells with its own shape, size, rotation and colour. Looking
// straight down (2D) the layers add up to one set of letters; turning to 3D pulls them apart.
// Shape size is a share of the cell, so it changes independently of the grid's density.

import { clamp, TAU, makeNoise } from '../util.js';

const DEG = Math.PI / 180;
const MAX_LAYERS = 6;

// ---------- fonts ----------
// Replica and Replica Mono ship in assets/fonts (trial licences: internal testing only).

const FONTS = {
  replica: { family: 'GL Replica', files: [
    [300, 'normal', 'ReplicaTrial-Light'], [300, 'italic', 'ReplicaTrial-LightItalic'],
    [400, 'normal', 'ReplicaTrial-Regular'], [400, 'italic', 'ReplicaTrial-Italic'],
    [700, 'normal', 'ReplicaTrial-Bold'], [700, 'italic', 'ReplicaTrial-BoldItalic'],
    [900, 'normal', 'ReplicaTrial-Heavy'], [900, 'italic', 'ReplicaTrial-HeavyItalic'],
  ] },
  mono: { family: 'GL Replica Mono', files: [[400, 'normal', 'Replica-Mono']] },
  // ABC Connect Nail is a dot-matrix face: every letter is round dots on one grid, so it's read
  // dot by dot (see fontGrid) instead of traced. Units per em: dot columns every 84 from the glyph
  // origin, rows every 104 from 38 above the baseline, 7 rows to the cap height.
  connect: { family: 'GL Connect', files: [[400, 'normal', 'ABCConnectUnlicensedTrial-Nail']],
    grid: { pitchX: 0.084, pitchY: 0.104, x0: 0.084, y0: 0.038, rows: 7 } },
  helvetica: { family: 'Helvetica Neue', files: [] }, // system font, nothing to load
};
const fontState = new Map(); // "family|weight|style" -> 'loading' | 'ready' | 'failed'
let fontsAdded = false;
let fontArrived = false; // a face just finished loading: draw once more

function addFonts() {
  if (fontsAdded || typeof FontFace === 'undefined') return;
  fontsAdded = true;
  for (const f of Object.values(FONTS)) {
    for (const [weight, style, file] of f.files) {
      document.fonts.add(new FontFace(f.family, `url(assets/fonts/${file}.otf) format("opentype")`, { weight: String(weight), style }));
    }
  }
}

function fontSpec(P) {
  const f = FONTS[P.font] || FONTS.replica;
  const single = P.font === 'mono' || P.font === 'connect'; // one style only
  const weight = P.font === 'replica' ? Number(P.weight) : single ? 400 : Number(P.weight) >= 700 ? 700 : 400;
  const style = P.italic && !single ? 'italic' : 'normal';
  const fallback = P.font === 'mono' ? 'ui-monospace, Menlo, monospace' : '"Helvetica Neue", Helvetica, Arial, sans-serif';
  return { family: f.family, weight, style, grid: f.grid || null, css: (px) => `${style} ${weight} ${px}px "${f.family}", ${fallback}`, key: `${f.family}|${weight}|${style}`, local: !f.files.length };
}

/** 'ready' once the face is usable; starts loading it the first time it's asked for. */
function fontReady(spec) {
  if (spec.local) return 'ready';
  addFonts();
  const st = fontState.get(spec.key);
  if (st) return st;
  fontState.set(spec.key, 'loading');
  document.fonts.load(spec.css(100), 'Aa')
    .then((faces) => fontState.set(spec.key, faces.length ? 'ready' : 'failed'))
    .catch(() => fontState.set(spec.key, 'failed'))
    .finally(() => { fontArrived = true; gridCache.key = null; });
  return 'loading';
}

// ---------- shapes ----------
// Each shape is a list of rings (flat x,y arrays) in a cell of side 1 centred on 0. A second,
// reversed ring cuts a hole (non-zero fill).

const circle = (r, n = 28, rev = false) => {
  const a = [];
  for (let i = 0; i < n; i++) { const t = ((rev ? -i : i) / n) * TAU; a.push(r * Math.cos(t), r * Math.sin(t)); }
  return a;
};
const SHAPES = {
  square: [[-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]],
  circle: [circle(0.5)],
  diamond: [[0, -0.5, 0.5, 0, 0, 0.5, -0.5, 0]],
  triangle: [[0, -0.5, 0.5, 0.4, -0.5, 0.4]],
  cross: [[-0.16, -0.5, 0.16, -0.5, 0.16, -0.16, 0.5, -0.16, 0.5, 0.16, 0.16, 0.16, 0.16, 0.5, -0.16, 0.5, -0.16, 0.16, -0.5, 0.16, -0.5, -0.16, -0.16, -0.16]],
  ring: [circle(0.5), circle(0.27, 28, true)],
  frame: [[-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5], [-0.27, -0.27, -0.27, 0.27, 0.27, 0.27, 0.27, -0.27]],
  bar: [[-0.5, -0.16, 0.5, -0.16, 0.5, 0.16, -0.5, 0.16]],
  dash: [[-0.16, -0.5, 0.16, -0.5, 0.16, 0.5, -0.16, 0.5]],
};
const SHAPE_OPTIONS = [['square', 'Square'], ['circle', 'Circle'], ['diamond', 'Diamond'], ['triangle', 'Triangle'], ['cross', 'Cross'],
  ['ring', 'Ring'], ['frame', 'Frame'], ['bar', 'Bar'], ['dash', 'Dash']];
const LAYER_DEFAULTS = [
  { shape: 'square', size: 0.9, color: '#a3a0c3' },
  { shape: 'circle', size: 0.9, color: '#a3a0c3' },
  { shape: 'diamond', size: 0.9, color: '#c9c6e0' },
  { shape: 'cross', size: 0.95, color: '#7f7ca6' },
  { shape: 'ring', size: 0.9, color: '#d8d6ea' },
  { shape: 'triangle', size: 0.9, color: '#5f5c86' },
];

// ---------- params ----------

const isGridFont = (P) => !!FONTS[P.font]?.grid;
const notGridFont = (P) => !isGridFont(P);
const layerParams = LAYER_DEFAULTS.flatMap((d, i) => {
  const k = i + 1, g = `Layer ${k}`, shown = (P) => P.layers >= k;
  return [
    { key: `l${k}Shape`, label: 'Shape', type: 'select', ui: 'chips', group: g, essential: true, default: d.shape, options: SHAPE_OPTIONS, when: shown },
    { key: `l${k}Size`, label: 'Shape size', type: 'range', min: 0.05, max: 1.6, step: 0.01, unit: '%', snap: [1], group: g, essential: true, default: d.size, when: shown },
    { key: `l${k}Rot`, label: 'Rotation', type: 'range', min: -180, max: 180, step: 1, unit: '°', snap: [0, 45, 90, -45, -90], quickStep: 45, group: g, default: 0, when: shown },
    { key: `l${k}Color`, label: 'Colour', type: 'color', group: g, essential: true, default: d.color, when: (P) => shown(P) && P.layerColours },
  ];
});

const params = [
  // Type
  { key: 'text', label: 'Text', type: 'textarea', group: 'Type', essential: true, default: 'Aa' },
  { key: 'font', label: 'Font', type: 'select', ui: 'segmented', group: 'Type', essential: true, rerender: true, default: 'replica',
    options: [['replica', 'Replica'], ['mono', 'Replica Mono'], ['connect', 'Connect'], ['helvetica', 'Helvetica']] },
  { key: 'weight', label: 'Weight', type: 'select', ui: 'segmented', group: 'Type', essential: true, default: '700', when: (P) => P.font !== 'mono' && !isGridFont(P),
    options: [['300', 'Light'], ['400', 'Regular'], ['700', 'Bold'], ['900', 'Heavy']] },
  { key: 'italic', label: 'Italic', type: 'toggle', group: 'Type', default: false, when: (P) => P.font !== 'mono' && !isGridFont(P) },
  { key: 'textSize', label: 'Size', type: 'range', min: 0.05, max: 0.9, step: 0.005, unit: '%', group: 'Type', essential: true, default: 0.4 },
  { key: 'tracking', label: 'Letter spacing', type: 'range', min: -0.15, max: 0.8, step: 0.005, snap: [0], group: 'Type', default: 0.02, when: notGridFont },
  { key: 'leading', label: 'Line height', type: 'range', min: 0.6, max: 2, step: 0.01, group: 'Type', default: 1.1, when: notGridFont },
  // Grid fonts (Connect) space in whole dots, so letters stay on the grid.
  { key: 'dotTrack', label: 'Letter spacing', type: 'range', min: -2, max: 8, step: 1, unit: ' dots', snap: [0], group: 'Type', default: 0, when: isGridFont },
  { key: 'lineRows', label: 'Line height', type: 'range', min: 7, max: 16, step: 1, unit: ' rows', group: 'Type', default: 9, when: isGridFont },
  { key: 'align', label: 'Align', type: 'select', ui: 'segmented', group: 'Type', default: 'center', options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] },

  // Grid
  { key: 'cells', label: 'Density', type: 'range', min: 4, max: 90, step: 1, group: 'Grid', essential: true, default: 24, when: notGridFont },
  { key: 'coverage', label: 'Fill threshold', type: 'range', min: 0.05, max: 0.95, step: 0.01, unit: '%', group: 'Grid', essential: true, default: 0.45, when: notGridFont },
  { key: 'gridShift', label: 'Grid offset', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', snap: [0, 0.5], group: 'Grid', default: 0, when: notGridFont },
  // Stretch the font's own grid: wider columns or taller rows reshape the letters.
  { key: 'colStretch', label: 'Column width', type: 'range', min: 0.5, max: 3, step: 0.01, unit: '×', snap: [1], group: 'Grid', essential: true, default: 1, when: isGridFont },
  { key: 'rowStretch', label: 'Row height', type: 'range', min: 0.5, max: 3, step: 0.01, unit: '×', snap: [1], group: 'Grid', essential: true, default: 1, when: isGridFont },
  // Draw the grid positions that aren't part of a letter, faintly, behind the type.
  { key: 'emptyCells', label: 'Show empty cells', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', snap: [0], group: 'Grid', essential: true, default: 0 },
  { key: 'emptyShape', label: 'Empty cell shape', type: 'select', ui: 'chips', group: 'Grid', default: 'circle', options: SHAPE_OPTIONS, when: (P) => P.emptyCells > 0 },
  { key: 'emptySize', label: 'Empty cell size', type: 'range', min: 0.05, max: 1.2, step: 0.01, unit: '%', group: 'Grid', default: 0.3, when: (P) => P.emptyCells > 0 },

  // Layers
  { key: 'layers', label: 'Layers', type: 'range', min: 1, max: MAX_LAYERS, step: 1, group: 'Layers', essential: true, rerender: true, default: 2 },
  { key: 'split', label: 'Split cells', type: 'select', ui: 'chips', group: 'Layers', essential: true, default: 'clusters', when: (P) => P.layers > 1,
    options: [['clusters', 'Clusters'], ['random', 'Random'], ['rows', 'Rows'], ['columns', 'Columns'], ['checker', 'Checker'], ['all', 'Every layer']] },
  { key: 'clusterScale', label: 'Cluster size', type: 'range', min: 0.02, max: 1, step: 0.01, unit: '%', group: 'Layers', default: 0.3, when: (P) => P.layers > 1 && P.split === 'clusters' },
  { key: 'spacing', label: 'Spacing', type: 'range', min: 0, max: 1.5, step: 0.01, group: 'Layers', essential: true, default: 0.35 },
  { key: 'layerColours', label: 'Colour per layer', type: 'toggle', group: 'Layers', rerender: true, default: false },
  { key: 'shading', label: 'Shading', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Layers', default: 0.5 },
  ...layerParams,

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
  { key: 'bg', label: 'Background', type: 'color', group: 'Colour', essential: true, default: '#005b44' },
  { key: 'fill', label: 'Shapes', type: 'color', group: 'Colour', essential: true, default: '#a3a0c3', when: (P) => !P.layerColours },

  // Motion
  { key: 'flip', label: '2D ↔ 3D cycle', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Motion', default: 0 },
  { key: 'spin', label: 'Orbit speed', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Motion', default: 0 },
  { key: 'drift', label: 'Cluster drift', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Motion', default: 0, when: (P) => P.layers > 1 && P.split === 'clusters' },
];

// ---------- presets ----------

const starters = [
  { label: 'Squares + circles', params: { aspect: '4:5', text: 'Aa', layers: 2, split: 'clusters', cells: 24, view: 0 } },
  { label: 'Stack 3D', params: { aspect: '4:5', text: 'Aa', layers: 2, split: 'clusters', cells: 24, view: 0.8, orbit: -25, spacing: 0.4 } },
  { label: 'Mono grid', params: { aspect: '16:9', text: 'Gimlet', font: 'mono', textSize: 0.28, layers: 3, split: 'checker', cells: 16,
    l1Shape: 'square', l1Size: 0.85, l2Shape: 'circle', l2Size: 0.6, l3Shape: 'cross', l3Size: 0.9, bg: '#030504', fill: '#f5f4f3' } },
  // Every layer holds every cell; the top layer (1) is drawn last, so it's the smallest.
  { label: 'Nested', params: { aspect: '4:5', text: 'G', textSize: 0.6, layers: 3, split: 'all', cells: 18,
    l1Shape: 'circle', l1Size: 0.3, l2Shape: 'ring', l2Size: 0.75, l3Shape: 'square', l3Size: 0.95, layerColours: true,
    l1Color: '#f5f4f3', l2Color: '#005b44', l3Color: '#a3a0c3', view: 0 } },
  { label: 'Connect', params: { aspect: '16:9', font: 'connect', text: 'Gimlet\nLabs', textSize: 0.22, lineRows: 9, layers: 2, split: 'clusters', clusterScale: 0.25,
    l1Shape: 'square', l1Size: 0.9, l2Shape: 'circle', l2Size: 0.95, emptyCells: 0.12, emptySize: 0.22, bg: '#030504', fill: '#f5f4f3' } },
  { label: 'Connect stretch', params: { aspect: '16:9', font: 'connect', text: 'GIMLET', textSize: 0.14, colStretch: 1.9, rowStretch: 0.75, dotTrack: 0, layers: 2, split: 'columns',
    l1Shape: 'square', l1Size: 0.92, l2Shape: 'circle', l2Size: 0.92, emptyCells: 0.15, emptySize: 0.3, view: 0 } },
  { label: 'Rows', params: { aspect: '16:9', text: 'Labs', weight: '900', textSize: 0.45, layers: 4, split: 'rows', cells: 20,
    l1Shape: 'bar', l1Size: 1, l2Shape: 'square', l2Size: 0.6, l3Shape: 'dash', l3Size: 1, l4Shape: 'circle', l4Size: 0.75, view: 0.7, orbit: 20, spacing: 0.3 } },
];

// ---------- grid ----------
// The text is drawn to a mask at 8 × 8 mask pixels a cell; a cell is in when enough of it is ink.

const SUB = 8;
const mcv = document.createElement('canvas');
const mctx = mcv.getContext('2d', { willReadFrequently: true });
let gridCache = { key: null, grid: null };

function buildGrid(P, w, h, spec) {
  const key = spec.grid
    ? [P.text, spec.key, P.textSize, P.dotTrack, P.lineRows, P.align, P.colStretch, P.rowStretch, w, h].join('|')
    : [P.text, spec.key, P.textSize, P.tracking, P.leading, P.align, P.cells, P.coverage, P.gridShift, w, h].join('|');
  if (gridCache.key === key) return gridCache.grid;
  if (spec.grid) {
    const grid = fontGrid(P, w, h, spec);
    gridCache = { key, grid };
    return grid;
  }
  const lines = String(P.text ?? '').split('\n');
  const capPx = P.textSize * h; // cap height in frame pixels
  const cell = capPx / P.cells;
  const k = SUB / cell; // mask pixels per frame pixel

  // Measure at 100px, then scale so the cap height is capPx.
  const c = mctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.font = spec.css(100);
  if ('letterSpacing' in c) c.letterSpacing = '0px';
  const capRatio = (c.measureText('H').actualBoundingBoxAscent || 72) / 100;
  const fs = capPx / capRatio;
  const track = P.tracking * fs;
  c.font = spec.css(fs * k);
  const ls = 'letterSpacing' in c;
  if (ls) c.letterSpacing = `${track * k}px`;
  const widths = lines.map((l) => (c.measureText(l).width - (ls && l.length ? track * k : 0)) / k);
  const blockW = Math.max(1, ...widths);
  const lineH = fs * P.leading;
  const descent = fs * 0.25;
  const blockH = capPx + lineH * (lines.length - 1) + descent;

  // Grid over the block (plus a cell of margin), centred in the frame.
  const cols = Math.ceil(blockW / cell) + 2, rows = Math.ceil(blockH / cell) + 2;
  const gx0 = w / 2 - (cols * cell) / 2 - P.gridShift * cell, gy0 = h / 2 - (rows * cell) / 2 - P.gridShift * cell;
  const mw = cols * SUB, mh = rows * SUB;
  mcv.width = mw;
  mcv.height = mh;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, mw, mh);
  c.font = spec.css(fs * k);
  if (ls) c.letterSpacing = `${track * k}px`;
  c.fillStyle = '#000';
  c.textBaseline = 'alphabetic';
  const bx = (w / 2 - blockW / 2 - gx0) * k, by = (h / 2 - blockH / 2 - gy0) * k;
  lines.forEach((l, i) => {
    const lw = widths[i];
    const x = P.align === 'left' ? 0 : P.align === 'right' ? blockW - lw : (blockW - lw) / 2;
    c.fillText(l, bx + x * k, by + (capPx + i * lineH) * k);
  });
  const px = c.getImageData(0, 0, mw, mh).data;
  const cellsOut = []; // [cx, cy, col, row] in frame pixels
  const empty = [];
  const need = P.coverage * SUB * SUB * 255;
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      let sum = 0;
      for (let y = 0; y < SUB; y++) {
        const o = ((r * SUB + y) * mw + q * SUB) * 4 + 3;
        for (let x = 0; x < SUB; x++) sum += px[o + x * 4];
      }
      if (sum >= need) cellsOut.push(gx0 + (q + 0.5) * cell, gy0 + (r + 0.5) * cell, q, r);
      else if (q > 0 && r > 0 && q < cols - 1 && r < rows - 1) empty.push(gx0 + (q + 0.5) * cell, gy0 + (r + 0.5) * cell, q, r);
    }
  }
  const grid = { cells: cellsOut, empty, cell, cols, rows };
  gridCache = { key, grid };
  return grid;
}

// A dot-matrix font, read dot by dot: draw each line, then test the pixel at every grid position's
// centre. The cells are exactly the font's dots, and stretching the grid moves them apart.
function fontGrid(P, w, h, spec) {
  const g = spec.grid;
  const lines = String(P.text ?? '').split('\n');
  const DOT = 12; // mask pixels per dot column
  const fs = DOT / g.pitchX; // font size in mask pixels
  const c = mctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  const ls = 'letterSpacing' in c;
  const track = (P.dotTrack || 0) * g.pitchX * fs;
  c.font = spec.css(fs);
  if (ls) c.letterSpacing = `${track}px`;
  // Width of each line in whole columns (advances are whole columns).
  const colsOf = lines.map((l) => Math.max(0, Math.round((c.measureText(l).width - (ls && l.length ? track : 0)) / (g.pitchX * fs))));
  const blockCols = Math.max(1, ...colsOf);
  const lineRows = Math.max(g.rows, P.lineRows || 9);
  const blockRows = lineRows * (lines.length - 1) + g.rows;
  const mw = Math.ceil((blockCols + 2) * g.pitchX * fs) + 4, mh = Math.ceil((lineRows + 1) * g.pitchY * fs) + 4;
  mcv.width = mw;
  mcv.height = mh;

  // Frame placement: cap height = Size × frame height, then stretched.
  const capPx = P.textSize * h;
  const rowPx = (capPx / (g.rows * g.pitchY)) * g.pitchY * (P.rowStretch || 1); // frame px per row
  const colPx = (capPx / (g.rows * g.pitchY)) * g.pitchX * (P.colStretch || 1); // frame px per column
  const x0 = w / 2 - ((blockCols - 1) * colPx) / 2, y0 = h / 2 - ((blockRows - 1) * rowPx) / 2;
  const on = new Set();
  const cellsOut = [];
  lines.forEach((l, li) => {
    const shift = P.align === 'left' ? 0 : P.align === 'right' ? blockCols - colsOf[li] : Math.floor((blockCols - colsOf[li]) / 2);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, mw, mh);
    c.font = spec.css(fs);
    if (ls) c.letterSpacing = `${track}px`;
    c.fillStyle = '#000';
    c.textBaseline = 'alphabetic';
    const base = mh - 2 - g.pitchY * fs * 0.5; // baseline, with half a row below
    c.fillText(l, 2, base);
    const px = c.getImageData(0, 0, mw, mh).data;
    for (let col = 0; col < colsOf[li] + 1; col++) {
      const mx = Math.round(2 + (g.x0 + col * g.pitchX) * fs);
      if (mx >= mw) break;
      for (let row = 0; row < g.rows; row++) {
        const my = Math.round(base - (g.y0 + row * g.pitchY) * fs);
        if (my < 0 || px[(my * mw + mx) * 4 + 3] < 128) continue;
        const q = col + shift, r = li * lineRows + (g.rows - 1 - row); // r counts down from the top
        on.add(q * 100003 + r);
        cellsOut.push(x0 + q * colPx, y0 + r * rowPx, q, r);
      }
    }
  });
  // Every other grid position over the lines' rows, for Show empty cells.
  const empty = [];
  for (let li = 0; li < lines.length; li++) {
    for (let q = 0; q < blockCols; q++) for (let rr = 0; rr < g.rows; rr++) {
      const r = li * lineRows + rr;
      if (!on.has(q * 100003 + r)) empty.push(x0 + q * colPx, y0 + r * rowPx, q, r);
    }
  }
  // Shapes keep the font's round dot at 1×, and stretch with the grid.
  const dotPx = (capPx / (g.rows * g.pitchY)) * g.pitchX;
  return { cells: cellsOut, empty, cell: dotPx, sx: P.colStretch || 1, sy: P.rowStretch || 1, cols: blockCols, rows: blockRows };
}

// ---------- colour ----------

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function mix(a, b, t) {
  t = clamp(t, 0, 1);
  if (t <= 0) return a;
  const A = hex(a), B = hex(b);
  return `#${A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}
const hash2 = (a, b) => { const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return x - Math.floor(x); };

// ---------- render ----------

let noiseFor = { seed: null, n: null };

function render(p, P, env) {
  const { w, h } = env;
  const t = env.t || 0;
  p.clear(env.transparent ? null : P.bg);
  const spec = fontSpec(P);
  if (fontReady(spec) === 'loading') return { status: 'ok' }; // redrawn once the font arrives (see live)
  const G = buildGrid(P, w, h, spec);
  if (!G.cells.length) return { status: 'ok' };

  const n = clamp(Math.round(P.layers || 1), 1, MAX_LAYERS);
  const S = Math.min(w, h) / 2; // frame pixels per world unit
  const cellU = G.cell / S;

  // Which layer each cell belongs to (or every layer).
  const all = n === 1 || P.split === 'all';
  if (noiseFor.seed !== P.seed) noiseFor = { seed: P.seed, n: makeNoise((P.seed | 0) + 5) };
  const noise = noiseFor.n;
  const cs = 0.6 / Math.max(0.02, P.clusterScale) / Math.max(G.cols, G.rows);
  const owner = (q, r) => {
    switch (P.split) {
      case 'random': return Math.min(n - 1, Math.floor(hash2(q + (P.seed | 0) * 0.37, r) * n));
      case 'rows': return r % n;
      case 'columns': return q % n;
      case 'checker': return (q + r) % n;
      default: return clusterOf.get(q * 100003 + r);
    }
  };
  // Clusters: smooth noise over the grid, cut at its quantiles so every layer gets an equal share.
  const clusterOf = new Map();
  if (!all && (P.split || 'clusters') === 'clusters') {
    const C = G.cells, vals = [];
    for (let c = 0; c < C.length; c += 4) vals.push([noise.fbm(C[c + 2] * cs * 8, C[c + 3] * cs * 8, t * P.drift * 0.6 + 0.5, 2), C[c + 2] * 100003 + C[c + 3]]);
    vals.sort((a, b) => a[0] - b[0]);
    vals.forEach(([, id], k) => clusterOf.set(id, Math.min(n - 1, Math.floor((k / vals.length) * n))));
  }

  // Camera (as Disaggregation): View 0 looks straight down; View 1 looks along the layers.
  const flip = P.flip > 0 ? 0.5 - 0.5 * Math.cos(t * TAU * P.flip * 0.5) : 0;
  const view = clamp(P.flip > 0 ? flip : P.view, 0, 1);
  const pitch = (1 - view) * 90 * DEG;
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  const yaw = ((P.orbit || 0) + t * (P.spin || 0) * 30) * DEG;
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  const gap = P.spacing || 0;
  const H = (i) => ((n - 1) / 2 - i) * gap; // layer 0 on top
  // How far the type reaches from the stack's centre (not the frame), so strong Perspective can
  // bring the camera close; it always stays just outside the content.
  let ext = 0.2;
  for (const C of [G.cells, P.emptyCells > 0 ? G.empty : []]) {
    for (let c = 0; c < C.length; c += 4) ext = Math.max(ext, Math.hypot((C[c] - w / 2) / S, (C[c + 1] - h / 2) / S));
  }
  const reach = Math.hypot(ext + cellU, ((n - 1) / 2) * gap + 0.01);
  const pk = (P.persp || 0) * view;
  const D = pk > 0.001 ? Math.max(2.6 / pk, reach * 1.02) : Infinity;
  const ox = w / 2 + (P.panX * w) / 2, oy = h / 2 + (P.panY * h) / 2;
  // Layer angle: each layer turns about its own crosswise axis (as the camera sees it), more the
  // further it sits from the middle of the stack, so its face opens toward the camera.
  const hMax = Math.max(gap * 0.5, ((n - 1) / 2) * gap) || 1;
  const tiltK = (P.layerAngle || 0) * view * 40 * DEG / hMax; // radians per unit of height
  const project = (u0, v0, hh) => {
    const u = u0 * cy - v0 * sy, vr = u0 * sy + v0 * cy;
    const th = hh * tiltK;
    const v = vr * Math.cos(th), hh2 = hh + vr * Math.sin(th); // tilted layer
    const ys = v * sp - hh2 * cp, z = v * cp + hh2 * sp;
    const f = D === Infinity ? 1 : D / Math.max(D * 0.08, D - z); // never through the camera
    return [ox + u * f * S, oy + ys * f * S];
  };

  // Shading: layers seen more edge-on go darker (none in 2D).
  const camH = D === Infinity ? (sp > 1e-6 ? 1e9 : 0) : D * sp, camV = D === Infinity ? 0 : D * cp;
  const open = [...Array(n).keys()].map((i) => { const dh = camH - H(i); return D === Infinity ? sp : Math.abs(dh) / Math.hypot(dh, camV); });
  const maxOpen = Math.max(1e-6, ...open);
  const colourOf = (i) => {
    const base = P.layerColours ? P[`l${i + 1}Color`] || P.fill : P.fill;
    return mix(base, P.bg, P.shading * 0.78 * (1 - open[i] / maxOpen));
  };

  const order = [...Array(n).keys()].sort((a, b) => Math.abs(camH - H(b)) - Math.abs(camH - H(a)));
  // Each pass draws one layer's cells; -1 is the empty-cell grid, on the bottom layer's plane.
  const passes = P.emptyCells > 0 && G.empty?.length ? [-1, ...order] : order;
  for (const i of passes) {
    const k = i + 1;
    const ghost = i < 0;
    const rings = SHAPES[ghost ? P.emptyShape : P[`l${k}Shape`]] || SHAPES.square;
    const size = (ghost ? P.emptySize ?? 0.3 : P[`l${k}Size`] ?? 0.9) * cellU;
    const rot = ghost ? 0 : (P[`l${k}Rot`] || 0) * DEG, cr = Math.cos(rot), sr = Math.sin(rot);
    // the shape once, sized and turned, in world units
    const gsx = G.sx || 1, gsy = G.sy || 1; // grid stretch (Connect)
    const local = rings.map((ring) => ring.map((v, j) => (j % 2 ? (ring[j - 1] * sr + v * cr) * gsy : (v * cr - ring[j + 1] * sr) * gsx) * size));
    const hh = ghost ? H(n - 1) : H(i);
    const list = [];
    const C = ghost ? G.empty : G.cells;
    for (let c = 0; c < C.length; c += 4) {
      if (!ghost && !all && owner(C[c + 2], C[c + 3]) !== i) continue;
      const u = (C[c] - w / 2) / S, v = (C[c + 1] - h / 2) / S;
      for (const ring of local) {
        const out = new Array(ring.length);
        for (let j = 0; j < ring.length; j += 2) {
          const [x, y] = project(u + ring[j], v + ring[j + 1], hh);
          out[j] = x; out[j + 1] = y;
        }
        list.push(out);
      }
    }
    if (list.length) p.polys(list, ghost ? mix(P.fill, P.bg, 1 - P.emptyCells) : colourOf(i), 1);
  }
  return { status: 'ok' };
}

/** Keeps redrawing while a font is still loading. */
function live(P) {
  if (!P) return false;
  if (fontArrived) { fontArrived = false; return true; }
  return fontReady(fontSpec(P)) === 'loading';
}

export default {
  id: 'typedesigner',
  name: 'Type Designer',
  tagline: 'Live type filled with shapes, layer by layer, from 2D to 3D',
  params,
  starters,
  groupOrder: ['Format', 'Type', 'Grid', 'Layers', ...LAYER_DEFAULTS.map((_, i) => `Layer ${i + 1}`), 'Camera', 'Colour', 'Motion'],
  seedGroup: 'Layers',
  seedWhen: (P) => P.layers > 1 && (P.split === 'clusters' || P.split === 'random'),
  starterSet: 6, // bump when the presets change
  live,
  render,
};
