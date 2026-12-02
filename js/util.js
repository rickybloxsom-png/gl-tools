export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const TAU = Math.PI * 2;

export function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const uid = () => Math.random().toString(36).slice(2, 10);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

// Inside a Claude artifact the page can't download directly; it asks the viewer through the
// artifact's downloads capability instead. Everywhere else (the hosted site, a local server)
// window.claude doesn't exist and files download as normal.
const claudeDownloads = typeof window !== 'undefined' && window.claude?.use
  ? window.claude.use('downloads').catch(() => null)
  : Promise.resolve(null);

/** Saves a file. Resolves true when saved, false when the viewer declined. */
export async function download(blob, name) {
  const dl = await claudeDownloads;
  if (dl) {
    try {
      await dl.save({ filename: name, data: blob });
      return true;
    } catch (e) {
      if (e?.code === 'declined') return false;
      if (e?.code === 'rate_limited') throw new Error('A save is already waiting for an answer');
      if (e?.code === 'host_unavailable') throw new Error('This app can’t save files. Open it in a browser or on a computer');
      if (e?.code === 'rejected_extension' || e?.code === 'extension_not_enabled') throw new Error(`.${name.split('.').pop()} files can’t be saved here`);
      // Anything else: fall through to a plain browser download.
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}

export function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'Just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} day${d > 1 ? 's' : ''} ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const fmtTime = (t) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
};

export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Seeded 3D Perlin noise. noise3 returns roughly -1..1; fbm sums octaves. */
export function makeNoise(seed) {
  const rng = mulberry32(seed);
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const p = new Uint8Array(512);
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const grad = (h, x, y, z) => {
    const H = h & 15;
    const u = H < 8 ? x : y;
    const v = H < 4 ? y : H === 12 || H === 14 ? x : z;
    return ((H & 1) ? -u : u) + ((H & 2) ? -v : v);
  };
  function noise3(x, y, z) {
    const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
    x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
    const u = fade(x), v = fade(y), w = fade(z);
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
    const B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    return lerp(
      lerp(lerp(grad(p[AA], x, y, z), grad(p[BA], x - 1, y, z), u), lerp(grad(p[AB], x, y - 1, z), grad(p[BB], x - 1, y - 1, z), u), v),
      lerp(lerp(grad(p[AA + 1], x, y, z - 1), grad(p[BA + 1], x - 1, y, z - 1), u), lerp(grad(p[AB + 1], x, y - 1, z - 1), grad(p[BB + 1], x - 1, y - 1, z - 1), u), v),
      w,
    );
  }
  function fbm(x, y, z, oct = 3) {
    let s = 0, a = 1, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += a * noise3(x * f, y * f, z * f); n += a; a *= 0.5; f *= 2; }
    return s / n;
  }
  return { noise3, fbm };
}
