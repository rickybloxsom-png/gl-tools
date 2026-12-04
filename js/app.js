import { CanvasPainter, SvgPainter } from './painter.js';
import { media, addMedia, onMediaChange } from './media.js';
import { exportVideo, videoSupport } from './video.js';
import { el, uid, download, ago, fmtTime } from './util.js';
import { zip } from './zip.js';
import { animateFavicon } from './favicon.js';
import { initShared } from './shared.js';
import steps from './tools/steps.js';
import dimension from './tools/dimension.js';
import dataform from './tools/dataform.js';
import disaggregation from './tools/disaggregation.js';
import pointcloud from './tools/pointcloud.js';
import typedesigner from './tools/typedesigner.js';

// ---------------------------------------------------------------- tools

const TOOLS = [steps, dataform, dimension, disaggregation, typedesigner, pointcloud];

const ASPECTS = {
  '16:9': 16 / 9, '1.91:1': 1.91, '4:3': 4 / 3, '1:1': 1,
  '9:16': 9 / 16, '4:5': 4 / 5, '3:4': 3 / 4, 'A4': 1 / Math.SQRT2,
};

// Social sizes. Picking one sets the canvas to its aspect; the pack exports them all.
const SOCIAL = [
  { id: 'ig-post', platform: 'Instagram', name: 'Post', aspect: '1:1', w: 1080, h: 1080 },
  { id: 'ig-portrait', platform: 'Instagram', name: 'Portrait', aspect: '4:5', w: 1080, h: 1350 },
  { id: 'ig-portrait-34', platform: 'Instagram', name: 'Portrait 3:4', aspect: '3:4', w: 1080, h: 1440 },
  { id: 'ig-story', platform: 'Instagram', name: 'Story & Reel', aspect: '9:16', w: 1080, h: 1920 },
  { id: 'ig-landscape', platform: 'Instagram', name: 'Landscape', aspect: '1.91:1', w: 1080, h: 566 },
  { id: 'li-post', platform: 'LinkedIn', name: 'Post', aspect: '1.91:1', w: 1200, h: 627 },
  { id: 'li-square', platform: 'LinkedIn', name: 'Square', aspect: '1:1', w: 1200, h: 1200 },
  { id: 'x-post', platform: 'X', name: 'Post', aspect: '16:9', w: 1600, h: 900 },
];
const COMMON_HEAD = [
  { key: 'aspect', label: 'Format', type: 'select', ui: 'chips', group: 'Format', essential: true, default: '16:9',
    ui: 'grid', options: Object.keys(ASPECTS).map((k) => [k, k === '1:1' ? 'Square' : k]) },
];
const COMMON_TAIL = [{ key: 'seed', label: 'Variation', type: 'seed', group: 'Pattern', essential: true, default: 7 }];
const GROUP_ORDER = ['Format', 'Source', 'Pattern', 'Warp', 'Composition', 'Colour', 'Motion'];

for (const tl of TOOLS) {
  // The Variation seed sits in each tool's own group (Pattern for Offset, Array for Dimension).
  const tail = COMMON_TAIL.map((d) => ({ ...d, group: tl.seedGroup || d.group, ...(tl.seedWhen ? { when: tl.seedWhen } : {}) }));
  tl.schema = [...COMMON_HEAD, ...tl.params, ...tail];
  tl.defaults = Object.fromEntries(tl.schema.map((p) => [p.key, p.default]));
  if (tl.defaultSeed != null) tl.defaults.seed = tl.defaultSeed;
  tl.groups = (tl.groupOrder || GROUP_ORDER).filter((g) => tl.schema.some((p) => p.group === g));
}

// Black-to-white neutral ramp (includes the brand greys and study paper/ink).
const SWATCHES = [
  '#030504', '#21211f', '#3a3a38', '#555552', '#73736f', '#91918d', '#b0b0ab',
  '#c4c4bf', '#d4d4d0', '#e0e0e0', '#f2f0eb', '#f5f4f3', '#ffffff',
];
const SIZES = [1080, 1920, 2160, 3840];
const EXPORT_DEFAULTS = { format: 'png', size: 2160, sizeMode: 'standard', social: 'ig-post', transparent: false, duration: 8, fps: 30 };

// ---------------------------------------------------------------- state

const KEY = 'gimlet-studio:v2';

function newVersion(tl, params, n) {
  return { id: uid(), n, created: Date.now(), params: { ...tl.defaults, ...params }, thumb: null };
}

function load() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY)); } catch { /* ignore */ }
  s ||= {};
  s.ui = { tab: 'design', mode: 'essential', open: {}, tool: TOOLS[0].id, ...(s.ui || {}) };
  s.ui.exp = { ...EXPORT_DEFAULTS, ...(s.ui.exp || {}) };
  s.ui.open ||= {};
  delete s.ui.closed;
  s.tools ||= {};
  for (const tl of TOOLS) {
    let ts = s.tools[tl.id];
    if (!ts || !ts.versions?.length) ts = { versions: [], active: null };
    // Ready-made preset versions sit at the top of the rail, in order; the first is active.
    const STARTER_SET = tl.starterSet || 5;
    if (ts.starterSet !== STARTER_SET && tl.starters?.length) {
      ts.versions = ts.versions.filter((v) => !v.label); // drop an older preset set
      let n = Math.max(0, ...ts.versions.map((v) => v.n));
      const presets = tl.starters.map((st) => {
        const v = newVersion(tl, st.params, ++n);
        v.label = st.label;
        return v;
      });
      ts.versions = [...presets, ...ts.versions];
      ts.active = presets[0].id;
      ts.starterSet = STARTER_SET;
      ts.seenStarters = tl.starters.map((st) => st.label);
      delete ts.starters;
    }
    // One-time "reset all": every preset back to its defaults (deleted ones return)
    // and saved versions (V1, V2…) cleared. Bump PRESET_RESET to trigger it again.
    const PRESET_RESET = 2;
    if (ts.presetReset !== PRESET_RESET && tl.starters?.length && ts.versions.length) {
      const own = [];
      let n = Math.max(0, ...ts.versions.map((v) => v.n));
      const presets = tl.starters.map((st) => {
        const old = ts.versions.find((v) => v.label === st.label);
        const v = newVersion(tl, st.params, old ? old.n : ++n);
        if (old) v.id = old.id; // keep its place and selection
        v.label = st.label;
        return v;
      });
      ts.versions = [...presets, ...own];
      ts.seenStarters = tl.starters.map((st) => st.label);
      if (!ts.versions.some((v) => v.id === ts.active)) ts.active = presets[0].id;
    }
    ts.presetReset = PRESET_RESET;
    // Fill in settings added since a version was saved, before comparing anything.
    ts.versions.forEach((v) => { v.params = { ...tl.defaults, ...v.params }; });
    // Preset default changes reach saved copies that were never edited (only these keys differ).
    const PRESET_UPGRADES = {
      Scatter: ['shapeLayout', 'bands', 'columns', 'bar', 'jitter', 'waves', 'bandVar', 'colVar', 'bandGap', 'seed'],
      'Shape fill': ['image'],
      Lines: ['bands', 'pattern', 'period', 'markWidth'],
      Pinched: ['columns', 'period', 'markWidth', 'stair', 'density', 'contrast', 'fieldScale', 'clearX', 'clearY', 'clearSize', 'clearSoft', 'seed'],
    };
    for (const v of ts.versions) {
      const keys = PRESET_UPGRADES[v.label];
      const st = keys && tl.starters?.find((x) => x.label === v.label);
      if (!st) continue;
      const base = { ...tl.defaults, ...st.params };
      const diff = Object.keys(base).filter((k) => {
        const a = base[k], b = v.params[k];
        return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) > 1e-9 : a !== b;
      });
      if (diff.length && diff.every((k) => keys.includes(k))) {
        for (const k of keys) v.params[k] = base[k];
        v.thumb = null;
      }
    }
    // Renamed presets keep their place (and edits) under the new name.
    const RENAMED = { Portrait: 'Shape fill', Brand: 'Steps' };
    for (const v of ts.versions) if (RENAMED[v.label]) v.label = RENAMED[v.label];
    if (ts.seenStarters) ts.seenStarters = ts.seenStarters.map((l) => RENAMED[l] || l);
    // Presets added later slot in after the existing ones, once (a deleted preset stays deleted).
    if (tl.starters?.length) {
      ts.seenStarters ||= tl.starters.filter((st) => ts.versions.some((v) => v.label === st.label)).map((st) => st.label);
      for (const st of tl.starters) {
        if (ts.seenStarters.includes(st.label)) continue;
        const v = newVersion(tl, st.params, Math.max(0, ...ts.versions.map((x) => x.n)) + 1);
        v.label = st.label;
        let at = 0;
        ts.versions.forEach((x, i) => { if (x.label) at = i + 1; });
        ts.versions.splice(at, 0, v);
        ts.seenStarters.push(st.label);
      }
    }
    // Presets you haven't touched always follow the latest preset definition.
    for (const v of ts.versions) {
      const st = v.label && !v.touched && tl.starters?.find((x) => x.label === v.label);
      if (!st) continue;
      const next = { ...tl.defaults, ...st.params };
      if (JSON.stringify(next) !== JSON.stringify(v.params)) { v.params = next; v.thumb = null; }
    }
    // Presets stay at the top in the tool's order; your own versions follow.
    if (tl.starters?.length) {
      const order = tl.starters.map((st) => st.label);
      const rank = (v) => (v.label && order.includes(v.label) ? order.indexOf(v.label) : order.length);
      ts.versions = [...ts.versions].sort((a, b) => rank(a) - rank(b));
    }
    if (!ts.versions.length) ts.versions.push(newVersion(tl, {}, 1));
    ts.versions.forEach((v) => {
      v.params = { ...tl.defaults, ...v.params };
      // Move versions still on the old black/off-white default to the grey brand scheme.
      const P = v.params;
      if (P.bg === '#f5f4f3' && P.ink === '#030504' && P.fill === '#f5f4f3') {
        Object.assign(P, { bg: '#c4c4bf', ink: '#e0e0e0', fill: '#c4c4bf', bar: 0.8 });
        v.thumb = null;
      }
    });
    if (!ts.versions.some((v) => v.id === ts.active)) ts.active = ts.versions[0].id;
    s.tools[tl.id] = ts;
  }
  if (!TOOLS.some((t) => t.id === s.ui.tool && !t.locked)) s.ui.tool = TOOLS.find((t) => !t.locked).id;
  return s;
}

