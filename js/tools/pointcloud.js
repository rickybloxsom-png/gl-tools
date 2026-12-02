// Point Cloud: a photo, a video or the webcam, given a simulated depth map and drawn as a cloud
// of points you can orbit in 3D. Depth is estimated from the picture itself (no ML model): a
// smooth base from brightness or a portrait/ground prior, plus fine relief from local detail.
// Points are flat circles or squares through the shared painter, so PNG, SVG and video export work.

import { clamp, TAU } from '../util.js';

const DEG = Math.PI / 180;
const isImage = (P) => P.source === 'image';
const isVideo = (P) => P.source === 'video';
const isCam = (P) => P.source === 'webcam';
const SAMPLE = 'asset:assets/sample-portrait.svg';

const params = [
  // Source
  { key: 'source', label: 'Source', type: 'select', ui: 'segmented', group: 'Source', essential: true, rerender: true, default: 'image',
    options: [['image', 'Image'], ['video', 'Video'], ['webcam', 'Webcam']] },
  { key: 'image', label: 'Image', type: 'media', accept: 'image/*', group: 'Source', essential: true, default: SAMPLE, when: isImage },
  { key: 'video', label: 'Video', type: 'media', accept: 'video/*', group: 'Source', essential: true, default: null, when: isVideo },
  { key: 'mirror', label: 'Mirror', type: 'toggle', group: 'Source', essential: true, default: true, when: isCam },
  { key: 'freeze', label: 'Freeze frame', type: 'toggle', group: 'Source', essential: true, default: false, when: isCam },
  { key: 'zoom', label: 'Scale', type: 'range', min: 0.3, max: 2.5, step: 0.01, unit: '×', snap: [1], group: 'Source', default: 0.9 },

  // Depth
  { key: 'depthFrom', label: 'Depth from', type: 'select', ui: 'segmented', group: 'Depth', essential: true, default: 'portrait',
    options: [['brightness', 'Brightness'], ['portrait', 'Portrait'], ['ground', 'Ground']] },
  { key: 'depth', label: 'Depth', type: 'range', min: 0, max: 1.5, step: 0.01, unit: '%', snap: [0], group: 'Depth', essential: true, default: 0.55 },
  { key: 'smooth', label: 'Smoothing', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Depth', essential: true, default: 0.4 },
  { key: 'detail', label: 'Surface detail', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Depth', default: 0.35 },
  { key: 'cut', label: 'Remove background', type: 'range', min: 0, max: 0.95, step: 0.01, unit: '%', snap: [0], group: 'Depth', essential: true, default: 0 },
  { key: 'invertDepth', label: 'Invert depth', type: 'toggle', group: 'Depth', default: false },
  { key: 'showDepth', label: 'Show depth map', type: 'toggle', group: 'Depth', default: false },

  // Points
  { key: 'density', label: 'Density', type: 'range', min: 16, max: 360, step: 1, group: 'Points', essential: true, default: 140 },
  { key: 'pointSize', label: 'Point size', type: 'range', min: 0.1, max: 4, step: 0.01, unit: '×', snap: [1], group: 'Points', essential: true, default: 1 },
  { key: 'sizeBy', label: 'Size by', type: 'select', ui: 'segmented', group: 'Points', essential: true, default: 'even',
    options: [['even', 'Even'], ['depth', 'Depth'], ['brightness', 'Brightness']] },
  { key: 'sizeAmount', label: 'Size range', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', group: 'Points', default: 0.7, when: (P) => P.sizeBy !== 'even' },
  { key: 'pointShape', label: 'Shape', type: 'select', ui: 'segmented', group: 'Points', default: 'circle', options: [['circle', 'Circle'], ['square', 'Square']] },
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
  { key: 'fog', label: 'Depth fade', type: 'range', min: 0, max: 1, step: 0.01, unit: '%', snap: [0], group: 'Colour', default: 0.25 },

  // Motion
  { key: 'sway', label: 'Sway', type: 'range', min: 0, max: 60, step: 1, unit: '°', group: 'Motion', default: 0 },
  { key: 'swaySpeed', label: 'Sway speed', type: 'range', min: 0.05, max: 1, step: 0.01, group: 'Motion', default: 0.25, when: (P) => P.sway > 0 },
  { key: 'spin', label: 'Spin', type: 'range', min: -1, max: 1, step: 0.01, snap: [0], group: 'Motion', default: 0 },
];

const starters = [
  // (Not 'Portrait': the app renames any preset of that name to Offset's 'Shape fill'.)
  { label: 'Head', params: { source: 'image', image: SAMPLE, aspect: '1:1', yaw: -32, pitch: 10, density: 150, depthFrom: 'portrait' } },
  { label: 'Halftone', params: { source: 'image', image: SAMPLE, aspect: '1:1', yaw: -50, pitch: 18, density: 110, sizeBy: 'brightness', sizeAmount: 0.95, pointSize: 1.8, colorMode: 'mono', depth: 0.8, cut: 0.2 } },
  { label: 'Depth map', params: { source: 'image', image: SAMPLE, aspect: '1:1', yaw: 0, pitch: 0, showDepth: true, density: 200, colorMode: 'mono' } },
  { label: 'Webcam', params: { source: 'webcam', aspect: '16:9', yaw: -25, pitch: 8, density: 160, depthFrom: 'portrait', cut: 0.25 } },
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

function sample(P, src) {
  const long = Math.round(clamp(P.density, 8, 600));
  const gw = src.w >= src.h ? long : Math.max(2, Math.round((long * src.w) / src.h));
  const gh = src.w >= src.h ? Math.max(2, Math.round((long * src.h) / src.w)) : long;
  const key = [src.id, gw, gh, src.mirror, P.depthFrom, P.smooth, P.detail, P.invertDepth].join('|');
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

  // Base depth: a smooth field the picture sits on. Near = 1, far = 0.
  const R = Math.max(1, Math.round(Math.max(gw, gh) * (0.01 + P.smooth * 0.09)));
  const soft = blur(lum, gw, gh, R);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { lo = Math.min(lo, soft[i]); hi = Math.max(hi, soft[i]); }
  const span = hi - lo || 1;
  const fine = blur(lum, gw, gh, 1);
  const depth = new Float32Array(n);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      const nx = (x + 0.5) / gw - 0.5, ny = (y + 0.5) / gh - 0.5;
      const b = (soft[i] - lo) / span; // brightness, stretched to 0…1
      let base;
      if (P.depthFrom === 'portrait') {
        // A head-and-shoulders dome: centre and the upper middle come forward, edges fall away.
        const head = Math.exp(-((nx * nx) / 0.07 + ((ny + 0.08) * (ny + 0.08)) / 0.11));
        const body = Math.exp(-((nx * nx) / 0.16 + ((ny - 0.42) * (ny - 0.42)) / 0.05)) * 0.7;
        // Brightness only shapes the subject, so a bright wall behind doesn't come forward.
        const dome = Math.max(head, body);
        base = 0.6 * dome + 0.4 * b * (0.3 + 0.7 * dome);
      } else if (P.depthFrom === 'ground') {
        // A floor running away from the viewer: the bottom of the frame is nearest.
        base = 0.65 * (ny + 0.5) + 0.35 * b;
      } else {
        base = b;
      }
      const relief = (fine[i] - soft[i]) * 2.2 * P.detail;
      let d = clamp(base + relief, 0, 1);
      if (P.invertDepth) d = 1 - d;
      depth[i] = alpha[i] < 0.1 ? -1 : d; // transparent pixels make no points
    }
  }
  frame = { key, gw, gh, rgb, lum, depth };
  return frame;
}

// ---------- colour ----------

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (r, g, b) => `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')}`;

// ---------- render ----------

function render(p, P, env) {
  const { w, h } = env;
  const t = env.t || 0;
  p.clear(env.transparent ? null : P.bg);
  const src = sourceElement(P, env);
  if (src.status) return { status: src.status };
  const F = sample(P, src);
  const { gw, gh, rgb, lum, depth } = F;

  // Fit the picture inside the frame; depth is measured in the same units as its height.
  const fit = Math.min(w / gw, h / gh) * P.zoom;
  const zScale = P.depth * Math.max(gw, gh) * 0.5;

  const yaw = (P.yaw + (P.sway ? Math.sin(t * TAU * P.swaySpeed) * P.sway : 0) + t * (P.spin || 0) * 40) * DEG;
  const pitch = P.pitch * DEG;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const reach = Math.hypot(gw, gh, zScale) * 0.5;
  const D = P.persp > 0.001 ? reach * (1.4 + 6 * (1 - P.persp)) : Infinity;
  const ox = w / 2 + (P.panX * w) / 2, oy = h / 2 + (P.panY * h) / 2;

  const baseR = Math.max(0.15, (fit * 0.42 * P.pointSize));
  const ink = hex(P.ink), ink2 = hex(P.ink2), bgc = hex(P.bg);
  const showDepth = P.showDepth;
  const rand = (i) => { const s = Math.sin(i * 12.9898) * 43758.5453; return s - Math.floor(s); };

  const pts = []; // [sx, sy, r, z, R, G, B]
  let zMin = Infinity, zMax = -Infinity;
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      const d = depth[i];
      if (d < 0 || d < P.cut) continue;
      const L = lum[i];
      let s = 1;
      if (P.sizeBy === 'depth') s = 1 - P.sizeAmount + P.sizeAmount * d * 1.4;
      else if (P.sizeBy === 'brightness') {
        if (L < P.minSize) continue;
        s = 1 - P.sizeAmount + P.sizeAmount * L * 1.4;
      }
      if (s <= 0.02) continue;
      let gx = x + 0.5 - gw / 2, gy = y + 0.5 - gh / 2;
      if (P.scatter) { gx += (rand(i) - 0.5) * P.scatter; gy += (rand(i + 7.1) - 0.5) * P.scatter; }
      const gz = (d - 0.5) * zScale;
      // orbit: yaw about the vertical axis, then tilt about the horizontal
      const x1 = gx * cy + gz * sy, z1 = -gx * sy + gz * cy;
      const y2 = gy * cp - z1 * sp, z2 = gy * sp + z1 * cp;
      const f = D === Infinity ? 1 : D / (D - z2);
      if (f <= 0) continue;
      const r = baseR * s * f;
      let R, G, B;
      if (showDepth) { R = G = B = d * 255; }
      else if (P.colorMode === 'mono') [R, G, B] = ink;
      else if (P.colorMode === 'depth') { R = ink2[0] + (ink[0] - ink2[0]) * d; G = ink2[1] + (ink[1] - ink2[1]) * d; B = ink2[2] + (ink[2] - ink2[2]) * d; }
      else {
        R = rgb[i * 3]; G = rgb[i * 3 + 1]; B = rgb[i * 3 + 2];
        if (P.boost) { const m = (R + G + B) / 3, k = 1 + P.boost * 1.5; R = m + (R - m) * k; G = m + (G - m) * k; B = m + (B - m) * k; R *= 1 + P.boost * 0.35; G *= 1 + P.boost * 0.35; B *= 1 + P.boost * 0.35; }
      }
      pts.push(ox + x1 * f * fit, oy + y2 * f * fit, r, z2, R, G, B);
      if (z2 < zMin) zMin = z2;
      if (z2 > zMax) zMax = z2;
    }
  }
  if (!pts.length) return { status: 'ok' };

  // Far points first. Colours are grouped into buckets per depth slice so each fill is one path.
  const N = pts.length / 7;
  const idx = new Uint32Array(N);
  for (let k = 0; k < N; k++) idx[k] = k;
  idx.sort((a, b) => pts[a * 7 + 3] - pts[b * 7 + 3]);
  const SLICES = 10;
  const zr = zMax - zMin || 1;
  const fog = P.fog;
  const square = P.pointShape === 'square';
  let slice = -1, buckets = new Map();
  const flush = () => {
    for (const [col, list] of buckets) square ? p.rects(list, col, 1) : p.circles(list, col, 1);
    buckets = new Map();
  };
  for (let k = 0; k < N; k++) {
    const j = idx[k] * 7;
    const near = (pts[j + 3] - zMin) / zr; // 0 far … 1 near
    const sl = Math.min(SLICES - 1, Math.floor(near * SLICES));
    if (sl !== slice) { flush(); slice = sl; }
    const fade = fog * (1 - near) * 0.85;
    let R = pts[j + 4], G = pts[j + 5], B = pts[j + 6];
    if (fade > 0 && !env.transparent) { R += (bgc[0] - R) * fade; G += (bgc[1] - G) * fade; B += (bgc[2] - B) * fade; }
    // quantise to 32 levels a channel so similar colours share one path
    const col = toHex((Math.round(R / 8) * 8), (Math.round(G / 8) * 8), (Math.round(B / 8) * 8));
    let list = buckets.get(col);
    if (!list) buckets.set(col, (list = []));
    const r = pts[j + 2];
    if (square) list.push(pts[j] - r, pts[j + 1] - r, r * 2, r * 2);
    else list.push(pts[j], pts[j + 1], r);
  }
  flush();
  return { status: 'ok' };
}

export default {
  id: 'pointcloud',
  name: 'Point Cloud',
  tagline: 'Photos, video or webcam as a 3D point cloud',
  params,
  starters,
  groupOrder: ['Format', 'Source', 'Depth', 'Points', 'Camera', 'Colour', 'Motion'],
  seedGroup: 'Hidden',
  starterSet: 1,
  orbitDrag: { x: 'yaw', y: 'pitch' },
  acceptsMedia: (file) => (file.type.startsWith('video') ? 'video' : file.type.startsWith('image') ? 'image' : null),
  isVideo: (P) => isVideo(P),
  live,
  render,
};
