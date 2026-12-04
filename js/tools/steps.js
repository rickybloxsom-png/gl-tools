// Offset (internal id: steps) — turns text, an image or a video into banded, stepped stripes.
//
// The canvas is cut into horizontal bands. Each band is a row of vertical
// stripe cells whose widths are compressed by a smooth warp (dense at one
// point, wide at another). Every band gets its own phase, so the density
// "steps" from band to band. Where the source covers a cell, the cell is
// filled solid with the shape colour; elsewhere it shows a stripe.

import { clamp, mulberry32, TAU, makeNoise, smoothstep } from '../util.js';

const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const isText = (P) => P.source === 'text';
const isImage = (P) => P.source === 'image';
const isVideo = (P) => P.source === 'video';
const isMedia = (P) => P.source === 'image' || P.source === 'video';
const isGen = (P) => P.source === 'generate';
const crossesZero = (v, prev) => (v > 0) !== (prev > 0);
const isPlaced = (P) => P.source !== 'brand' && P.source !== 'generate';
const usesShape = (P) => P.source === 'shapes' || isText(P);

// Brand graphic: the logo's inner lines, one per band (bar, stem, tick),
// plus the top-band blocks — measured from the master artwork.
// [x0, x1, y0, y1] in 0–1 frame space.
const BRAND_RECTS = [
  [0.354, 0.484, 0, 0.25], [0.518, 0.670, 0, 0.25], [0.693, 0.761, 0, 0.25], [0.799, 0.820, 0, 0.25],
  [0.250, 1.000, 0.25, 0.5],
  [0.261, 0.330, 0.5, 0.75],
  [0.642, 0.706, 0.75, 1],
];

// Pattern recipe that reproduces the master brand artwork.
export const BRAND_RECIPE = {
  bands: 4, columns: 48, compression: 0.9, bar: 0.8, waves: 1, focus: 0.5, stepShift: 0,
  jitter: 0.25, bandVar: 0, bandGap: 0, tone: 'solid', threshold: 0.45, seed: 96766,
  colVar: 0, wave: 0, groupRows: 1, groupGap: 0, maxFill: 1, densityVar: 0,
  bg: '#c4c4bf', ink: '#e0e0e0', fill: '#c4c4bf',
};
// Finer recipe for type, images and video when leaving Brand.
const DETAIL_RECIPE = { bands: 26, columns: 170, compression: 0.86, stepShift: 0.21, jitter: 0.35, bandVar: 0.3, seed: 7, colVar: 0, wave: 0, groupRows: 1, groupGap: 0, maxFill: 1, bar: 0.8, tone: 'solid', densityVar: 0 };

// Generated studies. Shared base: paper + ink, whole cells filled, no stripes.
const STUDY = {
  source: 'generate', aspect: '1:1', bg: '#f2f0eb', ink: '#21211f', fill: '#21211f',
  bar: 0, tone: 'solid', threshold: 0.5, maxFill: 1, bandVar: 0, bandGap: 0, jitter: 0, waves: 1, stepShift: 0,
  colVar: 0, wave: 0, waveFreq: 1, groupRows: 1, groupGap: 0, gradient: 0, clear: 0, densityVar: 0, toneSteps: 0, markWidth: 1,
};
// Tuned against the four reference studies.
const STUDIES = {
  pinched: { ...STUDY, bands: 48, columns: 34, compression: 0.65, focus: 0.5, wave: 1.18, waveFreq: 0.55,
    bend: 0.53, bendFreq: 1, bendPhase: 0, stepShift: 0, rowOffset: 0, stepSize: 0, densityVar: 0,
    pattern: 'stripes', period: 4, markWidth: 2, stair: 2, dither: 0.9, fieldScale: 0.9, density: 0.2, contrast: 2,
    clear: 1, clearX: 0.3, clearY: 0.45, clearSize: 0.14, clearSoft: 0.6, seed: 5 },
  interference: { ...STUDY, bands: 48, columns: 76, compression: 0.85, focus: 0.95, wave: 0.3, waveFreq: 0.7,
    tone: 'tonal', pattern: 'checks', period: 1, stair: 0, dither: 0.6, fieldScale: 0.8, density: 0, contrast: 2.2,
    clear: 1, clearX: 0.15, clearY: 0.03, clearSize: 0.2, clearSoft: 0.3, seed: 4 },
  scanlines: { ...STUDY, bands: 19, columns: 100, compression: 0.85, focus: 0.75, stepShift: 0.01, jitter: 0.1, wave: 0.08,
    tone: 'tonal', toneSteps: 2, bar: 0.22, maxFill: 0.78, pattern: 'none', fieldScale: 0.55, density: 0.15, contrast: 2, gradient: 1.2, seed: 5 },
  modular: { ...STUDY, bands: 16, columns: 30, colVar: 0.9, compression: 0, focus: 0.5,
    pattern: 'checks', period: 1, stair: 0, dither: 0.4, fieldScale: 2.2, density: 0.08, contrast: 2,
    clear: 1, clearX: 0.58, clearY: 0.42, clearSize: 0.1, clearSoft: 0.2, groupRows: 4, groupGap: 0, seed: 12 },
};