const state = load();
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { toast('Could not save to this browser (storage full).'); }
  }, 250);
}

const tool = () => TOOLS.find((t) => t.id === state.ui.tool);
const toolState = () => state.tools[state.ui.tool];
const activeVersion = () => { const ts = toolState(); return ts.versions.find((v) => v.id === ts.active); };
const params = () => activeVersion().params;
const aspectOf = (P) => ASPECTS[P.aspect] || 16 / 9;

// ---------------------------------------------------------------- dom

const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const stageCanvas = $('.stage-canvas');
const view = $('#view');
const vctx = view.getContext('2d');
const panelBody = $('#panelBody');
const versionList = $('#versionList');
const fileInput = $('#fileInput');
const overlay = $('#overlay');

const stageHint = el('div', 'stage-hint');
stage.append(stageHint);
const toastEl = el('div', 'toast');
document.body.append(toastEl);

/** In-page confirmation (window.confirm is blocked inside Claude artifacts). Resolves true on OK. */
function ask(msg, okLabel = 'OK') {
  return new Promise((resolve) => {
    const back = el('div', 'ask-backdrop');
    const box = el('div', 'ask');
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    const p = el('p', 'ask-text');
    p.textContent = msg;
    const row = el('div', 'ask-row');
    const no = el('button', 'btn-quiet', 'Cancel');
    const yes = el('button', 'btn', '');
    yes.textContent = okLabel;
    no.type = yes.type = 'button';
    const done = (v) => { back.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
    no.onclick = () => done(false);
    yes.onclick = () => done(true);
    back.onclick = (e) => { if (e.target === back) done(false); };
    document.addEventListener('keydown', key, true);
    row.append(no, yes);
    box.append(p, row);
    back.append(box);
    document.body.append(back);
    yes.focus();
  });
}

let toastTimer;
function toast(msg, action) {
  const msgEl = el('span');
  msgEl.textContent = msg; // messages can carry shared labels and names: never markup
  toastEl.replaceChildren(msgEl);
  if (action) {
    const b = el('button', 'toast-action', action.label);
    b.type = 'button';
    b.onclick = () => { toastEl.classList.remove('is-on'); action.fn(); };
    toastEl.append(b);
  }
  toastEl.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), action ? 6000 : 3200);
}

// ---------------------------------------------------------------- playback

let playing = false;
let time = 0;
let dirty = true;
let exporting = false;

function currentVideo() {
  const tl = tool();
  const P = params();
  if (!tl.isVideo?.(P)) return null;
  const m = media(P.video);
  return m && m.status === 'ready' && m.kind === 'video' ? m : null;
}

function syncVideo() {
  const m = currentVideo();
  document.querySelectorAll('video').forEach((v) => v !== m?.el && v.pause());
  if (!m) return;
  if (playing && !exporting) m.el.play().catch(() => {});
  else m.el.pause();
}

const clockTime = () => currentVideo()?.el.currentTime ?? time;

const PLAY = '<svg viewBox="0 0 16 16"><path d="M4.5 2.8v10.4L13 8z" fill="currentColor"/></svg>';
const PAUSE = '<svg viewBox="0 0 16 16"><path d="M4.5 3h2.4v10H4.5zM9.1 3h2.4v10H9.1z" fill="currentColor"/></svg>';

function setPlaying(on) {
  playing = on;
  $('#playBtn').innerHTML = on ? PAUSE : PLAY;
  $('#playBtn').setAttribute('aria-label', on ? 'Pause' : 'Play');
  syncVideo();
  dirty = true;
}

$('#playBtn').onclick = () => setPlaying(!playing);
$('#rewindBtn').onclick = () => {
  time = 0;
  const m = currentVideo();
  if (m) m.el.currentTime = 0;
  dirty = true;
};

function updateClock() {
  $('#clock').textContent = fmtTime(clockTime());
}

// ---------------------------------------------------------------- stage

