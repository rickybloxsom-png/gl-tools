// Point Cloud: a photo, a video or the webcam, given a simulated depth map and drawn as a cloud
// of points you can orbit in 3D. Depth is estimated from the picture itself (no ML model): a
// smooth base from brightness or a portrait/ground prior, plus fine relief from local detail.
// Points are flat circles or squares through the shared painter, so PNG, SVG and video export work.

import { clamp, TAU } from '../util.js';
import { parseModel } from '../mesh.js';

const DEG = Math.PI / 180;
const isImage = (P) => P.source === 'image';
const isVideo = (P) => P.source === 'video';
const isCam = (P) => P.source === 'webcam';
const isModel = (P) => P.source === 'model';
const notModel = (P) => !isModel(P);
const SAMPLE = 'asset:assets/sample-portrait.svg';

const params = [
  // Source
  { key: 'source', label: 'Source', type: 'select', ui: 'segmented', group: 'Source', essential: true, rerender: true, default: 'image',
    options: [['image', 'Image'], ['video', 'Video'], ['webcam', 'Webcam'], ['model', '3D model']] },
  { key: 'model', label: '3D model', type: 'media', accept: '.obj,.glb,model/gltf-binary,model/obj', group: 'Source', essential: true, default: null, when: isModel },
  { key: 'image', label: 'Image', type: 'media', accept: 'image/*', group: 'Source', essential: true, default: SAMPLE, when: isImage },
  { key: 'video', label: 'Video', type: 'media', accept: 'video/*', group: 'Source', essential: true, default: null, when: isVideo },
  { key: 'mirror', label: 'Mirror', type: 'toggle', group: 'Source', essential: true, default: true, when: isCam },
  { key: 'freeze', label: 'Freeze frame', type: 'toggle', group: 'Source', essential: true, default: false, when: isCam },
  { key: 'zoom', label: 'Scale', type: 'range', min: 0.3, max: 2.5, step: 0.01, unit: '×', snap: [1], group: 'Source', default: 0.9 },

  // Depth
  { key: 'depthFrom', label: 'Depth from', type: 'select', ui: 'segmented', group: 'Depth', essential: true, default: 'portrait',
    options: [['portrait', 'Subject'], ['brightness', 'Brightness'], ['ground', 'Ground']] , when: notModel },
  { key: 'depth', label: 'Depth', type: 'range', min: 0, max: 1.5, step: 0.01, unit: '%', snap: [0], group: 'Depth', essential: true, default: 0.55 , when: notModel },
  { key: 'smooth', label: 'Smoothing', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Depth', essential: true, default: 0.4 , when: notModel },
  { key: 'detail', label: 'Surface detail', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Depth', default: 0.35 , when: notModel },
  { key: 'cut', label: 'Remove background', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', snap: [0], group: 'Depth', essential: true, default: 0 , when: notModel },
  { key: 'bgTol', label: 'Background match', type: 'range', min: 0.02, max: 0.5, step: 0.01, unit: '%', group: 'Depth', default: 0.12, when: (P) => notModel(P) && (P.cut > 0 || P.depthFrom === 'portrait') },
  { key: 'invertDepth', label: 'Invert depth', type: 'toggle', group: 'Depth', default: false , when: notModel },
  { key: 'showDepth', label: 'Show depth map', type: 'toggle', group: 'Depth', default: false , when: notModel },

  // Points
  { key: 'density', label: 'Density', type: 'range', min: 16, max: 360, step: 1, group: 'Points', essential: true, default: 140 },
  { key: 'pointSize', label: 'Point size', type: 'range', min: 0.1, max: 4, step: 0.01, unit: '×', snap: [1], group: 'Points', essential: true, default: 1 },
  { key: 'sizeBy', label: 'Size by', type: 'select', ui: 'segmented', group: 'Points', essential: true, default: 'even',
    options: [['even', 'Even'], ['depth', 'Depth'], ['brightness', 'Brightness']] },
  { key: 'sizeAmount', label: 'Size range', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Points', default: 0.7, when: (P) => P.sizeBy !== 'even' },
  { key: 'pointShape', label: 'Shape', type: 'select', ui: 'segmented', group: 'Points', essential: true, default: 'square', options: [['square', 'Square'], ['circle', 'Circle']] },
  // Which way the squares face: always at the camera, along the subject's own forward direction
  // (they turn with the cloud and foreshorten), or tilted to follow the depth surface.
  { key: 'facing', label: 'Squares face', type: 'select', ui: 'segmented', group: 'Points', essential: true, default: 'subject',
    options: [['camera', 'Camera'], ['subject', 'Forward'], ['surface', 'Surface']], when: (P) => P.pointShape === 'square' },
  { key: 'hideBack', label: 'Hide back', type: 'toggle', group: 'Points', essential: true, default: true, when: isModel },
  { key: 'scatter', label: 'Scatter', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', snap: [0], group: 'Points', default: 0 },
  { key: 'minSize', label: 'Skip dark points', type: 'range', min: 0, max: 0.9, step: 0.01, unit: '%', snap: [0], group: 'Points', default: 0, when: (P) => P.sizeBy === 'brightness' },

  // Camera
  { key: 'yaw', label: 'Orbit', type: 'range', min: -180, max: 180, step: 1, unit: '°', snap: [-90, -45, 0, 45, 90], quickStep: 45, group: 'Camera', essential: true, default: -28 },
  { key: 'pitch', label: 'Tilt', type: 'range', min: -80, max: 80, step: 1, unit: '°', snap: [0], quickStep: 15, group: 'Camera', essential: true, default: 12 },
  { key: 'persp', label: 'Perspective', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Camera', default: 0.45 },
  { key: 'panX', label: 'Pan x', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },
  { key: 'panY', label: 'Pan y', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Camera', default: 0 },

  // Colour
  { key: 'colorMode', label: 'Points', type: 'select', ui: 'segmented', group: 'Colour', essential: true, default: 'image',
    options: [['image', 'Image'], ['mono', 'Single'], ['depth', 'Depth']] },
  { key: 'bg', label: 'Background', type: 'color', group: 'Colour', essential: true, default: '#030504' },
  { key: 'ink', label: 'Point colour', type: 'color', group: 'Colour', essential: true, default: '#f5f4f3', when: (P) => P.colorMode !== 'image' },
  { key: 'ink2', label: 'Far colour', type: 'color', group: 'Colour', default: '#555552', when: (P) => P.colorMode === 'depth' },
  { key: 'boost', label: 'Colour boost', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Colour', default: 0.2, when: (P) => P.colorMode === 'image' },
  { key: 'exposure', label: 'Exposure', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Colour', default: 0, when: (P) => P.colorMode === 'image' },
  { key: 'fog', label: 'Depth fade', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', snap: [0], group: 'Colour', default: 0.25 },
  { key: 'light', label: 'Light', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Colour', default: 0.6, when: isModel },
  { key: 'fadeBottom', label: 'Fade bottom', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', snap: [0], group: 'Colour', default: 0 },

  // Motion
  { key: 'sway', label: 'Sway', type: 'range', min: 0, max: 60, step: 1, unit: '°', group: 'Motion', default: 0 },
  { key: 'swaySpeed', label: 'Sway speed', type: 'range', min: 0.05, max: 1, step: 0.01, group: 'Motion', default: 0.25, when: (P) => P.sway > 0 },
  { key: 'spin', label: 'Spin', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Motion', default: 0 },
];

const starters = [
  // After the reference: forward-facing squares in the photo's own colours on white, fading out at the chest.
  { label: 'Sculpt', params: { source: 'image', image: SAMPLE, aspect: '4:5', bg: '#ffffff', colorMode: 'image', boost: 0, depthFrom: 'portrait', depth: 0.7,
    cut: 0.5, pointShape: 'square', facing: 'surface', density: 120, pointSize: 1.05, yaw: -34, pitch: 0, persp: 0.3, fog: 0, fadeBottom: 0.55, detail: 0.5, exposure: -0.3 } },
  // (Not 'Portrait': the app renames any preset of that name to Offset's 'Shape fill'.)
  { label: 'Head', params: { source: 'image', image: SAMPLE, aspect: '1:1', yaw: -32, pitch: 10, density: 150, depthFrom: 'portrait' } },
  { label: 'Halftone', params: { source: 'image', image: SAMPLE, aspect: '1:1', yaw: -50, pitch: 18, density: 110, sizeBy: 'brightness', sizeAmount: 0.95, pointSize: 1.8, colorMode: 'mono', depth: 0.8, cut: 0.2 } },
  { label: 'Depth map', params: { source: 'image', image: SAMPLE, aspect: '1:1', yaw: 0, pitch: 0, showDepth: true, density: 200, colorMode: 'mono' } },
  { label: 'Webcam', params: { source: 'webcam', aspect: '16:9', yaw: -25, pitch: 8, density: 160, depthFrom: 'portrait', cut: 0.25 } },
  // Until a model is uploaded, the 3D model source shows a built-in sphere.
  { label: '3D model', params: { source: 'model', model: null, aspect: '1:1', yaw: -30, pitch: 15, density: 160, pointShape: 'square', facing: 'surface', colorMode: 'image', fog: 0.3 } },
  { label: 'Sway', params: { source: 'image', image: SAMPLE, aspect: '9:16', yaw: 0, pitch: 6, sway: 35, swaySpeed: 0.2, density: 170, colorMode: 'depth', ink: '#f5f4f3', ink2: '#3a3a38', cut: 0.15 } },
];

// ---------- webcam ----------
// One shared camera stream, started when Webcam is the source and stopped when it isn't.

const cam = { el: null, stream: null, state: 'off', error: '' }; // off | starting | on | denied

function startCam() {
  if (cam.state === 'starting' || cam.state === 'on' || cam.state === 'denied') return;
  if (!navigator.mediaDevices?.getUserMedia) { cam.state = 'denied'; cam.error = 'unsupported'; return; }
  cam.state = 'starting';
  navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false })
    .then(async (stream) => {
      if (cam.state !== 'starting') { stream.getTracks().forEach((t) => t.stop()); return; }
      const v = cam.el || (cam.el = Object.assign(document.createElement('video'), { muted: true, playsInline: true }));
      v.srcObject = stream;
      cam.stream = stream;
      await v.play().catch(() => {});
      cam.state = 'on';
    })
    .catch((e) => { cam.state = 'denied'; cam.error = e?.name || 'error'; });
}

function stopCam() {
  cam.stream?.getTracks().forEach((t) => t.stop());
  cam.stream = null;
  if (cam.el) cam.el.srcObject = null;
  if (cam.state !== 'denied') cam.state = 'off';
}

/** Called by the app every frame: keeps the camera in step and asks for redraws while it's live. */
function live(P) {
  if (!P || !isCam(P)) {
    stopCam();
    if (cam.state === 'denied') cam.state = 'off'; // picking Webcam again asks again
    return false;
  }
  startCam();
  return cam.state === 'starting' || (cam.state === 'on' && !P.freeze);
}

// ---------- sampling + depth ----------

const scv = document.createElement('canvas');
const sctx = scv.getContext('2d', { willReadFrequently: true });
let frame = { key: null, gw: 0, gh: 0, rgb: null, lum: null, depth: null };

function sourceElement(P, env) {
  if (isCam(P)) {
    if (cam.state === 'denied') return { status: 'camera-off' };
    if (cam.state !== 'on' || !cam.el?.videoWidth) return { status: 'camera-wait' };
    return { el: cam.el, w: cam.el.videoWidth, h: cam.el.videoHeight, live: !P.freeze, mirror: P.mirror, id: 'cam' };
  }
  const id = isVideo(P) ? P.video : P.image;
  if (!id) return { status: 'empty' };
  const m = env.media(id);
  if (!m || m.status !== 'ready') return { status: m ? m.status : 'empty' };
  return { el: m.el, w: m.w, h: m.h, live: m.kind === 'video', id };
}

function boxBlur(src, w, h, r) {
  if (r < 1) return src;
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * r + 1);
      acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

const blur = (a, w, h, r) => boxBlur(boxBlur(a, w, h, r), w, h, r); // two passes ≈ a soft Gaussian

function subjectMask(rgb, alpha, gw, gh, tol) {
  const n = gw * gh;
  // Background colour: the median of the border pixels.
  const border = [[], [], []];
  for (let x = 0; x < gw; x++) for (const y of [0, gh - 1]) { const i = y * gw + x; for (let c = 0; c < 3; c++) border[c].push(rgb[i * 3 + c]); }
  for (let y = 0; y < gh; y++) for (const x of [0, gw - 1]) { const i = y * gw + x; for (let c = 0; c < 3; c++) border[c].push(rgb[i * 3 + c]); }
  const med = border.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
  const diff = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    diff[i] = alpha[i] < 0.1 ? 0
      : Math.max(Math.abs(rgb[i * 3] - med[0]), Math.abs(rgb[i * 3 + 1] - med[1]), Math.abs(rgb[i * 3 + 2] - med[2])) / 255;
  }
  const d = blur(diff, gw, gh, 1);
  // Flood the background in from the border through pixels that match it; whatever it can't
  // reach is subject, so a white highlight inside the face stays part of the face.
  const bg = new Uint8Array(n);
  const stack = [];
  const push = (i) => { if (!bg[i] && d[i] < tol) { bg[i] = 1; stack.push(i); } };
  for (let x = 0; x < gw; x++) { push(x); push((gh - 1) * gw + x); }
  for (let y = 0; y < gh; y++) { push(y * gw); push(y * gw + gw - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % gw;
    if (x > 0) push(i - 1);
    if (x < gw - 1) push(i + 1);
    if (i >= gw) push(i - gw);
    if (i < n - gw) push(i + gw);
  }
  const m = new Float32Array(n);
  for (let i = 0; i < n; i++) m[i] = bg[i] ? 0 : 1;
  return blur(m, gw, gh, 1); // soften the outline a touch
}

function sample(P, src) {
  const long = Math.round(clamp(P.density, 8, 600));
  const gw = src.w >= src.h ? long : Math.max(2, Math.round((long * src.w) / src.h));
  const gh = src.w >= src.h ? Math.max(2, Math.round((long * src.h) / src.w)) : long;
  const key = [src.id, gw, gh, src.mirror, P.depthFrom, P.smooth, P.detail, P.invertDepth, P.cut, P.bgTol].join('|');
  if (!src.live && frame.key === key) return frame;

  scv.width = gw;
  scv.height = gh;
  sctx.setTransform(src.mirror ? -1 : 1, 0, 0, 1, src.mirror ? gw : 0, 0);
  sctx.clearRect(0, 0, gw, gh);
  sctx.drawImage(src.el, 0, 0, gw, gh);
  const px = sctx.getImageData(0, 0, gw, gh).data;
  const n = gw * gh;
  const rgb = new Uint8ClampedArray(n * 3), lum = new Float32Array(n), alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
    lum[i] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    alpha[i] = px[i * 4 + 3] / 255;
  }

  // Subject: everything that differs from the background colour (read from the picture's border),
  // with enclosed gaps (highlights, a white collar) filled. 1 = subject, 0 = background.
  const subject = subjectMask(rgb, alpha, gw, gh, P.bgTol ?? 0.12);

  // Base depth, near = 1 and far = 0.
  const side = Math.max(gw, gh);
  const R = Math.max(1, Math.round(side * (0.01 + P.smooth * 0.09)));
  const soft = blur(lum, gw, gh, R);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { lo = Math.min(lo, soft[i]); hi = Math.max(hi, soft[i]); }
  const span = hi - lo || 1;
  const fine = blur(lum, gw, gh, 1);
  let dome = null;
  if (P.depthFrom === 'portrait') {
    // Inflate the silhouette: blurring the mask heavily makes a rounded form, highest in the middle
    // of the subject and falling away at its outline, whatever the lighting.
    const Rd = Math.max(2, Math.round(side * (0.05 + P.smooth * 0.06)));
    dome = blur(blur(subject, gw, gh, Rd), gw, gh, Rd);
    let m = 0;
    for (let i = 0; i < n; i++) { dome[i] *= subject[i]; m = Math.max(m, dome[i]); }
    for (let i = 0; i < n; i++) dome[i] = Math.sqrt(dome[i] / (m || 1)); // rounder shoulders
  }
  const depth = new Float32Array(n);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      const ny = (y + 0.5) / gh - 0.5;
      const b = (soft[i] - lo) / span; // brightness, stretched to 0…1
      let base;
      if (dome) base = 0.08 + 0.8 * dome[i] + 0.12 * (b - 0.5) * subject[i]; // light only nudges it
      else if (P.depthFrom === 'ground') base = 0.65 * (ny + 0.5) + 0.35 * b; // floor: bottom nearest
      else base = b;
      const relief = (fine[i] - soft[i]) * 2.2 * P.detail;
      let d = clamp(base + relief, 0, 1);
      if (P.invertDepth) d = 1 - d;
      depth[i] = alpha[i] < 0.1 || subject[i] < P.cut ? -1 : d; // no point: transparent or removed background
    }
  }
  frame = { key, gw, gh, rgb, lum, depth };
  return frame;
}

// ---------- colour ----------

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (r, g, b) => `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')}`;

// ---------- 3D models ----------
// Points scattered over the model's surface (by area, so density is even), or the file's own
// vertices for a points-only OBJ. Cached per file and point count; normalised to fit a 200-unit box.

const modelCache = { key: null, cloud: null };
const meshCache = new Map();

function sphere() {
  const positions = [], indices = [];
  const S = 48, T = 96;
  for (let i = 0; i <= S; i++) for (let j = 0; j <= T; j++) {
    const th = (i / S) * Math.PI, ph = (j / T) * TAU;
    positions.push(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph));
  }
  for (let i = 0; i < S; i++) for (let j = 0; j < T; j++) {
    const a = i * (T + 1) + j, b = a + T + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return { positions, indices, colors: null };
}

function modelCloud(P, env) {
  let mesh, id;
  if (P.model) {
    const m = env.media(P.model);
    if (!m || m.status !== 'ready') return { status: m ? m.status : 'empty' };
    if (m.kind !== 'model') return { status: 'missing' };
    id = P.model;
    mesh = meshCache.get(id);
    if (!mesh) {
      try { mesh = parseModel(m.buffer, m.name); } catch { return { status: 'missing' }; }
      meshCache.set(id, mesh);
    }
  } else {
    id = 'sphere';
    mesh = meshCache.get(id) || meshCache.set(id, sphere()).get(id);
  }
  const N = Math.min(90000, Math.round(P.density * P.density));
  const key = `${id}|${N}`;
  if (modelCache.key === key) return modelCache.cloud;

  const V = mesh.positions, I = mesh.indices, C = mesh.colors;
  if (!V.length) return { status: 'missing' };
  const pos = new Float32Array(N * 3), nrm = new Float32Array(N * 3), col = C ? new Float32Array(N * 3) : null;
  let hasNormals = true, area = 0;
  if (I.length >= 3) {
    // Area-weighted triangle picks, then a random point inside each.
    const tc = I.length / 3, cum = new Float64Array(tc);
    for (let t = 0; t < tc; t++) {
      const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
      const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
      const vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
      area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      cum[t] = area;
    }
    // Even spread: one point per equal share of the surface (stratified), placed inside its
    // triangle by a low-discrepancy sequence, so there are no clumps or holes.
    const G = 1.32471795724474602596, a1 = 1 / G, a2 = 1 / (G * G);
    for (let k = 0; k < N; k++) {
      const r = ((k + 0.5) / N) * area;
      let lo = 0, hi = tc - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
      const ia = I[lo * 3], ib = I[lo * 3 + 1], ic = I[lo * 3 + 2];
      let u = (0.5 + a1 * k) % 1, v = (0.5 + a2 * k) % 1;
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const wa = 1 - u - v;
      for (let c = 0; c < 3; c++) {
        pos[k * 3 + c] = V[ia * 3 + c] * wa + V[ib * 3 + c] * u + V[ic * 3 + c] * v;
        if (col) col[k * 3 + c] = C[ia * 3 + c] * wa + C[ib * 3 + c] * u + C[ic * 3 + c] * v;
      }
      const ux = V[ib * 3] - V[ia * 3], uy = V[ib * 3 + 1] - V[ia * 3 + 1], uz = V[ib * 3 + 2] - V[ia * 3 + 2];
      const vx = V[ic * 3] - V[ia * 3], vy = V[ic * 3 + 1] - V[ia * 3 + 1], vz = V[ic * 3 + 2] - V[ia * 3 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz) || 1;
      nrm[k * 3] = nx / nl; nrm[k * 3 + 1] = ny / nl; nrm[k * 3 + 2] = nz / nl;
    }
  } else {
    // Points-only file: take its vertices (every nth if there are more than N).
    hasNormals = false;
    const vc = V.length / 3, step = Math.max(1, vc / N);
    for (let k = 0; k < N; k++) {
      const s = Math.min(vc - 1, Math.floor(k * step));
      for (let c = 0; c < 3; c++) { pos[k * 3 + c] = V[s * 3 + c]; if (col) col[k * 3 + c] = C[s * 3 + c]; }
    }
  }
  // Normalise: centre the bounding box, longest side 200 units. Model y is up; screen y is down.
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < N; k++) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], pos[k * 3 + c]); mx[c] = Math.max(mx[c], pos[k * 3 + c]); }
  const ext = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1;
  const sc = 200 / ext;
  for (let k = 0; k < N; k++) {
    pos[k * 3] = (pos[k * 3] - (mn[0] + mx[0]) / 2) * sc;
    pos[k * 3 + 1] = -(pos[k * 3 + 1] - (mn[1] + mx[1]) / 2) * sc;
    pos[k * 3 + 2] = (pos[k * 3 + 2] - (mn[2] + mx[2]) / 2) * sc;
    nrm[k * 3 + 1] = -nrm[k * 3 + 1];
  }
  // Typical spacing between points, so squares come out about touching.
  const spacing = area > 0 ? Math.sqrt((area * sc * sc) / N) : 200 / Math.cbrt(N) / 1.5;
  const cloud = { N, pos, nrm, col, hasNormals, spacing };
  modelCache.key = key;
  modelCache.cloud = cloud;
  return cloud;
}

// ---------- render ----------
// Both sources produce the same point list: a position in world units (y down, z toward the
// viewer), a colour, and for squares two half-edge vectors that set which way each one faces.

const PK = 17; // [x, y, z, R, G, B, d, L, fadeBottom, ux, uy, uz, vx, vy, vz, sizeScale, hidden]

function imagePoints(P, F) {
  const { gw, gh, rgb, lum, depth } = F;
  const zScale = P.depth * Math.max(gw, gh) * 0.5;
  const facing = P.pointShape === 'square' ? P.facing || 'subject' : 'camera';
  const half = 0.42 * P.pointSize;
  const rand = (i) => { const s = Math.sin(i * 12.9898) * 43758.5453; return s - Math.floor(s); };
  const slope = (c, dx, dy) => {
    const x = c % gw, y = (c - x) / gw;
    const at = (xx, yy) => (xx < 0 || yy < 0 || xx >= gw || yy >= gh ? -1 : depth[yy * gw + xx]);
    const a = at(x - dx, y - dy), b = at(x + dx, y + dy), m = depth[c];
    const lo = a < 0 ? m : a, hi = b < 0 ? m : b;
    return clamp(((hi - lo) / (a < 0 || b < 0 ? 1 : 2)) * zScale, -2.5, 2.5); // steep edges would smear
  };
  const out = [];
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      const d = depth[i];
      if (d < 0) continue;
      const L = lum[i];
      if (P.sizeBy === 'brightness' && L < P.minSize) continue;
      let gx = x + 0.5 - gw / 2, gy = y + 0.5 - gh / 2;
      if (P.scatter) { gx += (rand(i) - 0.5) * P.scatter; gy += (rand(i + 7.1) - 0.5) * P.scatter; }
      const fb = P.fadeBottom > 0 ? clamp(((y + 0.5) / gh - (1 - P.fadeBottom * 0.7)) / (P.fadeBottom * 0.7), 0, 1) : 0;
      const su = facing === 'surface' ? slope(i, 1, 0) : 0, sv = facing === 'surface' ? slope(i, 0, 1) : 0;
      out.push(gx, gy, (d - 0.5) * zScale, rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], d, L, fb,
        half, 0, half * su, 0, half, half * sv, 1, 0);
    }
  }
  return { pts: out, unitPx: (w, h) => Math.min(w / gw, h / gh) * P.zoom, reach: Math.hypot(gw, gh, zScale) * 0.5 };
}

function modelPoints(P, M, rot) {
  const { N, pos, nrm, col, hasNormals, spacing } = M;
  const facing = P.pointShape === 'square' ? P.facing || 'subject' : 'camera';
  const half = 0.65 * spacing * P.pointSize;
  const ink = hex(P.ink);
  // Light from the upper left, in front of the camera; turns with the camera, not the model.
  const lx = -0.45, ly = -0.55, lz = 0.7;
  const out = [];
  for (let k = 0; k < N; k++) {
    const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
    let nx = nrm[k * 3], ny = nrm[k * 3 + 1], nz = nrm[k * 3 + 2];
    const [rnx, rny, rnz] = rot(nx, ny, nz);
    let hidden = 0;
    let shade = 1;
    if (hasNormals) {
      if (rnz < 0) {
        if (P.hideBack) hidden = 1; // facing away from the camera
        else { nx = -nx; ny = -ny; nz = -nz; } // light the inside like the outside
      }
      const dot = Math.abs(rnx * lx + rny * ly + rnz * lz);
      shade = 1 - P.light + P.light * (0.25 + 0.75 * dot);
    }
    let R, G, B;
    if (col) { R = col[k * 3] * 255; G = col[k * 3 + 1] * 255; B = col[k * 3 + 2] * 255; } else [R, G, B] = ink;
    R *= shade; G *= shade; B *= shade;
    // Square edges in the point's tangent plane (Surface), or flat to the model's front (Forward).
    let ux = half, uy = 0, uz = 0, vx = 0, vy = half, vz = 0;
    if (facing === 'surface' && hasNormals) {
      const ax = Math.abs(nx) < 0.9 ? 1 : 0, ay = ax ? 0 : 1; // any axis not along the normal
      let tx = ay * nz - 0 * ny, ty = 0 * nx - ax * nz, tz = ax * ny - ay * nx;
      const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
      ux = tx * half; uy = ty * half; uz = tz * half; vx = bx * half; vy = by * half; vz = bz * half;
    }
    out.push(x, y, z, R, G, B, -1, shade, 0, ux, uy, uz, vx, vy, vz, 1, hidden);
  }
  return { pts: out, unitPx: (w, h) => (Math.min(w, h) / 200) * P.zoom * 0.8, reach: 175 };
}

function render(p, P, env) {
  const { w, h } = env;
  const t = env.t || 0;
  p.clear(env.transparent ? null : P.bg);

  const yaw = (P.yaw + (P.sway ? Math.sin(t * TAU * P.swaySpeed) * P.sway : 0) + t * (P.spin || 0) * 40) * DEG;
  const pitch = P.pitch * DEG;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  // orbit: yaw about the vertical axis, then tilt about the horizontal
  const rot = (x, y, z) => {
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
    return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
  };

  let S;
  if (isModel(P)) {
    const M = modelCloud(P, env);
    if (M.status) return { status: M.status };
    S = modelPoints(P, M, rot);
  } else {
    const src = sourceElement(P, env);
    if (src.status) return { status: src.status };
    S = imagePoints(P, sample(P, src));
  }
  const { pts } = S;
  const fit = S.unitPx(w, h);
  const D = P.persp > 0.001 ? S.reach * (1.4 + 6 * (1 - P.persp)) : Infinity;
  const ox = w / 2 + (P.panX * w) / 2, oy = h / 2 + (P.panY * h) / 2;
  const proj = (x, y, z) => {
    const [x2, y2, z2] = rot(x, y, z);
    const f = D === Infinity ? 1 : D / (D - z2);
    return [ox + x2 * f * fit, oy + y2 * f * fit, z2, f];
  };

  const ink = hex(P.ink), ink2 = hex(P.ink2), bgc = hex(P.bg);
  const square = P.pointShape === 'square';
  const facing = square ? P.facing || 'subject' : 'camera';

  // Project centres and depth-sort, far first.
  const N = pts.length / PK;
  const zs = new Float32Array(N), keep = [];
  let zMin = Infinity, zMax = -Infinity;
  for (let k = 0; k < N; k++) {
    const j = k * PK;
    if (pts[j + 16]) continue;
    const [, , z2, f] = proj(pts[j], pts[j + 1], pts[j + 2]);
    if (f <= 0) continue;
    zs[k] = z2;
    keep.push(k);
    if (z2 < zMin) zMin = z2;
    if (z2 > zMax) zMax = z2;
  }
  if (!keep.length) return { status: 'ok' };
  keep.sort((a, b) => zs[a] - zs[b]);
  const zr = zMax - zMin || 1;

  const SLICES = 10;
  let slice = -1, buckets = new Map();
  const flush = () => {
    for (const [key, list] of buckets) {
      const [col, a] = key.split('|');
      const op = a ? Number(a) : 1;
      if (facing !== 'camera') p.polys(list, col, op);
      else if (square) p.rects(list, col, op);
      else p.circles(list, col, op);
    }
    buckets = new Map();
  };
  for (const k of keep) {
    const j = k * PK;
    const near = (zs[k] - zMin) / zr; // 0 far … 1 near
    const sl = Math.min(SLICES - 1, Math.floor(near * SLICES));
    if (sl !== slice) { flush(); slice = sl; }
    const fade = 1 - (1 - P.fog * (1 - near) * 0.85) * (1 - pts[j + 8]);
    if (fade >= 0.995) continue;

    // Size: even, by depth (nearer = bigger) or by brightness.
    const d = pts[j + 6] >= 0 ? pts[j + 6] : near, L = pts[j + 7];
    let s = 1;
    if (P.sizeBy === 'depth') s = 1 - P.sizeAmount + P.sizeAmount * d * 1.4;
    else if (P.sizeBy === 'brightness') s = 1 - P.sizeAmount + P.sizeAmount * L * 1.4;
    if (s <= 0.02) continue;

    let R, G, B;
    if (P.showDepth && notModel(P)) { R = G = B = d * 255; }
    else if (P.colorMode === 'mono') { [R, G, B] = ink; if (isModel(P)) { R *= L; G *= L; B *= L; } }
    else if (P.colorMode === 'depth') { R = ink2[0] + (ink[0] - ink2[0]) * d; G = ink2[1] + (ink[1] - ink2[1]) * d; B = ink2[2] + (ink[2] - ink2[2]) * d; }
    else {
      R = pts[j + 3]; G = pts[j + 4]; B = pts[j + 5];
      if (P.boost) { const m = (R + G + B) / 3, kk = 1 + P.boost * 1.5; R = m + (R - m) * kk; G = m + (G - m) * kk; B = m + (B - m) * kk; R *= 1 + P.boost * 0.35; G *= 1 + P.boost * 0.35; B *= 1 + P.boost * 0.35; }
      if (P.exposure) { const e = Math.pow(2, P.exposure * 1.6); R *= e; G *= e; B *= e; }
    }
    let alpha = '';
    if (fade > 0) {
      // Fade into the background colour; with a transparent export, fade out instead.
      if (env.transparent) alpha = (Math.round((1 - fade) * 12) / 12).toFixed(3);
      else { R += (bgc[0] - R) * fade; G += (bgc[1] - G) * fade; B += (bgc[2] - B) * fade; }
    }
    // quantise to 32 levels a channel so similar colours share one path
    const key = toHex(Math.round(R / 8) * 8, Math.round(G / 8) * 8, Math.round(B / 8) * 8) + (alpha ? `|${alpha}` : '');
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    const x = pts[j], y = pts[j + 1], z = pts[j + 2];
    if (facing === 'camera') {
      const [sx0, sy0, , f] = proj(x, y, z);
      const r = Math.max(0.15, Math.hypot(pts[j + 9], pts[j + 10], pts[j + 11]) * s * f * fit);
      if (square) list.push(sx0 - r, sy0 - r, r * 2, r * 2);
      else list.push(sx0, sy0, r);
      continue;
    }
    // Squares in 3D, from their two half-edge vectors: they turn and foreshorten with the cloud.
    const ux = pts[j + 9] * s, uy = pts[j + 10] * s, uz = pts[j + 11] * s, vx = pts[j + 12] * s, vy = pts[j + 13] * s, vz = pts[j + 14] * s;
    const q0 = proj(x - ux - vx, y - uy - vy, z - uz - vz), q1 = proj(x + ux - vx, y + uy - vy, z + uz - vz);
    const q2 = proj(x + ux + vx, y + uy + vy, z + uz + vz), q3 = proj(x - ux + vx, y - uy + vy, z - uz + vz);
    list.push([q0[0], q0[1], q1[0], q1[1], q2[0], q2[1], q3[0], q3[1]]);
  }
  flush();
  return { status: 'ok' };
}

export default {
  id: 'pointcloud',
  name: 'Point Cloud',
  // Disabled for now: greyed out in the switcher and can't be opened. Set locked to false to bring it back.
  locked: true,
  lockedLabel: 'Disabled',
  tagline: 'Photos, video, webcam or 3D models as a point cloud',
  params,
  starters,
  groupOrder: ['Format', 'Source', 'Depth', 'Points', 'Camera', 'Colour', 'Motion'],
  seedGroup: 'Hidden',
  starterSet: 4, // bump when the presets change
  orbitDrag: { x: 'yaw', y: 'pitch' },
  acceptsMedia: (file) => {
    if (/\.(obj|glb)$/i.test(file.name)) return { param: 'model', patch: { source: 'model' }, kind: 'model' };
    return file.type.startsWith('video') ? 'video' : file.type.startsWith('image') ? 'image' : null;
  },
  isVideo: (P) => isVideo(P),
  live,
  render,
};