// Ready-made versions that appear in the left rail, in this order.
const starters = [
  { label: 'Steps', params: { source: 'brand', aspect: '1:1', ...BRAND_RECIPE } },
  // Pattern scattered across the frame in soft patches, with spill and per-region density.
  // Layout: Row of squares for shapes; Source: Text for words.
  { label: 'Scatter', params: {
    source: 'shapes', shapeLayout: 'fill', shapeCount: 4, shapeSize: 0.7, shapeSpread: 0.9, text: 'LABS', stretch: true, tracking: 0.45,
    placement: 'inside', spill: 1, spillReach: 0.3, tone: 'solid', threshold: 0.45,
    densityVar: 0.85, densityBy: 'letters',
    aspect: '16:9', bands: 76, columns: 453, compression: 0.3, focus: 0.5, wave: 0.1, waveFreq: 0.8, waves: 2,
    bar: 0.85, bandGap: 0.28, stepShift: 0.004, jitter: 0.31, bandVar: 0.48, colVar: 0.68, groupRows: 1, groupGap: 0,
    clear: 0, bg: '#c4c4bf', ink: '#e0e0e0', fill: '#c4c4bf', seed: 3 } },
  // Pattern inside a shape: starts with the Gimlet mark; replace it with any image or photo.
  { label: 'Shape fill', params: {
    source: 'image', image: 'asset:assets/circle.svg', fit: 'cover', mediaScale: 1, offsetX: 0, offsetY: 0,
    brightness: 0.1, imgContrast: 2, threshold: 0.6, invert: false,
    placement: 'inside', spill: 0, tone: 'tonal', toneSteps: 0, maxFill: 1,
    aspect: '1:1', bands: 70, columns: 90, bar: 0.75, bandGap: 0, bandVar: 0, colVar: 0, groupRows: 1, groupGap: 0,
    densityVar: 0, compression: 0.9, focus: 0.5, wave: 0.45, waveFreq: 0.5, stepShift: 0, jitter: 0.05, rowOffset: 0, stepSize: 0,
    clear: 0, bg: '#f2f0eb', ink: '#a5a6a0', fill: '#f2f0eb', speed: 0.25, seed: 7 } },
  // Even vertical lines that thicken and thin across a soft generated field (tonal). No image needed.
  { label: 'Lines', params: {
    ...STUDY, source: 'generate', pattern: 'stripes', period: 1, markWidth: 1, fieldScale: 0.7, density: 0, contrast: 1.6, gradient: 0, clear: 0,
    tone: 'tonal', toneSteps: 0, maxFill: 1, aspect: '16:9',
    bands: 22, columns: 115, compression: 0, bar: 0.12, focus: 0.5, waves: 1, wave: 0, stepShift: 0, jitter: 0,
    rowOffset: 0, stepSize: 0, densityVar: 0, bandVar: 0, colVar: 0, bandGap: 0, groupRows: 1, groupGap: 0,
    bg: '#f2f0eb', ink: '#21211f', fill: '#21211f', speed: 0.2, seed: 7 } },
  { label: 'Pinched', params: STUDIES.pinched },
  { label: 'Modular', params: STUDIES.modular },
  { label: 'Interference', params: STUDIES.interference },
  { label: 'Scanlines', params: STUDIES.scanlines },
];