function layoutStage() {
  const box = stageCanvas.getBoundingClientRect();
  const pad = Math.min(16, box.width * 0.03);
  const aw = Math.max(40, box.width - pad * 2);
  const ah = Math.max(40, box.height - pad * 2);
  const a = aspectOf(params());
  let w = aw;
  let h = aw / a;
  if (h > ah) { h = ah; w = ah * a; }
  w = Math.floor(w);
  h = Math.floor(h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const bw = Math.round(w * dpr);
  const bh = Math.round(h * dpr);
  if (view.width !== bw || view.height !== bh) { view.width = bw; view.height = bh; }
  view.style.width = `${w}px`;
  view.style.height = `${h}px`;
  dirty = true;
  updateMeta();
}
new ResizeObserver(layoutStage).observe(stageCanvas);

function outDims(P, long) {
  const a = aspectOf(P);
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  return a >= 1 ? [even(long), even(long / a)] : [even(long * a), even(long)];
}

function socialPreset() {
  const ex = state.ui.exp;
  return ex.sizeMode === 'social' ? SOCIAL.find((s) => s.id === ex.social) || SOCIAL[0] : null;
}

/** What the Export button will produce: { P, w, h, tag } */
function exportTarget(base = params()) {
  const sp = socialPreset();
  if (sp) return { P: { ...base, aspect: sp.aspect }, w: sp.w, h: sp.h, tag: `${sp.platform} ${sp.name}` };
  const [w, h] = outDims(base, state.ui.exp.size);
  return { P: base, w, h, tag: null };
}

function updateMeta() {
  const P = params();
  const { w, h } = exportTarget(P);
  const v = activeVersion();
  $('#stageMeta').textContent = `${v.title || v.label || `Version ${v.n}`} · ${P.aspect} · exports ${w} × ${h}`;
  updateSaveAs();
}

// ---- presets: detect edits and offer "Save as new"
const presetOf = (v) => (v.label ? tool().starters?.find((st) => st.label === v.label) : null);

function presetEdited(v) {
  const preset = presetOf(v);
  if (!preset || !v.touched) return false;
  const base = { ...tool().defaults, ...preset.params };
  return Object.keys(base).some((k) => {
    const a = base[k], b = v.params[k];
    return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) > 1e-9 : a !== b;
  });
}

function updateSaveAs() {
  // Panel reset: only on the Design tab, and on a preset only once it has been changed.
  const rb = document.querySelector('.reset-btn');
  if (rb) {
    const v = activeVersion();
    rb.hidden = state.ui.tab !== 'design' || (!!presetOf(v) && !presetEdited(v));
  }
  for (const v of toolState().versions) {
    if (!v.label) continue;
    versionList.querySelector(`[data-id="${v.id}"]`)?.classList.toggle('is-edited', presetEdited(v));
  }
}

