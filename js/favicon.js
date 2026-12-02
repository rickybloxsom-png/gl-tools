// Animated favicon: the logo's inner lines draw on and off, matching the loader.
// Browsers don't animate SVG favicons, so frames are drawn to a canvas and swapped in.
// The static assets/logo.svg stays in the page as the fallback.

const SIZE = 64;
const PERIOD = 1600; // ms, same as the loader
const BG = '#030504';
const INK = '#f5f4f3';
const STROKE = 41;
// Logo paths in its 830 × 788 viewBox (same as the loader).
const L1 = [[830, 270], [270.5, 270], [270.5, 539]];
const L2 = [[560.5, 539], [560.5, 788]];

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
// dash offset, in 0..100 of the path, from the loader keyframes
function offset(t, start) {
  if (t < start) return 100;
  if (t < 0.45 + (start ? 0.15 : 0)) return 100 * (1 - ease((t - start) / (0.45 + (start ? 0.15 : 0) - start)));
  if (t < 0.8) return 0;
  return -100 * ease((t - 0.8) / 0.2);
}

function drawPart(ctx, pts, from, to) {
  const segs = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    segs.push([pts[i - 1], pts[i], total, len]);
    total += len;
  }
  const a = (from / 100) * total, b = (to / 100) * total;
  if (b - a <= 0.5) return;
  const at = ([p, q, s, len], d) => {
    const k = Math.min(1, Math.max(0, (d - s) / len));
    return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
  };
  ctx.beginPath();
  let started = false;
  for (const seg of segs) {
    const [, , s, len] = seg;
    if (s + len < a || s > b) continue;
    const p0 = at(seg, Math.max(a, s));
    const p1 = at(seg, Math.min(b, s + len));
    if (!started) { ctx.moveTo(p0[0], p0[1]); started = true; }
    else ctx.lineTo(p0[0], p0[1]);
    ctx.lineTo(p1[0], p1[1]);
  }
  ctx.stroke();
}

export function animateFavicon() {
  const link = document.querySelector('link[rel="icon"]');
  if (!link || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  // fit the logo's height to the icon, centred; the top bar bleeds off the right edge as in the mark
  const s = SIZE / 788;
  const ox = (SIZE - 830 * s) / 2;
  link.type = 'image/png';

  const frame = () => {
    const t = (performance.now() % PERIOD) / PERIOD;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.setTransform(s, 0, 0, s, ox, 0);
    ctx.strokeStyle = INK;
    ctx.lineWidth = STROKE;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    for (const [pts, start] of [[L1, 0], [L2, 0.35]]) {
      const o = offset(t, start);
      drawPart(ctx, pts, Math.max(0, -o), Math.min(100, 100 - o));
    }
    link.href = canvas.toDataURL('image/png');
  };
  frame();
  setInterval(frame, 1000 / 20);
}
