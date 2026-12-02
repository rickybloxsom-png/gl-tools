// Uploaded images and videos live in IndexedDB (this browser only),
// so versions can reference them by id and survive a reload.
import { uid } from './util.js';

const DB = 'gimlet-studio';
const STORE = 'media';
let dbp;

function db() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}

async function put(id, blob) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(blob, id);
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
}

async function get(id) {
  const d = await db();
  return new Promise((res, rej) => {
    const r = d.transaction(STORE).objectStore(STORE).get(id);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

const cache = new Map();
// Friendly names for built-in sample files.
const ASSET_NAMES = { 'assets/sample-portrait.svg': 'Sample portrait', 'assets/brand-mark.svg': 'Gimlet mark', 'assets/circle.svg': 'Circle' };
const listeners = new Set();
export const onMediaChange = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => fn());

async function hydrate(entry, blob) {
  entry.url = URL.createObjectURL(blob);
  const isModel = /\.(obj|glb)$/i.test(blob.name || '') || /gltf|obj/.test(blob.type);
  entry.name = blob.name || (isModel ? '3D model' : blob.type.startsWith('video') ? 'Video' : 'Image');
  entry.kind = isModel ? 'model' : blob.type.startsWith('video') ? 'video' : 'image';
  if (isModel) {
    // 3D models are parsed by the tool that uses them; keep the raw bytes.
    entry.buffer = await blob.arrayBuffer();
    entry.status = 'ready';
    return;
  }
  if (entry.kind === 'image') {
    const img = new Image();
    img.src = entry.url;
    await img.decode();
    entry.el = img;
    entry.w = img.naturalWidth;
    entry.h = img.naturalHeight;
  } else {
    const v = document.createElement('video');
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = entry.url;
    await new Promise((res, rej) => {
      v.onloadeddata = res;
      v.onerror = () => rej(new Error('Video could not be decoded'));
    });
    entry.el = v;
    entry.w = v.videoWidth;
    entry.h = v.videoHeight;
    entry.duration = v.duration;
  }
  entry.status = 'ready';
}

/** Returns a cache entry ({status: loading|ready|missing, kind, el, ...}) or null. */
export function media(id) {
  if (!id) return null;
  let e = cache.get(id);
  if (!e && id.startsWith('asset:')) {
    // Built-in sample files shipped with the site (e.g. the Shape fill portrait).
    e = { status: 'loading' };
    cache.set(id, e);
    const img = new Image();
    img.src = id.slice(6);
    img.decode()
      .then(() => Object.assign(e, { status: 'ready', kind: 'image', el: img, url: img.src, w: img.naturalWidth, h: img.naturalHeight, name: ASSET_NAMES[id.slice(6)] || 'Sample image' }))
      .catch(() => (e.status = 'missing'))
      .finally(emit);
    return e;
  }
  if (!e) {
    e = { status: 'loading' };
    cache.set(id, e);
    get(id)
      .then((blob) => (blob ? hydrate(e, blob) : (e.status = 'missing')))
      .catch(() => (e.status = 'missing'))
      .finally(emit);
  }
  return e;
}

export async function addMedia(file) {
  const id = 'm_' + uid();
  const e = { status: 'loading' };
  cache.set(id, e);
  await hydrate(e, file);
  put(id, file).catch((err) => console.warn('Could not persist media', err));
  emit();
  return id;
}