// Keep the tweak as your own version (below the presets) and put the preset back.
function saveAsNew() {
  const ts = toolState();
  const cur = activeVersion();
  const preset = presetOf(cur);
  if (!preset) return;
  const n = nextVersionNumber(ts);
  const v = newVersion(tool(), structuredClone(cur.params), n);
  v.thumb = cur.thumb;
  insertAfterPresets(ts, v);
  cur.params = { ...tool().defaults, ...preset.params };
  cur.touched = false;
  cur.thumb = null;
  ts.active = v.id;
  save();
  renderVersions();
  fillMissingThumbs();
  afterVersionChange();
  versionList.querySelector(`[data-id="${v.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  toast(`Saved as version ${n} · ${preset.label} is back to its defaults`);
}

// Your own versions count from V1, separately from the presets.
const nextVersionNumber = (ts) => Math.max(0, ...ts.versions.filter((x) => !x.label).map((x) => x.n)) + 1;

function insertAfterPresets(ts, v) {
  let at = 0;
  ts.versions.forEach((x, i) => { if (x.label) at = i + 1; });
  ts.versions.splice(at, 0, v);
}

const HINTS = {
  empty: (P) => (P.source === 'video' ? 'Upload a video to start' : 'Upload an image to start'),
  loading: () => 'Loading media…',
  missing: () => 'This file isn’t stored in this browser. Upload it again.',
  'camera-wait': () => 'Allow camera access to start',
  'camera-off': () => 'The camera isn’t available here. Upload an image or video instead.',
};

function showStageStatus(status) {
  const P = params();
  const fn = HINTS[status];
  if (!fn) { stageHint.hidden = true; return; }
  stageHint.hidden = false;
  stageHint.replaceChildren();
  stageHint.append(el('p', '', fn(P)));
  if (status !== 'loading' && status !== 'camera-wait') {
    const b = el('button', 'btn', P.source === 'video' ? 'Upload video' : 'Upload image');
    b.onclick = () => pickFile(P.source === 'video' ? 'video/*' : 'image/*');
    stageHint.append(b);
  }
}

// Drag on the canvas to orbit (tools that declare orbitDrag, e.g. Dimension).
{
  let drag = null;
  view.addEventListener('pointerdown', (e) => {
    const od = tool().orbitDrag;
    if (!od || e.button !== 0) return;
    const P = params();
    drag = { x: e.clientX, y: e.clientY, a: P[od.x], b: P[od.y], od, moved: false };
    view.setPointerCapture(e.pointerId);
    view.classList.add('is-orbiting');
  });
  view.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { od } = drag;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;
    const sch = tool().schema;
    const dX = sch.find((d) => d.key === od.x), dY = sch.find((d) => d.key === od.y);
    let a = drag.a + dx * 0.4;
    a = ((a + 180) % 360 + 360) % 360 - 180; // wrap the orbit
    const b = Math.max(dY.min, Math.min(dY.max, drag.b + dy * 0.3));
    setParam(od.x, Math.round(a), dX);
    setParam(od.y, Math.round(b), dY);
  });
  const end = () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    view.classList.remove('is-orbiting');
    if (moved && state.ui.tab === 'design') renderPanel();
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
}

function draw() {
  const res = tool().render(new CanvasPainter(vctx, view.width, view.height), params(), {
    w: view.width, h: view.height, t: clockTime(), media,
  });
  showStageStatus(res?.status);
}

let last = performance.now();
let liveTool = null;
function tick(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (playing && !exporting) {
    if (!currentVideo()) time += dt;
    dirty = true;
  }
  // Tools with a live input (the Point Cloud webcam) redraw every frame while it runs, and are
  // told when they stop being the current tool so they can release the camera.
  const lt = tool().live ? tool() : null;
  if (liveTool && liveTool !== lt) liveTool.live(null);
  liveTool = lt;
  if (lt && !exporting && lt.live(params())) dirty = true;
  if (dirty && !exporting) {
    dirty = false;
    draw();
    updateClock();
  }
  requestAnimationFrame(tick);
}

function renderToCanvas(tl, P, w, h, t, transparent = false) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  tl.render(new CanvasPainter(c.getContext('2d'), w, h), P, { w, h, t, transparent, media });
  return c;
}

function thumbSize(P, maxW = 340, maxH = 216) {
  const a = aspectOf(P);
  let w = maxW;
  let h = w / a;
  if (h > maxH) { h = maxH; w = h * a; }
  return [Math.round(w), Math.round(h)];
}

let thumbTimer;
function scheduleThumb() {
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(() => {
    const v = activeVersion();
    const [w, h] = thumbSize(v.params);
    v.thumb = renderToCanvas(tool(), v.params, w, h, clockTime()).toDataURL('image/jpeg', 0.82);
    save();
    const img = versionList.querySelector(`[data-id="${v.id}"] img`);
    if (img) img.src = v.thumb;
    else renderVersions();
  }, 300);
}

// Render thumbnails for versions that don't have one yet (e.g. ready-made presets).
async function fillMissingThumbs() {
  const tl = tool();
  for (const v of toolState().versions) {
    if (v.thumb) continue;
    await new Promise((r) => setTimeout(r, 30));
    const [w, h] = thumbSize(v.params);
    v.thumb = renderToCanvas(tl, v.params, w, h, 0).toDataURL('image/jpeg', 0.82);
    const img = versionList.querySelector(`[data-id="${v.id}"] img`);
    if (img) img.src = v.thumb;
  }
  save();
}

// ---------------------------------------------------------------- versions

let railTool = null;
function renderVersions() {
  const ts = toolState();
  // Presets animate in top to bottom when a tool opens (not on every add or delete).
  const animate = railTool !== tool().id;
  railTool = tool().id;
  versionList.replaceChildren();
  ts.versions.forEach((v, i) => {
    const card = el('div', `version${v.id === ts.active ? ' is-active' : ''}${animate ? ' rail-in' : ''}`);
    if (animate) card.style.setProperty('--i', String(Math.min(i, 16)));
    card.dataset.id = v.id;
    const thumb = el('div', 'version-thumb');
    if (v.thumb) {
      const img = new Image();
      img.alt = '';
      img.src = v.thumb;
      thumb.append(img);
    } else thumb.append(el('img'));
    const hit = el('button', 'version-hit');
    hit.setAttribute('aria-label', `Open ${v.title || v.label || `version ${v.n}`}`);
    hit.onclick = () => selectVersion(v.id);
    const num = el('span', 'version-num');
    num.textContent = v.title || v.label || `V${v.n}`; // a shared title is someone else's text
    card.append(thumb, num, hit);
    if (v.label) {
      const sv = el('button', 'thumb-save', '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>');
      sv.type = 'button';
      sv.title = `Save ${v.label} changes as a new version`;
      sv.setAttribute('aria-label', sv.title);
      sv.onclick = (e) => {
        e.stopPropagation();
        if (toolState().active !== v.id) selectVersion(v.id);
        saveAsNew();
      };
      const rs = el('button', 'thumb-reset', '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 6.2A5 5 0 1 1 3 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M2.6 2.8v3.6h3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>');
      rs.type = 'button';
      rs.title = `Reset ${v.label} to its defaults`;
      rs.setAttribute('aria-label', rs.title);
      rs.onclick = (e) => {
        e.stopPropagation();
        if (toolState().active !== v.id) selectVersion(v.id);
        resetParams();
      };
      card.append(rs, sv);
    }
    if (ts.versions.length > 1) {
      const del = el('button', 'version-del', '<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3 3 9" stroke="currentColor" stroke-width="1.4"/></svg>');
      del.setAttribute('aria-label', `Delete version ${v.n}`);
      del.onclick = (e) => { e.stopPropagation(); deleteVersion(v.id); };
      card.append(del);
    }
    shared.decorate(card, v);
    versionList.append(card);
  });
  shared.onToolChange();
  const add = el('button', 'version-add', '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" stroke="currentColor" stroke-width="1.5"/></svg>');
  add.setAttribute('aria-label', 'New version');
  add.title = 'New version';
  add.onclick = addVersion;
  versionList.append(add);
  updateSaveAs();
}

function addVersion() {
  const ts = toolState();
  const cur = activeVersion();
  const n = nextVersionNumber(ts);
  const v = newVersion(tool(), structuredClone(cur.params), n);
  v.thumb = cur.thumb;
  insertAfterPresets(ts, v);
  ts.active = v.id;
  save();
  renderVersions();
  versionList.querySelector(`[data-id="${v.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  afterVersionChange();
  toast(`Version ${n} created from ${cur.label || `version ${cur.n}`}`);
}

function selectVersion(id) {
  toolState().active = id;
  save();
  renderVersions();
  afterVersionChange();
}

function deleteVersion(id) {
  const ts = toolState();
  const v = ts.versions.find((x) => x.id === id);
  if (!v) return;
  ask(`Delete ${v.title || v.label || `version ${v.n}`}? This can’t be undone.`, 'Delete').then((ok) => {
    if (!ok) return;
    ts.versions = ts.versions.filter((x) => x.id !== id);
    if (ts.active === id) ts.active = ts.versions[0].id;
    save();
    renderVersions();
    afterVersionChange();
  });
}

// A version from the team library, added to your own list (and opened).
function adoptVersion(tl, P, title) {
  if (state.ui.tool !== tl.id) { state.ui.tool = tl.id; renderAll(); }
  const ts = toolState();
  const n = nextVersionNumber(ts);
  const v = newVersion(tl, structuredClone(P), n);
  v.title = title;
  insertAfterPresets(ts, v);
  ts.active = v.id;
  save();
  renderVersions();
  afterVersionChange();
  fillMissingThumbs();
  versionList.querySelector(`[data-id="${v.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  toast(`Added “${title}” to your versions as V${n}`);
}

function afterVersionChange() {
  time = 0;
  renderPanel();
  layoutStage();
  syncVideo();
}

// ---------------------------------------------------------------- params

function setParam(key, val, def) {
  activeVersion().touched = true;
  const P = activeVersion().params;
  const prev = P[key];
  P[key] = val;
  const patch = def?.onChange?.(val, prev, P);
  if (patch) {
    Object.assign(P, patch);
    if (!def.rerender) renderPanel();
  }
  dirty = true;
  save();
  scheduleThumb();
  // rerender can be a function so sliders only rebuild the panel when they cross a threshold
  // (rebuilding mid-drag replaces the slider under the cursor).
  const rr = typeof def?.rerender === 'function' ? def.rerender(val, prev) : def?.rerender;
  if (rr) { renderPanel(); syncVideo(); }
  if (key === 'aspect') {
    const sp = socialPreset();
    if (sp && sp.aspect !== val) state.ui.exp.sizeMode = 'standard';
    layoutStage();
  }
  if (key === 'aspect') updateMeta();
  updateSaveAs();
}

function decimals(step) {
  const s = String(step);
  return s.includes('.') ? s.split('.')[1].length : 0;
}

function fmt(def, v) {
  if (def.unit === '%') return `${Math.round(v * 100)}%`;
  if (def.unit === '×') return `${Number(v).toFixed(2)}×`;
  if (def.unit === '°') return `${Math.round(v)}°`;
  return Number(v).toFixed(decimals(def.step));
}

/** Inset track with a sliding active bar. opts: [[value, label], ...] */
function segmented(opts, value, onPick, ariaLabel, cls = '') {
  const group = el('div', `segmented ${cls}`.trim());
  group.setAttribute('role', 'radiogroup');
  if (ariaLabel) group.setAttribute('aria-label', ariaLabel);
  group.style.setProperty('--n', opts.length);
  const bar = el('span', 'seg-bar');
  bar.setAttribute('aria-hidden', 'true');
  group.append(bar);
  const select = (i, animate) => {
    group.classList.toggle('no-anim', !animate);
    group.classList.toggle('no-sel', i < 0); // current value isn't one of the options (e.g. the Brand preset)
    group.style.setProperty('--i', Math.max(0, i));
    group.querySelectorAll('button').forEach((b, j) => {
      b.classList.toggle('is-on', j === i);
      b.setAttribute('aria-checked', String(j === i));
    });
  };
  opts.forEach(([v, text, o = {}], i) => {
    const b = el('button', '', text);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    if (o.disabled) {
      b.disabled = true;
      b.title = 'Coming soon';
      group.append(b);
      return;
    }
    b.onclick = () => {
      select(i, true);
      onPick(v);
    };
    group.append(b);
  });
  select(opts.findIndex(([v]) => String(v) === String(value)), false);
  return group;
}

/** Flat grid of options (used when a sliding bar would be too cramped). */
function chipGrid(opts, value, onPick, ariaLabel) {
  const grid = el('div', 'chip-grid');
  grid.setAttribute('role', 'radiogroup');
  if (ariaLabel) grid.setAttribute('aria-label', ariaLabel);
  opts.forEach(([v, text]) => {
    const on = String(v) === String(value);
    const b = el('button', on ? 'is-on' : '', text);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(on));
    b.onclick = () => {
      grid.querySelectorAll('button').forEach((x) => { x.classList.remove('is-on'); x.setAttribute('aria-checked', 'false'); });
      b.classList.add('is-on');
      b.setAttribute('aria-checked', 'true');
      onPick(v);
    };
    grid.append(b);
  });
  return grid;
}

function switchToggle(on, onChange, id) {
  const b = el('button', `switch-toggle${on ? ' is-on' : ''}`);
  b.type = 'button';
  if (id) b.id = id;
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-checked', String(!!on));
  b.onclick = () => {
    const next = !b.classList.contains('is-on');
    b.classList.toggle('is-on', next);
    b.setAttribute('aria-checked', String(next));
    onChange(next);
  };
  return b;
}

function control(def, P, hideLabel = false) {
  const id = `c-${def.key}`;
  const val = P[def.key];
  const row = el('div', `ctl ctl-${def.type}`);

  const label = el('label', `ctl-label${hideLabel ? ' sr-only' : ''}`, def.label);
  label.htmlFor = id;
  if (def.default !== undefined && def.type !== 'media') {
    label.title = 'Double-click to reset';
    label.ondblclick = () => { setParam(def.key, def.default, def); renderPanel(); };
  }

  switch (def.type) {
    case 'range': {
      const out = el('output', 'ctl-value', fmt(def, val));
      const input = el('input');
      Object.assign(input, { type: 'range', id, min: def.min, max: def.max, step: def.step, value: val });
      const paint = () => input.style.setProperty('--fill', `${((input.value - def.min) / (def.max - def.min)) * 100}%`);
      paint();
      drawInSlider(input, id);
      input.oninput = () => {
        let v = Number(input.value);
        // Snap to key values (e.g. 90° steps) when within a few units.
        const near = def.snap?.find((sv) => Math.abs(sv - v) <= (def.max - def.min) * 0.012);
        if (near != null) { v = near; input.value = v; }
        out.textContent = fmt(def, v);
        paint();
        setParam(def.key, v, def);
      };
      const head = el('div', 'ctl-head');
      if (def.quickStep) {
        // e.g. rotate: jump by 90° per click, wrapping within the range
        const span = def.max - def.min;
        const qs = el('button', 'quick-step', '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M12.8 8.5A4.8 4.8 0 1 1 11 4.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M11.6 1.9v3h-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>');
        qs.type = 'button';
        qs.title = `${def.label} ${def.quickStep}${def.unit || ''}`;
        qs.setAttribute('aria-label', qs.title);
        qs.onclick = () => {
          let v = Number(input.value) + def.quickStep;
          if (v > def.max) v -= span;
          if (v < def.min) v += span;
          input.value = v;
          out.textContent = fmt(def, v);
          paint();
          setParam(def.key, v, def);
        };
        const right = el('div', 'ctl-head-right');
        right.append(out, qs);
        head.append(label, right);
      } else head.append(label, out);
      row.append(head, input);
      break;
    }
    case 'select': {
      const pick = (v) => setParam(def.key, v, def);
      row.append(label, def.ui === 'grid' ? chipGrid(def.options, val, pick, def.label) : segmented(def.options, val, pick, def.label));
      break;
    }
    case 'toggle': {
      row.classList.add('ctl-inline');
      row.append(label, switchToggle(val, (on) => setParam(def.key, on, def), id));
      break;
    }
    case 'color': {
      const wrap = el('div', 'swatches');
      const hex = el('input', 'hex');
      Object.assign(hex, { type: 'text', value: val, spellcheck: false, id, maxLength: 7 });
      const picker = el('input');
      Object.assign(picker, { type: 'color', value: val });
      const pickWrap = el('label', 'swatch swatch-custom');
      pickWrap.title = 'Custom colour';
      pickWrap.style.setProperty('--c', val);
      pickWrap.append(picker);
      const apply = (c) => {
        hex.value = c;
        picker.value = c;
        pickWrap.style.setProperty('--c', c);
        wrap.querySelectorAll('.swatch[data-c]').forEach((s) => s.classList.toggle('is-on', s.dataset.c === c.toLowerCase()));
        setParam(def.key, c, def);
      };
      SWATCHES.forEach((c) => {
        const s = el('button', `swatch${c === String(val).toLowerCase() ? ' is-on' : ''}`);
        s.dataset.c = c;
        s.style.setProperty('--c', c);
        s.setAttribute('aria-label', c);
        s.onclick = () => apply(c);
        wrap.append(s);
      });
      picker.oninput = () => apply(picker.value);
      hex.onchange = () => { if (/^#[0-9a-f]{6}$/i.test(hex.value)) apply(hex.value.toLowerCase()); else hex.value = params()[def.key]; };
      wrap.append(pickWrap, hex);
      row.append(label, wrap);
      break;
    }
    case 'textarea': {
      const ta = el('textarea');
      Object.assign(ta, { id, value: val, rows: Math.min(5, Math.max(2, String(val).split('\n').length)), spellcheck: false });
      ta.placeholder = 'Type something';
      ta.oninput = () => {
        ta.rows = Math.min(5, Math.max(2, ta.value.split('\n').length));
        setParam(def.key, ta.value, def);
      };
      row.append(label, ta);
      break;
    }
    case 'media': {
      const m = media(val);
      const box = el('div', 'media-box');
      if (m && m.status === 'ready') {
        let prev;
        if (m.kind === 'model') {
          prev = el('div', 'media-model', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Zm0 0v9m0 0 8-4.5M12 12l-8-4.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>');
        } else {
          prev = m.kind === 'video' ? el('video') : el('img');
          prev.src = m.url;
          if (m.kind === 'video') Object.assign(prev, { muted: true, playsInline: true });
        }
        const info = el('div', 'media-info');
        const meta = m.kind === 'model' ? `${(m.name.split('.').pop() || '').toUpperCase()} model` : m.kind === 'video' ? `${m.w} × ${m.h} · ${fmtTime(m.duration)}` : `${m.w} × ${m.h}`;
        info.append(el('span', 'media-name', m.name), el('span', 'muted', meta));
        const rep = el('button', 'btn-quiet', 'Replace');
        rep.type = 'button';
        rep.onclick = () => pickFile(def.accept);
        const del = el('button', 'btn-quiet btn-icon', '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>');
        del.type = 'button';
        const what = m.kind === 'video' ? 'video' : m.kind === 'model' ? 'model' : 'image';
        del.title = `Remove ${what}`;
        del.setAttribute('aria-label', `Remove ${what}`);
        del.onclick = () => {
          const prevId = params()[def.key];
          setParam(def.key, null, def);
          renderPanel();
          syncVideo();
          toast(`${what[0].toUpperCase()}${what.slice(1)} removed`, {
            label: 'Undo',
            fn: () => { setParam(def.key, prevId, def); renderPanel(); syncVideo(); },
          });
        };
        const actions = el('div', 'media-actions');
        actions.append(rep, del);
        box.append(prev, info, actions);
      } else {
        const drop = el('button', 'media-drop');
        drop.id = id;
        drop.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 13V4M6 8l4-4 4 4M4 13v3h12v-3" fill="none" stroke="currentColor" stroke-width="1.4"/></svg><span>${m?.status === 'loading' ? 'Loading…' : def.accept.startsWith('video') ? 'Upload a video' : def.accept.includes('.obj') ? 'Upload a 3D model' : 'Upload an image'}</span><span class="muted">${def.accept.startsWith('video') ? 'MP4, MOV or WebM' : def.accept.includes('.obj') ? 'OBJ or GLB' : 'PNG, JPG, SVG or WebP'} · or drop it on the canvas</span>`;
        drop.onclick = () => pickFile(def.accept);
        box.append(drop);
      }
      row.append(label, box);
      break;
    }
    case 'seed': {
      const input = el('input');
      Object.assign(input, { type: 'number', id, value: val, min: 0, max: 99999 });
      input.onchange = () => setParam(def.key, Math.max(0, Math.floor(Number(input.value) || 0)), def);
      const b = el('button', 'btn-quiet', '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5h2.5c2 0 3 1 4 3s2 3 4 3H14M12 9l2 2-2 2M2 11h2.5c1 0 1.7-.3 2.3-.9M14 5h-1.5c-1 0-1.7.3-2.3.9M12 3l2 2-2 2" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>Shuffle');
      b.onclick = () => {
        const s = Math.floor(Math.random() * 99999);
        input.value = s;
        setParam(def.key, s, def);
      };
      const wrap = el('div', 'seed-row');
      wrap.append(input, b);
      row.append(label, wrap);
      break;
    }
  }
  return row;
}