const params = [
  // Orientation (Format group)
  { key: 'orient', label: 'Orientation', type: 'select', ui: 'segmented', group: 'Format', essential: true, default: 'auto',
    options: [['auto', 'Auto'], ['horizontal', 'Horizontal'], ['vertical', 'Vertical']] },

  // Source
  { key: 'source', label: 'Source', type: 'select', ui: 'segmented', group: 'Source', essential: true, rerender: true, default: 'brand',
    options: [['shapes', 'Shapes'], ['text', 'Text'], ['image', 'Image'], ['video', 'Video']],
    onChange: (next, prev) => (next === 'brand' ? BRAND_RECIPE : next === 'generate' ? STUDIES.pinched : prev === 'brand' || prev === 'generate' ? DETAIL_RECIPE : null) },
  { key: 'shapeLayout', label: 'Layout', type: 'select', ui: 'segmented', group: 'Source', essential: true, default: 'row', rerender: true,
    when: (P) => P.source === 'shapes', options: [['row', 'Row of squares'], ['fill', 'Fill frame']] },
  { key: 'shapeCount', label: 'Squares / regions', type: 'range', min: 1, max: 12, step: 1, group: 'Source', essential: true, default: 4, when: (P) => P.source === 'shapes' },
  { key: 'shapeSize', label: 'Square size', type: 'range', min: 0.1, max: 1, step: 0.01, unit: '%', group: 'Source', essential: true, default: 0.6, when: (P) => P.source === 'shapes' && P.shapeLayout !== 'fill' },
  { key: 'shapeSpread', label: 'Spread', type: 'range', min: 0.2, max: 1, step: 0.01, unit: '%', group: 'Source', default: 0.9, when: (P) => P.source === 'shapes' && P.shapeLayout !== 'fill' },
  { key: 'text', label: 'Text', type: 'textarea', group: 'Source', essential: true, default: 'Gimlet\nLabs', when: isText },
  { key: 'image', label: 'Image', type: 'media', accept: 'image/*', group: 'Source', essential: true, default: null, when: isImage },
  { key: 'video', label: 'Video', type: 'media', accept: 'video/*', group: 'Source', essential: true, default: null, when: isVideo },
  { key: 'textSize', label: 'Text size', type: 'range', min: 0.1, max: 1, step: 0.01, unit: '%', group: 'Source', essential: true, default: 0.86, when: isText },
  { key: 'weight', label: 'Weight', type: 'select', ui: 'segmented', group: 'Source', default: '500', when: isText,
    options: [['400', 'Regular'], ['500', 'Medium'], ['700', 'Bold']] },
  { key: 'align', label: 'Align', type: 'select', ui: 'segmented', group: 'Source', default: 'left', when: isText,
    options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] },
  { key: 'tracking', label: 'Letter spacing', type: 'range', min: -0.15, max: 0.6, step: 0.005, snap: [0], group: 'Source', essential: true, default: -0.04, when: isText },
  { key: 'rotate', label: 'Rotate', type: 'range', min: -180, max: 180, step: 1, unit: '°', snap: [-180, -90, 0, 90, 180], quickStep: 90,
    group: 'Source', essential: true, default: 0, when: isText },
  { key: 'stretch', label: 'Stretch to fill', type: 'toggle', group: 'Source', default: false, when: isText },
  { key: 'leading', label: 'Line height', type: 'range', min: 0.6, max: 1.6, step: 0.01, group: 'Source', default: 0.92, when: isText },
  
  { key: 'fit', label: 'Fit', type: 'select', ui: 'segmented', group: 'Source', default: 'contain', when: isMedia,
    options: [['contain', 'Contain'], ['cover', 'Cover']] },
  { key: 'brightness', label: 'Brightness', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Source', essential: true, default: 0, when: isMedia },
  { key: 'imgContrast', label: 'Contrast', type: 'range', min: 0.2, max: 4, step: 0.05, unit: '×', snap: [1], group: 'Source', essential: true, default: 1, when: isMedia },
  { key: 'mediaScale', label: 'Scale', type: 'range', min: 0.2, max: 3, step: 0.01, unit: '×', group: 'Source', default: 1, when: isMedia },
  { key: 'offsetX', label: 'Position x', type: 'range', min: -1, max: 1, step: 0.01, group: 'Source', default: 0, when: isPlaced },
  { key: 'offsetY', label: 'Position y', type: 'range', min: -1, max: 1, step: 0.01, group: 'Source', default: 0, when: isPlaced },
  { key: 'threshold', label: 'Threshold', type: 'range', min: 0.02, max: 0.98, step: 0.01, unit: '%', group: 'Source', essential: true, default: 0.45 },
  { key: 'placement', label: 'Pattern placement', type: 'select', ui: 'segmented', group: 'Source', essential: true, rerender: true, default: 'around',
    when: (P) => !isGen(P), options: [['around', 'Around shape'], ['inside', 'Inside shape'], ['both', 'Both']] },
  { key: 'spill', label: 'Spill', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Source', essential: true, default: 0, rerender: crossesZero,
    when: (P) => !isGen(P) && P.placement === 'inside' },
  { key: 'spillReach', label: 'Spill reach', type: 'range', min: 0.02, max: 0.3, step: 0.005, unit: '%', group: 'Source', default: 0.1,
    when: (P) => !isGen(P) && P.placement === 'inside' && P.spill > 0 },
  { key: 'tone', label: 'Rendering', type: 'select', ui: 'segmented', group: 'Source', default: 'solid', rerender: true,
    options: [['solid', 'Solid'], ['tonal', 'Tonal']] },
  { key: 'toneSteps', label: 'Tone steps', type: 'range', min: 0, max: 8, step: 1, group: 'Source', default: 0, when: (P) => P.tone === 'tonal' },
  { key: 'maxFill', label: 'Max fill', type: 'range', min: 0.3, max: 1, step: 0.01, unit: '%', group: 'Source', default: 1, when: (P) => P.tone === 'tonal' },
  { key: 'invert', label: 'Invert source', type: 'toggle', group: 'Source', default: false },

  // Pattern
  { key: 'bands', label: 'Bands', type: 'range', min: 1, max: 80, step: 1, group: 'Pattern', essential: true, default: 4 },
  { key: 'columns', label: 'Stripes', type: 'range', min: 16, max: 480, step: 1, group: 'Pattern', essential: true, default: 48 },
  { key: 'bar', label: 'Stripe weight', type: 'range', min: 0, max: 0.96, step: 0.01, unit: '%', group: 'Pattern', essential: true, default: 0.8 },
  { key: 'pattern', label: 'Pattern type', type: 'select', ui: 'segmented', group: 'Pattern', essential: true, default: 'checks', when: isGen, rerender: true,
    options: [['none', 'None'], ['stripes', 'Stripes'], ['checks', 'Checks']] },
  { key: 'period', label: 'Pattern size', type: 'range', min: 1, max: 12, step: 1, group: 'Pattern', default: 1, when: (P) => isGen(P) && P.pattern !== 'none' },
  { key: 'markWidth', label: 'Mark width', type: 'range', min: 1, max: 6, step: 1, group: 'Pattern', default: 1, when: (P) => isGen(P) && P.pattern === 'stripes' },
  { key: 'stair', label: 'Diagonal step', type: 'range', min: -3, max: 3, step: 0.25, group: 'Pattern', default: 0, when: (P) => isGen(P) && P.pattern !== 'none' },
  { key: 'dither', label: 'Pattern strength', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Pattern', default: 0.5, when: (P) => isGen(P) && P.pattern !== 'none' },
  { key: 'contrast', label: 'Contrast', type: 'range', min: 0.5, max: 4, step: 0.05, unit: '×', group: 'Pattern', default: 1.5, when: isGen },
  { key: 'jitter', label: 'Band randomness', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Pattern', default: 0.25 },
  { key: 'waves', label: 'Dense points', type: 'range', min: 1, max: 4, step: 1, group: 'Pattern', default: 1 },
  { key: 'bandVar', label: 'Row-height variation', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Pattern', default: 0 },
  { key: 'colVar', label: 'Stripe width variation', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Pattern', default: 0 },
  { key: 'bandGap', label: 'Vertical gap', type: 'range', min: 0, max: 0.6, step: 0.01, unit: '%', group: 'Pattern', default: 0 },
  { key: 'groupRows', label: 'Rows per group', type: 'range', min: 1, max: 16, step: 1, group: 'Pattern', default: 1, rerender: (v, p) => (v > 1) !== (p > 1) },
  { key: 'groupGap', label: 'Group gutter', type: 'range', min: 0, max: 2, step: 0.01, group: 'Pattern', default: 0, essential: true, when: (P) => P.groupRows > 1 },

  // Warp
  { key: 'compression', label: 'Compression / expansion', type: 'range', min: 0, max: 0.98, step: 0.01, unit: '%', group: 'Warp', essential: true, default: 0.9 },
  { key: 'wave', label: 'Wave amplitude', type: 'range', min: 0, max: 2, step: 0.01, unit: '%', group: 'Warp', essential: true, default: 0 },
  { key: 'waveFreq', label: 'Wave frequency', type: 'range', min: 0.2, max: 4, step: 0.05, unit: '×', group: 'Warp', default: 1 },
  { key: 'bend', label: 'Bend', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Warp', essential: true, default: 0, rerender: crossesZero },
  { key: 'bendFreq', label: 'Bend frequency', type: 'range', min: 0.2, max: 4, step: 0.05, unit: '×', group: 'Warp', essential: true, default: 1, when: (P) => P.bend > 0 },
  { key: 'bendPhase', label: 'Bend position', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Warp', default: 0, when: (P) => P.bend > 0 },
  { key: 'stepShift', label: 'Step shift', type: 'range', min: 0, max: 0.5, step: 0.005, group: 'Warp', essential: true, default: 0 },
  { key: 'rowOffset', label: 'Row offset', type: 'range', min: 0, max: 1, step: 0.01, group: 'Warp', default: 0 },
  { key: 'stepSize', label: 'Step size', type: 'range', min: 0, max: 1, step: 0.01, group: 'Warp', default: 0 },
  { key: 'densityVar', label: 'Density variation', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Warp', essential: true, default: 0, rerender: crossesZero },
  { key: 'densityBy', label: 'Vary density', type: 'select', ui: 'segmented', group: 'Warp', essential: true, default: 'letters', rerender: true,
    when: (P) => P.densityVar > 0 && usesShape(P), options: [['letters', 'Per letter / shape'], ['smooth', 'Smooth']] },
  { key: 'densityScale', label: 'Density regions', type: 'range', min: 1, max: 16, step: 0.5, group: 'Warp', default: 4,
    when: (P) => P.densityVar > 0 && (P.densityBy === 'smooth' || !usesShape(P)) },
  { key: 'focus', label: 'Focus', type: 'range', min: 0, max: 1, step: 0.005, unit: '%', group: 'Warp', default: 0.5 },

  // Composition
  { key: 'clear', label: 'Clear region', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Composition', essential: true, default: 0, rerender: crossesZero },
  { key: 'clearX', label: 'Mask position X', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Composition', default: 0.5, when: (P) => P.clear > 0 },
  { key: 'clearY', label: 'Mask position Y', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Composition', default: 0.5, when: (P) => P.clear > 0 },
  { key: 'clearSize', label: 'Mask size', type: 'range', min: 0, max: 0.8, step: 0.01, unit: '%', group: 'Composition', default: 0.3, when: (P) => P.clear > 0 },
  { key: 'clearSoft', label: 'Mask falloff', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Composition', default: 0.3, when: (P) => P.clear > 0 },
  { key: 'fieldScale', label: 'Field scale', type: 'range', min: 0.2, max: 6, step: 0.05, unit: '×', group: 'Composition', essential: true, default: 1.2, when: isGen },
  { key: 'fieldAngle', label: 'Field angle', type: 'range', min: -90, max: 90, step: 1, unit: '°', group: 'Composition', default: 0, when: isGen },
  { key: 'density', label: 'Ink density', type: 'range', min: -1, max: 1, step: 0.01, group: 'Composition', essential: true, default: 0, when: isGen },
  { key: 'gradient', label: 'Density gradient', type: 'range', min: -1, max: 1, step: 0.01, group: 'Composition', default: 0, when: isGen },

  // Colour
  { key: 'bg', label: 'Background', type: 'color', group: 'Colour', essential: true, default: '#c4c4bf' },
  { key: 'ink', label: 'Stripes', type: 'color', group: 'Colour', essential: true, default: '#e0e0e0' },
  { key: 'fill', label: 'Shape', type: 'color', group: 'Colour', essential: true, default: '#c4c4bf', when: (P) => isGen(P) || P.placement === 'around' },

  // Motion
  { key: 'speed', label: 'Drift', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Motion', default: 0.25 },
  { key: 'stepMotion', label: 'Step drift', type: 'range', min: -1, max: 1, step: 0.01, group: 'Motion', default: 0.3 },
];


// ---------- source mask ----------

const MASK_LONG = 720;
const mcanvas = document.createElement('canvas');
const mctx = mcanvas.getContext('2d', { willReadFrequently: true });
let cached = { key: null, mask: null };

function maskSize(aspect, long) {
  return aspect >= 1 ? [long, Math.max(1, Math.round(long / aspect))] : [Math.max(1, Math.round(long * aspect)), long];
}

function readMask(mw, mh, invert, adjust) {
  const px = mctx.getImageData(0, 0, mw, mh).data;
  const data = new Float32Array(mw * mh);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    // Darkness = shape. Luma (Rec. 709).
    let lum = (0.2126 * px[j] + 0.7152 * px[j + 1] + 0.0722 * px[j + 2]) / 255;
    // Image/video levels: contrast around mid-grey, then brightness.
    if (adjust) lum = clamp((lum - 0.5) * adjust.contrast + 0.5 + adjust.brightness * 0.5, 0, 1);
    const v = 1 - lum;
    data[i] = invert ? 1 - v : v;
  }
  return { data, mw, mh };
}

// Soft version of the mask (two box-blur passes) used for spill: high near the shape, fading to 0.
function blurred(mask, reach) {
  const { data, mw, mh } = mask;
  const r = Math.max(1, Math.round(reach * Math.min(mw, mh) * 0.5));
  if (mask.blur && mask.blurR === r) return mask.blur;
  let src = data;
  let tmp = new Float32Array(src.length);
  let out = new Float32Array(src.length);
  const pass = (a, b, horizontal) => {
    const len = horizontal ? mw : mh;
    const lines = horizontal ? mh : mw;
    for (let l = 0; l < lines; l++) {
      const idx = (i) => (horizontal ? l * mw + i : i * mw + l);
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += a[idx(clamp(i, 0, len - 1))];
      for (let i = 0; i < len; i++) {
        b[idx(i)] = acc / (2 * r + 1);
        acc += a[idx(Math.min(len - 1, i + r + 1))] - a[idx(Math.max(0, i - r))];
      }
    }
  };
  for (let k = 0; k < 2; k++) {
    pass(src, tmp, true);
    pass(tmp, out, false);
    src = out;
    out = k === 0 ? new Float32Array(src.length) : out;
  }
  mask.blur = { data: src, mw, mh };
  mask.blurR = r;
  return mask.blur;
}

const hash2 = (c, b) => Math.abs(Math.sin(c * 12.9898 + b * 78.233) * 43758.5453) % 1;

function drawText(P, mw, mh) {
  const lines = String(P.text ?? '').split('\n');
  const c = mctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, mw, mh);
  if (!lines.some((l) => l.trim())) return;
  // Rotation: lay the text out in a box that matches the frame's orientation once rotated.
  const ang = ((P.rotate || 0) * Math.PI) / 180;
  const sideways = Math.abs(Math.sin(ang)) > Math.abs(Math.cos(ang));
  const fw = sideways ? mh : mw;
  const fh = sideways ? mw : mh;
  const font = (s) => `${P.weight} ${s}px ${FONT}`;
  const ls = 'letterSpacing' in c;
  c.font = font(100);
  if (ls) c.letterSpacing = `${P.tracking * 100}px`;
  // measureText includes the spacing after the last letter; drop it so spaced text stays centred.
  const widths = lines.map((l) => Math.max(1, c.measureText(l).width - (ls && l.length ? P.tracking * 100 : 0)));
  const maxW = Math.max(...widths);
  const CAP = 0.72; // Helvetica cap height
  const blockH = (P.leading * (lines.length - 1) + CAP) * 100;
  // Stretch: fit the height, then scale horizontally so the block fills the width too.
  let size = P.stretch
    ? (100 * fh * P.textSize) / blockH
    : 100 * Math.min((fw * P.textSize) / maxW, (fh * P.textSize) / blockH);
  if (!P.stretch) {
    // At in-between angles, shrink so the rotated block still fits the frame.
    const bw = (maxW * size) / 100, bh = (blockH * size) / 100;
    const cs = Math.abs(Math.cos(ang)), sn = Math.abs(Math.sin(ang));
    const rw = bw * cs + bh * sn, rh = bw * sn + bh * cs;
    size *= Math.min(1, (mw * P.textSize) / rw, (mh * P.textSize) / rh);
  }
  c.font = font(size);
  if (ls) c.letterSpacing = `${P.tracking * size}px`;
  c.fillStyle = '#000';
  c.textBaseline = 'alphabetic';
  c.textAlign = P.align;
  const blockW = (maxW * size) / 100;
  const H = (blockH * size) / 100;
  const sx = P.stretch ? (fw * P.textSize) / blockW : 1;
  const x = P.align === 'left' ? 0 : P.align === 'right' ? blockW : blockW / 2;
  // centre (+ offset) -> rotate -> back to the layout box's corner -> centre the block -> stretch
  c.translate(mw / 2 + (P.offsetX * mw) / 2, mh / 2 + (P.offsetY * mh) / 2);
  c.rotate(ang);
  c.translate(-fw / 2 + (fw - blockW * sx) / 2, -fh / 2 + (fh - H) / 2);
  c.scale(sx, 1);
  lines.forEach((l, i) => c.fillText(l, x, size * CAP + i * size * P.leading));
  c.setTransform(1, 0, 0, 1, 0, 0);

  // Letter boxes across the width, for per-letter density (upright text only).
  const letters = [];
  if (Math.cos(ang) > 0.7) {
    const originX = mw / 2 + (P.offsetX * mw) / 2 - fw / 2 + (fw - blockW * sx) / 2;
    const trail = ls ? P.tracking * size : 0;
    lines.forEach((l, i) => {
      const lw = (widths[i] * size) / 100;
      const start = P.align === 'left' ? 0 : P.align === 'right' ? blockW - lw : (blockW - lw) / 2;
      for (let j = 0; j < l.length; j++) {
        if (!l[j].trim()) continue;
        const pre = j ? c.measureText(l.slice(0, j)).width : 0;
        const cw = Math.max(1, c.measureText(l[j]).width - trail);
        letters.push({ c: (originX + sx * (start + pre + cw / 2)) / mw, w: (sx * cw) / mw, axis: 'x' });
      }
    });
  }
  if (ls) c.letterSpacing = '0px';
  return letters;
}

// Shapes source: a row of squares, evenly spread across the frame.
function drawShapes(P, mw, mh) {
  const c = mctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, mw, mh);
  c.fillStyle = '#000';
  const n = Math.max(1, P.shapeCount | 0);
  if (P.shapeLayout === 'fill') {
    // No visible shapes: soft, irregular patches across the whole frame (seeded noise),
    // split into n vertical regions for per-shape density.
    const N = noiseFor((P.seed | 0) + 57);
    const gw = Math.max(8, Math.round(mw / 6)), gh = Math.max(8, Math.round(mh / 6));
    const img = c.createImageData(gw, gh);
    const sc = 1.2 + n * 0.35;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const v = clamp(0.3 + N.fbm((x / gw) * sc * (mw / mh), (y / gh) * sc, 0.37, 3) * 1.9, 0, 1); // sparse patches
      const g = Math.round(255 * (1 - v)), i = (y * gw + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = g; img.data[i + 3] = 255;
    }
    const tmp = document.createElement('canvas');
    tmp.width = gw; tmp.height = gh;
    tmp.getContext('2d').putImageData(img, 0, 0);
    c.imageSmoothingEnabled = true;
    c.drawImage(tmp, 0, 0, mw, mh);
    return Array.from({ length: n }, (_, i) => ({ c: (i + 0.5) / n, w: 1 / n, axis: 'any' }));
  }
  // In a vertical layout (portrait + Auto, or Vertical) the row becomes a column.
  const vertical = P.orient === 'vertical' || ((P.orient ?? 'auto') === 'auto' && mh > mw * 1.02);
  const along = vertical ? mh : mw;
  const across = vertical ? mw : mh;
  const side = Math.min(across * P.shapeSize, ((along * P.shapeSpread) / n) * 0.72);
  const span = along * P.shapeSpread;
  const mid = across / 2 + ((vertical ? P.offsetX : P.offsetY) * across) / 2;
  const letters = [];
  for (let i = 0; i < n; i++) {
    const pos = (along - span) / 2 + (span * (i + 0.5)) / n + ((vertical ? P.offsetY : P.offsetX) * along) / 2;
    const [cx, cy] = vertical ? [mid, pos] : [pos, mid];
    c.fillRect(cx - side / 2, cy - side / 2, side, side);
    letters.push({ c: pos / along, w: side / along, axis: vertical ? 'y' : 'x' });
  }
  return letters;
}

function drawMedia(P, m, mw, mh) {
  const c = mctx;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, mw, mh);
  const ew = m.kind === 'video' ? m.el.videoWidth : m.w;
  const eh = m.kind === 'video' ? m.el.videoHeight : m.h;
  if (!ew || !eh) return;
  const fit = P.fit === 'cover' ? Math.max(mw / ew, mh / eh) : Math.min(mw / ew, mh / eh);
  const s = fit * P.mediaScale;
  const dw = ew * s;
  const dh = eh * s;
  c.drawImage(m.el, (mw - dw) / 2 + (P.offsetX * mw) / 2, (mh - dh) / 2 + (P.offsetY * mh) / 2, dw, dh);
}

/** Returns {mask, status}. status: 'ok' | 'empty' | 'loading' | 'missing' */
function getMask(P, env) {
  const aspect = env.w / env.h;
  if (isGen(P)) return { mask: null, status: 'ok' };
  if (P.source === 'brand') {
    const [mw, mh] = maskSize(aspect, MASK_LONG);
    const key = JSON.stringify(['b', P.invert, mw, mh]);
    if (cached.key !== key) {
      mcanvas.width = mw;
      mcanvas.height = mh;
      mctx.fillStyle = '#fff';
      mctx.fillRect(0, 0, mw, mh);
      mctx.fillStyle = '#000';
      for (const [x0, x1, y0, y1] of BRAND_RECTS) mctx.fillRect(x0 * mw, y0 * mh, (x1 - x0) * mw, (y1 - y0) * mh);
      cached = { key, mask: readMask(mw, mh, P.invert) };
    }
    return { mask: cached.mask, status: 'ok' };
  }
  if (P.source === 'shapes') {
    const [mw, mh] = maskSize(aspect, MASK_LONG);
    const key = JSON.stringify(['s', P.orient, P.shapeLayout, P.shapeLayout === 'fill' ? P.seed : 0, P.shapeCount, P.shapeSize, P.shapeSpread, P.offsetX, P.offsetY, P.invert, mw, mh]);
    if (cached.key !== key) {
      mcanvas.width = mw;
      mcanvas.height = mh;
      const letters = drawShapes(P, mw, mh);
      cached = { key, mask: { ...readMask(mw, mh, P.invert), letters } };
    }
    return { mask: cached.mask, status: 'ok' };
  }
  if (isText(P)) {
    const [mw, mh] = maskSize(aspect, MASK_LONG);
    const key = JSON.stringify(['t', P.text, P.weight, P.align, P.leading, P.tracking, P.textSize, P.stretch, P.rotate, P.offsetX, P.offsetY, P.invert, mw, mh]);
    if (cached.key !== key) {
      mcanvas.width = mw;
      mcanvas.height = mh;
      const letters = drawText(P, mw, mh);
      cached = { key, mask: { ...readMask(mw, mh, P.invert), letters } };
    }
    return { mask: cached.mask, status: 'ok' };
  }
  const id = isImage(P) ? P.image : P.video;
  if (!id) return { mask: null, status: 'empty' };
  const m = env.media(id);
  if (!m || m.status !== 'ready') return { mask: null, status: m ? m.status : 'empty' };
  const video = m.kind === 'video';
  const [mw, mh] = maskSize(aspect, video ? 480 : MASK_LONG);
  const key = video
    ? null
    : JSON.stringify(['m', id, P.fit, P.mediaScale, P.offsetX, P.offsetY, P.invert, P.brightness, P.imgContrast, mw, mh]);
  if (video || cached.key !== key) {
    mcanvas.width = mw;
    mcanvas.height = mh;
    drawMedia(P, m, mw, mh);
    cached = { key, mask: readMask(mw, mh, P.invert, { brightness: P.brightness || 0, contrast: P.imgContrast ?? 1 }) };
  }
  return { mask: cached.mask, status: 'ok' };
}

function coverage(m, u0, v0, u1, v1) {
  const { data, mw, mh } = m;
  const x0 = u0 * mw, x1 = u1 * mw, y0 = v0 * mh, y1 = v1 * mh;
  const nx = clamp(Math.ceil(x1 - x0), 1, 4);
  const ny = clamp(Math.ceil((y1 - y0) / 2), 1, 8);
  let s = 0;
  for (let j = 0; j < ny; j++) {
    const yy = Math.min(mh - 1, Math.max(0, (y0 + ((j + 0.5) * (y1 - y0)) / ny) | 0));
    const row = yy * mw;
    for (let i = 0; i < nx; i++) {
      const xx = Math.min(mw - 1, Math.max(0, (x0 + ((i + 0.5) * (x1 - x0)) / nx) | 0));
      s += data[row + xx];
    }
  }
  return s / (nx * ny);
}

// ---------- render ----------

const noises = new Map();
function noiseFor(seed) {
  if (!noises.has(seed)) noises.set(seed, makeNoise(seed * 7919 + 3));
  return noises.get(seed);
}

/** Generated coverage for one cell (0–1). u, v are frame coordinates of the cell centre. */
function fieldCoverage(P, N, c, b, u, v, aspect, z) {
  const fs = P.fieldScale * 2;
  const ang = ((P.fieldAngle || 0) * Math.PI) / 180;
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const px = (u - 0.5) * aspect, py = v - 0.5;
  const rx = px * ca - py * sa, ry = px * sa + py * ca;
  let n = 0.5 + N.fbm(rx * fs + 17.3, ry * fs + 9.1, z, 3) * 0.95;
  // Gradient runs along the field's rotated vertical axis (Field angle 0 = top → bottom).
  n = (n - 0.5) * P.contrast + 0.5 + P.density * 0.5 + P.gradient * ry;
  if (P.pattern !== 'none') {
    const per = Math.max(1, P.period | 0);
    const mod = (x, m) => ((x % m) + m) % m;
    const shifted = c + Math.floor(b * P.stair);
    // Stripes: a mark `markWidth` cells wide every `per` cells. Checks: per×per blocks alternating.
    const pat = P.pattern === 'checks'
      ? mod(Math.floor(shifted / per) + Math.floor(b / per), 2)
      : mod(shifted, per) < Math.min(per, Math.max(1, P.markWidth | 0 || 1)) ? 1 : 0;
    n += (pat - 0.5) * P.dither;
  }
  if (P.clear > 0) {
    const d = Math.hypot((u - P.clearX) * aspect, v - P.clearY);
    const m = 1 - smoothstep(P.clearSize, P.clearSize + P.clearSoft * 0.5 + 1e-3, d);
    n -= m * P.clear * 1.5;
  }
  return clamp(n, 0, 1);
}

/**
 * Density variation: re-space the stripe boundaries so some regions are dense and others open.
 * f(u) in -1..1 per position: per letter/shape (seeded value per box) or a smooth noise curve.
 * Stripe widths scale with exp(k·f), done by inverting the cumulative density.
 */
function applyDensity(us, P, mask, flip) {
  const axis = flip ? 'y' : 'x';
  const ok = mask?.letters?.length && mask.letters.every((b) => b.axis === 'any' || b.axis === axis);
  const boxes = P.densityBy !== 'smooth' && ok ? mask.letters : null;
  let f;
  if (boxes) {
    const rng = mulberry32((P.seed | 0) * 7 + 11);
    const vals = boxes.map(() => rng() * 2 - 1);
    const sigma = Math.max(0.005, (boxes.reduce((a, b) => a + b.w, 0) / boxes.length) * 0.45);
    f = (u) => {
      let num = 0, den = 1e-3;
      for (let i = 0; i < boxes.length; i++) {
        const k = Math.exp(-(((u - boxes[i].c) / sigma) ** 2));
        num += vals[i] * k;
        den += k;
      }
      return num / den;
    };
  } else {
    const N = noiseFor((P.seed | 0) + 101);
    f = (u) => clamp(N.noise3(u * P.densityScale + 3.7, 1.3, 0.5) * 2.2, -1, 1);
  }
  const M = 600;
  const g = new Float64Array(M + 1);
  for (let j = 1; j <= M; j++) g[j] = g[j - 1] + Math.exp(-2.6 * P.densityVar * f((j - 0.5) / M));
  for (let j = 1; j <= M; j++) g[j] /= g[M];
  let j = 0;
  for (let c = 0; c < us.length; c++) {
    const t = us[c];
    while (j < M - 1 && g[j + 1] < t) j++;
    const span = g[j + 1] - g[j] || 1;
    us[c] = (j + clamp((t - g[j]) / span, 0, 1)) / M;
  }
}

/**
 * The Offset pattern as plain rectangles in frame pixels, before drawing.
 * inkM / fillM hold [band, tone, stripe] per rect so Dimension can lift them onto planes.
 */
export function layout(P, env) {
  // Orientation: the stripe layout is built in "layout space" (w × h). Vertical swaps the axes,
  // so bands run top-to-bottom; Auto does that for portrait frames. Sources stay upright.
  const fw = env.w, fh = env.h;
  const flip = P.orient === 'vertical' || ((P.orient ?? 'auto') === 'auto' && fh > fw * 1.02);
  const w = flip ? fh : fw;
  const h = flip ? fw : fh;
  const covAt = (m, x0, y0, x1, y1) => (flip ? coverage(m, y0 / h, x0 / w, y1 / h, x1 / w) : coverage(m, x0 / w, y0 / h, x1 / w, y1 / h));
  const t = env.t || 0;

  // A tool can hand in its own source mask ({ data, mw, mh }, darkness = shape), e.g. Disaggregation.
  const { mask, status } = env.mask ? { mask: env.mask, status: 'ok' } : getMask(P, env);
  const rng = mulberry32((P.seed | 0) * 9973 + 17);
  const B = Math.max(1, P.bands | 0);
  const C = Math.max(1, P.columns | 0);
  const k = Math.max(1, Math.round(P.waves));
  const A = Math.min(0.985, P.compression);

  const hs = [];
  const jit = [];
  let sum = 0;
  for (let b = 0; b < B; b++) {
    const v = Math.max(0.15, 1 + P.bandVar * (rng() * 2 - 1) * 0.85);
    hs.push(v);
    sum += v;
    jit.push(rng() - 0.5);
  }
  const gap = (P.bandGap * h) / B;
  const per = Math.max(1, P.groupRows | 0);
  const groupGaps = P.groupGap > 0 ? Math.floor((B - 1) / per) : 0;
  const gGap = (P.groupGap * h) / B / 2;
  const avail = h - gap * (B - 1) - gGap * groupGaps;
  const gen = isGen(P);
  const N = gen ? noiseFor(P.seed | 0) : null;
  const aspect = fw / fh; // frame aspect, for masks and fields
  const drift = t * P.speed * 0.12;

  const inkR = [];
  const fillR = [];
  const inkM = [];
  const fillM = [];
  const ink = (x, y, rw, rh, b, tone, c) => { inkR.push(x, y, rw, rh); inkM.push(b, tone, c); };
  const fil = (x, y, rw, rh, b, tone, c) => { fillR.push(x, y, rw, rh); fillM.push(b, tone, c); };
  const xs = new Float64Array(C + 2);
  // Base stripe positions (0–1). Uneven widths are shared by every band so columns line up.
  const us = new Float64Array(C + 1);
  if (P.colVar > 0) {
    const crng = mulberry32((P.seed | 0) * 31 + 5);
    let acc = 0;
    for (let c = 0; c < C; c++) { us[c] = acc; acc += Math.max(0.05, 1 + P.colVar * (crng() * 2 - 1) * 0.95); }
    for (let c = 0; c < C; c++) us[c] /= acc;
    us[C] = 1;
  } else for (let c = 0; c <= C; c++) us[c] = c / C;
  if (P.densityVar > 0) applyDensity(us, P, mask, flip);
  const solid = P.tone !== 'tonal';
  const inside = !gen && P.placement === 'inside';
  const both = !gen && P.placement === 'both';
  const soft = inside && mask && P.spill > 0 ? blurred(mask, P.spillReach) : null;
  const gamma = Math.pow(4, (P.threshold - 0.5) * 2); // tonal contrast curve
  let y = 0;

  for (let b = 0; b < B; b++) {
    const bh = (hs[b] / sum) * avail;
    const y0 = y;
    y += bh + gap;
    if (groupGaps && (b + 1) % per === 0 && b < B - 1) y += gGap;
    // Step size: rows in the same step share one warp position -> blocky staircase.
    const q = Math.max(1, Math.round(1 + (P.stepSize || 0) * 7));
    const bw = Math.floor(b / q) * q;
    const phi = P.focus + bw * P.stepShift + jit[bw] * P.jitter + drift * (1 + P.stepMotion * (bw / B - 0.5) * 2)
      + P.wave * 0.25 * Math.sin(TAU * P.waveFreq * ((bw + 0.5) / B) + drift * TAU);
    // Row offset: every other row's stripe grid slides sideways (up to one stripe).
    const shift = b % 2 ? (P.rowOffset || 0) / C : 0;
    const s0 = Math.sin(TAU * phi);
    const warp = (u) => (u + (A * (Math.sin(TAU * (k * u + phi)) - s0)) / (TAU * k)) * w;
    // Bend: slide this band's whole stripe grid sideways along a smooth curve (top → bottom).
    // The grid repeats every frame width, so it wraps at the edges without gaps.
    const bendPx = (P.bend || 0) * w * 0.25 * Math.sin(TAU * (P.bendFreq || 1) * ((b + 0.5) / B) + (P.bendPhase || 0) * TAU + drift * TAU * 0.5);
    const cells = []; // x0, x1, stripe index
    for (let rep = -2; rep <= 2; rep++) {
      for (let c = 0; c < C; c++) {
        let x0 = warp(us[c] + rep + shift) + bendPx;
        let x1 = warp(us[c + 1] + rep + shift) + bendPx;
        if (x1 <= 0 || x0 >= w) continue;
        cells.push(Math.max(0, x0), Math.min(w, x1), c + rep * C);
      }
    }
    let runX = -1;
    let runEnd = 0;
    let runC = 0;
    const flush = () => {
      if (runX >= 0) fil(runX, y0, runEnd - runX, bh, b, 1, runC);
      runX = -1;
    };
    for (let i = 0; i < cells.length; i += 3) {
      const x0 = cells[i];
      const x1 = cells[i + 1];
      const cw = x1 - x0;
      if (cw <= 0.01) continue;
      const c = cells[i + 2]; // stripe index
      const lu = (x0 + x1) / 2 / w;
      const lv = (y0 + bh / 2) / h;
      const uc = flip ? lv : lu; // frame coordinates of the cell centre
      const vc = flip ? lu : lv;
      // Mask on text / image / video: leave the cleared area as plain background, with a dithered edge.
      if (!gen && P.clear > 0) {
        const d = Math.hypot((uc - P.clearX) * aspect, vc - P.clearY);
        const m = (1 - smoothstep(P.clearSize, P.clearSize + P.clearSoft * 0.5 + 1e-3, d)) * P.clear;
        const r = hash2(c, b);
        if (m > r) { flush(); continue; }
      }
      const cov = gen
        ? fieldCoverage(P, N, c, b, uc, vc, aspect, t * P.speed * 0.15)
        : mask ? covAt(mask, x0, y0, x1, y0 + bh) : 0;
      if (inside) {
        // Pattern lives in the shape; outside stays background (plus optional spill).
        const barW = P.bar > 0 ? P.bar : 1;
        let k2 = 0;
        if (cov > P.threshold) k2 = solid ? 1 : Math.min(1, Math.pow(cov, gamma));
        else if (soft) {
          const bc = covAt(soft, x0, y0, x1, y0 + bh);
          if (bc * P.spill * 2.2 > hash2(c, b)) k2 = Math.min(1, bc * 2.4); // smaller marks further out
        }
        if (k2 > 0.02) ink(x0, y0, cw * barW * k2, bh, b, k2, c);
        continue;
      }
      if (both) {
        // Stripes everywhere; inside the shape they invert (bar and gap swap).
        const on = solid ? cov > P.threshold : Math.pow(cov, gamma) > 0.5;
        if (on) ink(x0 + cw * P.bar, y0, cw * (1 - P.bar), bh, b, 1, c);
        else if (P.bar > 0) ink(x0, y0, cw * P.bar, bh, b, 0, c);
        continue;
      }
      if (solid) {
        if (cov > P.threshold) {
          if (runX < 0) { runX = x0; runC = c; }
          runEnd = x1;
          continue;
        }
        flush();
        if (P.bar > 0) ink(x0, y0, cw * P.bar, bh, b, 0, c);
      } else {
        if (P.bar > 0) ink(x0, y0, cw * P.bar, bh, b, 0, c);
        let a = Math.pow(cov, gamma);
        if (P.toneSteps >= 2) a = Math.round(a * (P.toneSteps - 1)) / (P.toneSteps - 1); // posterise: hard steps
        if (a > 0.02) fil(x0, y0, cw * Math.min(P.maxFill ?? 1, a * (P.toneSteps >= 2 ? P.maxFill ?? 1 : 1)), bh, b, a, c);
      }
    }
    if (runX >= 0) fil(runX, y0, runEnd - runX, bh, b, 1, runC);
  }

  if (flip) {
    // Back to frame space: swap x/y and width/height of every rect.
    for (const R of [inkR, fillR]) {
      for (let i = 0; i < R.length; i += 4) {
        const x = R[i], y2 = R[i + 1], rw = R[i + 2], rh = R[i + 3];
        R[i] = y2; R[i + 1] = x; R[i + 2] = rh; R[i + 3] = rw;
      }
    }
  }
  return { inkR, fillR, inkM, fillM, bands: B, groupRows: per, status };
}

function render(p, P, env) {
  p.clear(env.transparent ? null : P.bg);
  const L = layout(P, env);
  p.rects(L.inkR, P.ink);
  p.rects(L.fillR, P.fill);
  return { status: L.status };
}

export default {
  id: 'steps',
  name: 'Offset',
  tagline: 'Turn text, images and video into stepped stripe patterns',
  glyph: '<svg viewBox="0 0 20 20"><g fill="currentColor"><rect x="2" y="3" width="1" height="6"/><rect x="4.5" y="3" width="2" height="6"/><rect x="8.5" y="3" width="3" height="6"/><rect x="13.5" y="3" width="2" height="6"/><rect x="17" y="3" width="1" height="6"/><rect x="2" y="11" width="2.5" height="6"/><rect x="6.5" y="11" width="3" height="6"/><rect x="11.5" y="11" width="2" height="6"/><rect x="15" y="11" width="1" height="6"/><rect x="17.2" y="11" width=".6" height="6"/></g></svg>',
  params,
  defaultSeed: BRAND_RECIPE.seed,
  starters,
  acceptsMedia: (file) => (file.type.startsWith('video') ? 'video' : file.type.startsWith('image') ? 'image' : null),
  isVideo: (P) => isVideo(P),
  render,
};