// ---------------------------------------------------------------- panel

const ICON_DESIGN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="6" cy="4.5" r="1.8" fill="var(--seg-dot, currentColor)" stroke="currentColor" stroke-width="1.4"/><circle cx="10.5" cy="11.5" r="1.8" fill="var(--seg-dot, currentColor)" stroke="currentColor" stroke-width="1.4"/></svg>';
const ICON_EXPORT = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.5h10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Sliders draw in (fill, then handle) when they first appear: on a new tool, version or tab,
// or when a group opens. Rebuilds caused by editing a value don't replay it.
let drawCtx = '';
let drawSeen = new Set();
let drawNext = new Set();
let drawIndex = 0;
function drawInSlider(input, id) {
  drawNext.add(id);
  if (drawSeen.has(id)) return;
  input.classList.add('draw-in');
  input.style.setProperty('--d', `${Math.min(drawIndex++, 14) * 28}ms`);
  input.addEventListener('animationend', (e) => { if (e.pseudoElement) input.classList.remove('draw-in'); });
}

function renderPanel() {
  const ctx = `${tool().id}|${activeVersion()?.id}|${state.ui.tab}`;
  if (ctx !== drawCtx) { drawCtx = ctx; drawSeen = new Set(); }
  drawNext = new Set();
  drawIndex = 0;
  $('#panelTabs').replaceChildren(segmented([
    ['design', `<span class="seg-ico">${ICON_DESIGN}</span>Design`],
    ['export', `<span class="seg-ico">${ICON_EXPORT}</span>Export`],
  ], state.ui.tab, (v) => {
    state.ui.tab = v;
    save();
    setTimeout(renderPanel, 180);
  }, 'Panel', 'seg-lg'));
  const scroll = panelBody.scrollTop;
  panelBody.replaceChildren();
  resetBtn.hidden = state.ui.tab !== 'design';
  updateSaveAs();
  if (state.ui.tab === 'design') buildDesign();
  else buildExport();
  panelBody.scrollTop = scroll;
  drawSeen = drawNext;
}

function buildDesign() {
  const tl = tool();
  const P = params();
  const all = state.ui.mode === 'all';

  panelBody.append(segmented([['essential', 'Essentials'], ['all', 'Advanced']], state.ui.mode, (v) => {
    state.ui.mode = v;
    save();
    setTimeout(renderPanel, 180); // let the bar slide first
  }, 'Control detail', 'seg-underline'));

  // Controls
  for (const g of tl.groups) {
    const defs = tl.schema.filter((d) => d.group === g && (all || d.essential) && (!d.when || d.when(P)));
    if (!defs.length) continue;
    const sec = el('section', 'group');
    const closed = all && !state.ui.open[`${tl.id}:${g}`];
    if (all) {
      const head = el('button', 'group-title group-toggle', `<span>${g}</span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`);
      head.setAttribute('aria-expanded', String(!closed));
      head.onclick = () => {
        state.ui.open[`${tl.id}:${g}`] = closed;
        save();
        renderPanel();
      };
      sec.append(head);
    } else sec.append(el('h3', 'group-title', g));
    if (!closed) {
      const body = el('div', 'group-body');
      // Don't repeat the group name as the control label.
      defs.forEach((d) => body.append(control(d, P, d.label === g || defs.length === 1)));
      sec.append(body);
    } else sec.classList.add('is-closed');
    panelBody.append(sec);
  }

  if (!all) {
    const more = el('button', 'more-link', 'Show advanced controls');
    more.onclick = () => { state.ui.mode = 'all'; save(); renderPanel(); };
    panelBody.append(more);
  }

}

// Reset: fixed to the panel's bottom-right corner, shown on the Design tab.
const resetBtn = el('button', 'reset-btn', '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 6.2A5 5 0 1 1 3 9.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M2.6 2.8v3.6h3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>');
resetBtn.type = 'button';
resetBtn.title = 'Reset parameters';
resetBtn.setAttribute('aria-label', 'Reset parameters');
resetBtn.onclick = () => resetParams();
document.querySelector('.panel').append(resetBtn);

// Content the user brought in is kept; everything else goes back to defaults.
const KEEP_ON_RESET = ['source', 'text', 'image', 'video', 'asset'];

function resetParams() {
  const v = activeVersion();
  const before = structuredClone(v.params);
  const kept = Object.fromEntries(KEEP_ON_RESET.map((k) => [k, before[k]]));
  const tl = tool();
  const preset = v.label && tl.starters?.find((st) => st.label === v.label);
  const wasTouched = v.touched;
  if (preset) {
    v.touched = false;
    // A preset resets to its own settings; typed text and uploads are kept.
    v.params = { ...tl.defaults, ...preset.params, text: kept.text ?? preset.params.text, image: kept.image, video: kept.video };
  } else {
    // Defaults are the Brand recipe; other sources get their own detail recipe.
    const fromSource = kept.source === 'brand' ? null : 'brand';
    const recipe = tl.params.find((d) => d.key === 'source')?.onChange?.(kept.source, fromSource) || {};
    v.params = { ...tl.defaults, ...recipe, ...kept };
  }
  afterParamsReplaced();
  toast(preset ? `${preset.label} reset to its defaults` : 'Parameters reset', {
    label: 'Undo',
    fn: () => { v.params = before; v.touched = wasTouched; afterParamsReplaced(); },
  });
}

function afterParamsReplaced() {
  updateSaveAs();
  dirty = true;
  save();
  scheduleThumb();
  renderPanel();
  layoutStage();
  syncVideo();
}

function buildExport() {
  const P = params();
  const ex = state.ui.exp;
  const setEx = (k, v, rerender = true, delay = 0) => {
    ex[k] = v;
    save();
    updateMeta();
    if (rerender) setTimeout(renderPanel, delay);
  };
  const field = (labelText, node, extra) => {
    const row = el('div', 'ctl');
    const head = el('div', 'ctl-head');
    head.append(el('span', 'ctl-label', labelText));
    if (extra) head.append(extra);
    row.append(head, node);
    return row;
  };
  const sec = el('section', 'group export');
  const body = el('div', 'group-body');

  // Format
  body.append(field('Format', segmented(
    [['png', 'PNG'], ['svg', 'SVG'], ['video', 'Video']],
    ex.format,
    (v) => setEx('format', v, true, 200),
    'Format',
  )));

  // Size: standard long-edge sizes, or social presets
  const shapeIcon = (w, h) => {
    const r = w / h;
    const iw = r >= 1 ? 18 : Math.round(18 * r);
    const ih = r >= 1 ? Math.round(18 / r) : 18;
    return `<span class="size-shape"><i style="width:${iw}px;height:${ih}px"></i></span>`;
  };
  const card = (on, title, sub, w, h, onPick) => {
    const b = el('button', `size-card${on ? ' is-on' : ''}`);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(on));
    b.innerHTML = `${shapeIcon(w, h)}<span class="size-text"><span>${title}</span><span class="muted">${sub}</span></span>`;
    b.onclick = onPick;
    return b;
  };
  const sizeBox = el('div', 'size-box');
  sizeBox.append(segmented([['standard', 'Standard'], ['social', 'Social']], ex.sizeMode, (v) => {
    ex.sizeMode = v;
    if (v === 'social') {
      const sp = socialPreset();
      setParam('aspect', sp.aspect);
    }
    save();
    updateMeta();
    setTimeout(renderPanel, 200);
  }, 'Size type'));

  if (ex.sizeMode !== 'social') {
    const SIZE_NAMES = { 1080: 'Small', 1920: 'Medium', 2160: 'Large', 3840: '4K' };
    const grid = el('div', 'size-grid');
    grid.setAttribute('role', 'radiogroup');
    grid.setAttribute('aria-label', 'Size');
    SIZES.forEach((sz) => {
      const [w, h] = outDims(P, sz);
      grid.append(card(sz === ex.size, SIZE_NAMES[sz], `${w} × ${h}`, w, h, () => setEx('size', sz, true)));
    });
    sizeBox.append(grid);
  } else {
    const cur = socialPreset();
    for (const platform of [...new Set(SOCIAL.map((x) => x.platform))]) {
      sizeBox.append(el('p', 'size-platform', platform));
      const grid = el('div', 'size-grid');
      grid.setAttribute('role', 'radiogroup');
      grid.setAttribute('aria-label', `${platform} sizes`);
      SOCIAL.filter((x) => x.platform === platform).forEach((sp) => {
        grid.append(card(sp.id === cur.id, sp.name, `${sp.w} × ${sp.h}`, sp.w, sp.h, () => {
          ex.social = sp.id;
          setParam('aspect', sp.aspect);
          save();
          updateMeta();
          renderPanel();
        }));
      });
      sizeBox.append(grid);
    }
  }
  body.append(field('Size', sizeBox));

  if (ex.format !== 'video') {
    const opt = el('div', 'option-row');
    const txt = el('div', 'option-text');
    txt.append(el('span', '', 'Transparent background'), el('span', 'muted', 'Drops the background colour'));
    opt.append(txt, switchToggle(ex.transparent, (on) => setEx('transparent', on, false)));
    body.append(opt);
  } else {
    const vm = currentVideo();
    if (vm) {
      const opt = el('div', 'option-row');
      const txt = el('div', 'option-text');
      txt.append(el('span', '', 'Length'), el('span', 'muted', 'Matches your uploaded video'));
      opt.append(txt, el('span', 'ctl-value', fmtTime(vm.duration)));
      body.append(opt);
    } else {
      const out = el('output', 'ctl-value', `${ex.duration}s`);
      const input = el('input');
      Object.assign(input, { type: 'range', min: 1, max: 30, step: 1, value: ex.duration });
      const paint = () => input.style.setProperty('--fill', `${((input.value - 1) / 29) * 100}%`);
      drawInSlider(input, 'c-duration');
      paint();
      input.oninput = () => { out.textContent = `${input.value}s`; paint(); setEx('duration', Number(input.value), false); };
      body.append(field('Length', input, out));
      if (!P.speed) body.append(el('p', 'note', 'Motion is at 0, so the video will be still. Raise a setting under Motion to animate it.'));
    }
    body.append(field('Frame rate', segmented([[24, '24 fps'], [30, '30 fps'], [60, '60 fps']], ex.fps, (v) => setEx('fps', v, false), 'Frame rate')));
  }

  // File name with extension suffix
  const ext = ex.format === 'video' ? (videoSupport().webcodecs ? 'mp4' : videoSupport().recorderExt) : ex.format;
  const nameWrap = el('label', 'name-field');
  const name = el('input');
  Object.assign(name, { type: 'text', value: ex.filename || '', placeholder: defaultName(), spellcheck: false });
  name.setAttribute('aria-label', 'File name');
  name.oninput = () => setEx('filename', name.value, false);
  nameWrap.append(name, el('span', 'name-ext', `.${ext}`));
  body.append(field('File name', nameWrap));

  const { w, h } = exportTarget(P);
  const go = el('button', 'btn btn-primary', `<span>Export ${ex.format === 'video' ? 'video' : ex.format.toUpperCase()}</span><span class="btn-meta">${w} × ${h}</span>`);
  go.type = 'button';
  go.onclick = runExport;
  body.append(go);
  if (ex.sizeMode === 'social') {
    const pack = el('button', 'btn btn-secondary', `<span>Export all social sizes</span><span class="btn-meta">${SOCIAL.length} files · zip</span>`);
    pack.type = 'button';
    pack.onclick = runSocialPack;
    body.append(pack);
  }

  const notes = {
    png: 'Exports the frame you see now as a flat image.',
    svg: 'Exports the frame you see now as editable vector shapes for Figma or Illustrator.',
    video: videoSupport().webcodecs
      ? 'Renders every frame to an H.264 MP4. Larger sizes take longer.'
      : 'Records in real time in this browser. Larger sizes take longer.',
  };
  body.append(el('p', 'note', notes[ex.format]));

  // Offset → Dimension: hand the current design over as an image element.
  if (tool().id === 'steps' && TOOLS.some((t) => t.id === 'dimension' && !t.locked)) {
    const send = el('button', 'btn btn-secondary', '<span>Send to Dimension</span><span class="btn-meta">in 3D</span>');
    send.type = 'button';
    send.onclick = sendToDimension;
    body.append(send, el('p', 'note', 'Opens this design in Dimension, split onto planes you can spread apart and orbit.'));
  }
  sec.append(body);
  panelBody.append(sec);
}

function defaultName() {
  return `gimlet-${tool().name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-v${activeVersion().n}`;
}

// ---------------------------------------------------------------- overlay

let cancelRequested = false;
function showOverlay(text, progress = null, cancellable = false) {
  overlay.hidden = false;
  $('#overlayText').textContent = text;
  $('.overlay-bar').hidden = progress == null;
  $('#overlayBar').style.width = `${(progress || 0) * 100}%`;
  $('#overlayCancel').hidden = !cancellable;
}
function setOverlayProgress(p, text) {
  $('#overlayBar').style.width = `${p * 100}%`;
  if (text) $('#overlayText').textContent = text;
}
function hideOverlay() { overlay.hidden = true; }
$('#overlayCancel').onclick = () => { cancelRequested = true; };

// ---------------------------------------------------------------- export

const safeName = () => (state.ui.exp.filename?.trim() || defaultName()).replace(/[^\w\-. ]+/g, '-');

/** Render one asset. For video, progress is reported through onProgress(0–1). */
async function renderAsset(P, w, h, format, t, onProgress) {
  const tl = tool();
  const ex = state.ui.exp;
  if (format === 'png') {
    await new Promise((r) => setTimeout(r, 16));
    const c = renderToCanvas(tl, P, w, h, t, ex.transparent);
    return { blob: await new Promise((r) => c.toBlob(r, 'image/png')), ext: 'png' };
  }
  if (format === 'svg') {
    const sp = new SvgPainter(w, h);
    tl.render(sp, P, { w, h, t, transparent: ex.transparent, media });
    return { blob: new Blob([sp.toString()], { type: 'image/svg+xml' }), ext: 'svg' };
  }
  const vm = currentVideo();
  return exportVideo({
    w, h, fps: ex.fps,
    duration: vm ? vm.el.duration : ex.duration,
    video: vm?.el || null,
    render: (ctx, time) => tl.render(new CanvasPainter(ctx, w, h), P, { w, h, t: time, media }),
    onProgress,
    cancelled: () => cancelRequested,
  });
}

async function withExport(label, fn) {
  const ex = state.ui.exp;
  const video = ex.format === 'video';
  const wasPlaying = playing;
  if (video) setPlaying(false);
  exporting = true;
  cancelRequested = false;
  showOverlay(label, video ? 0 : null, video);
  try {
    await fn();
  } catch (e) {
    console.error(e);
    toast(`Export failed: ${e.message}`);
  } finally {
    exporting = false;
    const vm = currentVideo();
    if (vm) vm.el.currentTime = 0;
    if (video) setPlaying(wasPlaying);
    hideOverlay();
    dirty = true;
  }
}

function runExport() {
  const ex = state.ui.exp;
  const { P, w, h, tag } = exportTarget(structuredClone(params()));
  const name = safeName();
  const t = clockTime();
  return withExport(ex.format === 'video' ? 'Rendering video' : 'Rendering', async () => {
    const res = await renderAsset(P, w, h, ex.format, t, (p) => setOverlayProgress(p, `Rendering video · ${Math.round(p * 100)}%`));
    if (!res) return;
    const suffix = tag ? `-${tag.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : '';
    if (await download(res.blob, `${name}${suffix}.${res.ext}`)) toast(`Exported ${w} × ${h}`);
    else toast('Export not saved');
  });
}

function runSocialPack() {
  const ex = state.ui.exp;
  const base = structuredClone(params());
  const name = safeName();
  const t = clockTime();
  return withExport('Rendering social sizes', async () => {
    const files = [];
    for (let i = 0; i < SOCIAL.length; i++) {
      if (cancelRequested) return;
      const sp = SOCIAL[i];
      const label = `${sp.platform} ${sp.name} · ${i + 1} of ${SOCIAL.length}`;
      setOverlayProgress(i / SOCIAL.length, label);
      const res = await renderAsset({ ...base, aspect: sp.aspect }, sp.w, sp.h, ex.format, t,
        (p) => setOverlayProgress((i + p) / SOCIAL.length, `${label} · ${Math.round(p * 100)}%`));
      if (!res) return;
      const slug = `${sp.platform}-${sp.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      files.push({ name: `${name}-${slug}-${sp.w}x${sp.h}.${res.ext}`, data: new Uint8Array(await res.blob.arrayBuffer()) });
    }
    if (await download(zip(files), `${name}-social.zip`)) toast(`Exported ${files.length} social sizes`);
    else toast('Export not saved');
  });
}

// ---------------------------------------------------------------- Offset → Dimension

async function sendToDimension() {
  const v0 = activeVersion();
  const P = structuredClone(v0.params);
  const dim = TOOLS.find((t) => t.id === 'dimension');
  const ts = state.tools[dim.id];
  // Dimension runs the same pattern, so the design moves over as-is, split onto planes.
  const look = dim.starters.find((st) => st.label === v0.label)?.params || dim.starters[0].params;
  const keys3d = dim.params.filter((d) => !tool().params.some((o) => o.key === d.key)).map((d) => d.key);
  const v = newVersion(dim, { ...P, ...Object.fromEntries(keys3d.filter((k) => k in look).map((k) => [k, look[k]])) }, nextVersionNumber(ts));
  insertAfterPresets(ts, v);
  ts.active = v.id;
  save();
  switchTool(dim.id);
  toast(`Sent to Dimension as version ${v.n}`);
}

// ---------------------------------------------------------------- media in

function pickFile(accept) {
  fileInput.accept = accept || 'image/*,video/*';
  fileInput.value = '';
  fileInput.click();
}
fileInput.onchange = () => fileInput.files[0] && handleFile(fileInput.files[0]);

async function handleFile(file) {
  const tl = tool();
  // A tool says which param takes the file: a plain kind ('image' / 'video', used as the source)
  // or { param, patch, kind } for tools that store it elsewhere.
  const accepted = tl.acceptsMedia?.(file);
  if (!accepted) { toast('That file type isn’t supported here.'); return; }
  const kind = typeof accepted === 'string' ? accepted : accepted.kind;
  showOverlay(kind === 'video' ? 'Loading video' : 'Loading image');
  try {
    const id = await addMedia(file);
    activeVersion().touched = true;
    const P = activeVersion().params;
    if (typeof accepted === 'string') {
      P[kind] = id;
      P.source = kind;
    } else {
      P[accepted.param] = id;
      Object.assign(P, accepted.patch || {});
    }
    save();
    renderPanel();
    if (kind === 'video') setPlaying(true);
    syncVideo();
    dirty = true;
    scheduleThumb();
  } catch (e) {
    toast(e.message || 'Could not read that file.');
  } finally {
    hideOverlay();
  }
}

let dragDepth = 0;
stage.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; stage.classList.add('is-drop'); });
stage.addEventListener('dragover', (e) => e.preventDefault());
stage.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; stage.classList.remove('is-drop'); } });
stage.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  stage.classList.remove('is-drop');
  const f = e.dataTransfer.files[0];
  if (f) handleFile(f);
});

onMediaChange(() => {
  dirty = true;
  syncVideo();
  const P = params();
  if (state.ui.tab === 'design' && P.source !== 'text') renderPanel();
  scheduleThumb();
});

// ---------------------------------------------------------------- header

function renderHeader() {
  const tl = tool();
  document.title = 'Gimlet Labs Tools';
  $('#toolBtn .wordmark').textContent = tl.name;
}

// Tool switcher: the logo button bottom-left opens a menu upward.
const toolBtn = $('#toolBtn');
const toolMenu = $('#toolMenu');
function openToolMenu(open) {
  toolMenu.hidden = !open;
  document.body.classList.toggle('menu-open', !!open);
  toolBtn.setAttribute('aria-expanded', String(open));
  if (!open) return;
  toolMenu.replaceChildren();
  // Locked tools show as 'Coming soon' and can't be opened.
  const items = TOOLS.map((t) => ({ id: t.locked ? null : t.id, name: t.name, sub: t.locked ? t.lockedLabel || 'Coming soon' : t.tagline }));
  if (items.length < 2) items.push({ id: null, name: 'Coming soon', sub: 'Next tool in progress' });
  items.forEach((it) => {
    const b = el('button', `tool-item${it.id === state.ui.tool ? ' is-on' : ''}`);
    b.type = 'button';
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', String(it.id === state.ui.tool));
    b.innerHTML = `<span>${it.name}</span><span class="muted">${it.sub}</span>`;
    if (!it.id) b.disabled = true;
    else b.onclick = () => { openToolMenu(false); if (it.id !== state.ui.tool) switchTool(it.id); };
    toolMenu.append(b);
  });
  toolMenu.querySelector('button:not(:disabled)')?.focus();
}
toolBtn.onclick = (e) => { e.stopPropagation(); openToolMenu(toolMenu.hidden); };
document.addEventListener('click', (e) => { if (!toolMenu.hidden && !toolMenu.contains(e.target)) openToolMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !toolMenu.hidden) { openToolMenu(false); toolBtn.focus(); } });

function switchTool(id) {
  state.ui.tool = id;
  save();
  renderAll();
}

// ---------------------------------------------------------------- team library

const shared = initShared({
  versionList,
  state,
  tools: () => TOOLS,
  tool,
  toast,
  ask,
  media,
  addMedia,
  adoptVersion,
  thumbOf: (v, tl) => { const [w, h] = thumbSize(v.params); return renderToCanvas(tl || tool(), v.params, w, h, 0).toDataURL('image/jpeg', 0.82); },
});
shared.onRender(() => renderVersions());

// ---------------------------------------------------------------- boot

document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
});

function renderAll() {
  view.classList.toggle('can-orbit', !!tool().orbitDrag);
  renderHeader();
  renderVersions();
  renderPanel();
  layoutStage();
  syncVideo();
}

// Every visit opens on Offset (first visit: its Steps preset; after that, the last one used).
// A link that names a tool (#dimension) opens that tool instead.
const fromHash = location.hash.slice(1);
state.ui.tool = TOOLS.some((t) => t.id === fromHash && !t.locked) ? fromHash : 'steps';
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
setPlaying(false);
renderAll();
requestAnimationFrame(tick);
scheduleThumb(); // keep the active card in sync with its saved settings
fillMissingThumbs();

animateFavicon();
