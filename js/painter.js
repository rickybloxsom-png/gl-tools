// Two drawing back-ends with the same API, so every tool can render
// to a live <canvas> (preview, PNG, video) or to an SVG string (vector export).
//
//   rects(list, fill, opacity)                 flat [x, y, w, h, ...]
//   circles(list, fill, opacity, strokeW)      flat [cx, cy, r, ...]   (strokeW > 0 = outlined)
//   polys(list, fill, opacity, strokeW)        array of flat point arrays [[x, y, x, y, ...], ...]
//   lines(list, stroke, width, opacity)        flat [x1, y1, x2, y2, ...]
//   text(str, x, y, opts)
//   textM(str, matrix, opts)                   text drawn at the origin of an affine matrix [a b c d e f]
//   imageM(img, matrix, w, h, opacity, href)   image centred on the origin of an affine matrix

const r2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TAU = Math.PI * 2;

export class CanvasPainter {
  constructor(ctx, w, h) {
    this.ctx = ctx;
    this.w = w;
    this.h = h;
  }
  clear(color) {
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.clearRect(0, 0, this.w, this.h);
    if (color) {
      c.fillStyle = color;
      c.fillRect(0, 0, this.w, this.h);
    }
  }
  rects(list, fill, opacity = 1) {
    if (!list.length) return;
    const c = this.ctx;
    c.globalAlpha = opacity;
    c.fillStyle = fill;
    c.beginPath();
    for (let i = 0; i < list.length; i += 4) c.rect(list[i], list[i + 1], list[i + 2], list[i + 3]);
    c.fill();
    c.globalAlpha = 1;
  }
  circles(list, fill, opacity = 1, strokeW = 0) {
    if (!list.length) return;
    const c = this.ctx;
    c.globalAlpha = opacity;
    c.beginPath();
    for (let i = 0; i < list.length; i += 3) {
      c.moveTo(list[i] + list[i + 2], list[i + 1]);
      c.arc(list[i], list[i + 1], list[i + 2], 0, TAU);
    }
    if (strokeW > 0) {
      c.strokeStyle = fill;
      c.lineWidth = strokeW;
      c.stroke();
    } else {
      c.fillStyle = fill;
      c.fill();
    }
    c.globalAlpha = 1;
  }
  polys(list, fill, opacity = 1, strokeW = 0) {
    if (!list.length) return;
    const c = this.ctx;
    c.globalAlpha = opacity;
    c.beginPath();
    for (const pts of list) {
      c.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
      c.closePath();
    }
    if (strokeW > 0) {
      c.strokeStyle = fill;
      c.lineWidth = strokeW;
      c.lineJoin = 'miter';
      c.stroke();
    } else {
      c.fillStyle = fill;
      c.fill();
    }
    c.globalAlpha = 1;
  }
  lines(list, stroke, width, opacity = 1) {
    if (!list.length) return;
    const c = this.ctx;
    c.globalAlpha = opacity;
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.lineCap = 'butt';
    c.beginPath();
    for (let i = 0; i < list.length; i += 4) {
      c.moveTo(list[i], list[i + 1]);
      c.lineTo(list[i + 2], list[i + 3]);
    }
    c.stroke();
    c.globalAlpha = 1;
  }
  text(str, x, y, o) {
    const c = this.ctx;
    c.globalAlpha = o.opacity ?? 1;
    c.fillStyle = o.fill;
    c.font = `${o.weight || 400} ${o.size}px ${o.family}`;
    c.textAlign = o.align || 'left';
    c.textBaseline = o.baseline || 'alphabetic';
    if ('letterSpacing' in c) c.letterSpacing = `${o.tracking || 0}px`;
    c.fillText(str, x, y);
    if ('letterSpacing' in c) c.letterSpacing = '0px';
    c.globalAlpha = 1;
  }
  textM(str, m, o) {
    const c = this.ctx;
    c.save();
    c.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    this.text(str, 0, 0, o);
    c.restore();
  }
  imageM(img, m, w, h, opacity = 1) {
    const c = this.ctx;
    c.save();
    c.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    c.globalAlpha = opacity;
    c.drawImage(img, -w / 2, -h / 2, w, h);
    c.restore();
  }
}

export class SvgPainter {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.parts = [];
  }
  clear(color) {
    if (color) this.parts.push(`<rect width="${this.w}" height="${this.h}" fill="${color}"/>`);
  }
  rects(list, fill, opacity = 1) {
    if (!list.length) return;
    let d = '';
    for (let i = 0; i < list.length; i += 4) {
      const w = r2(list[i + 2]);
      if (w <= 0) continue;
      d += `M${r2(list[i])} ${r2(list[i + 1])}h${w}v${r2(list[i + 3])}h${-w}z`;
    }
    const op = opacity < 1 ? ` fill-opacity="${opacity}"` : '';
    this.parts.push(`<path fill="${fill}"${op} shape-rendering="crispEdges" d="${d}"/>`);
  }
  circles(list, fill, opacity = 1, strokeW = 0) {
    if (!list.length) return;
    let d = '';
    for (let i = 0; i < list.length; i += 3) {
      const x = list[i], y = list[i + 1], r = list[i + 2];
      d += `M${r2(x - r)} ${r2(y)}a${r2(r)} ${r2(r)} 0 1 0 ${r2(2 * r)} 0a${r2(r)} ${r2(r)} 0 1 0 ${r2(-2 * r)} 0z`;
    }
    this.parts.push(this.#shape(d, fill, opacity, strokeW));
  }
  polys(list, fill, opacity = 1, strokeW = 0) {
    if (!list.length) return;
    let d = '';
    for (const pts of list) {
      d += `M${r2(pts[0])} ${r2(pts[1])}`;
      for (let i = 2; i < pts.length; i += 2) d += `L${r2(pts[i])} ${r2(pts[i + 1])}`;
      d += 'z';
    }
    this.parts.push(this.#shape(d, fill, opacity, strokeW));
  }
  lines(list, stroke, width, opacity = 1) {
    if (!list.length) return;
    let d = '';
    for (let i = 0; i < list.length; i += 4) d += `M${r2(list[i])} ${r2(list[i + 1])}L${r2(list[i + 2])} ${r2(list[i + 3])}`;
    const op = opacity < 1 ? ` stroke-opacity="${r2(opacity)}"` : '';
    this.parts.push(`<path fill="none" stroke="${stroke}" stroke-width="${r2(width)}"${op} d="${d}"/>`);
  }
  #shape(d, color, opacity, strokeW) {
    if (strokeW > 0) {
      const op = opacity < 1 ? ` stroke-opacity="${r2(opacity)}"` : '';
      return `<path fill="none" stroke="${color}" stroke-width="${r2(strokeW)}"${op} d="${d}"/>`;
    }
    const op = opacity < 1 ? ` fill-opacity="${r2(opacity)}"` : '';
    return `<path fill="${color}"${op} d="${d}"/>`;
  }
  text(str, x, y, o, transform = '') {
    const anchor = { left: 'start', center: 'middle', right: 'end' }[o.align || 'left'];
    const base = { middle: 'central', alphabetic: 'auto', top: 'hanging' }[o.baseline || 'alphabetic'] || 'auto';
    this.parts.push(
      `<text x="${r2(x)}" y="${r2(y)}"${transform} font-family="${esc(o.family)}" font-size="${r2(o.size)}" font-weight="${o.weight || 400}" letter-spacing="${o.tracking || 0}" text-anchor="${anchor}" dominant-baseline="${base}" fill="${o.fill}"${o.opacity != null && o.opacity < 1 ? ` fill-opacity="${r2(o.opacity)}"` : ''}>${esc(str)}</text>`
    );
  }
  textM(str, m, o) {
    this.text(str, 0, 0, o, ` transform="matrix(${m.map((v) => Math.round(v * 10000) / 10000).join(' ')})"`);
  }
  imageM(img, m, w, h, opacity = 1, href) {
    if (!href) return;
    const op = opacity < 1 ? ` opacity="${r2(opacity)}"` : '';
    this.parts.push(
      `<image href="${href}" x="${r2(-w / 2)}" y="${r2(-h / 2)}" width="${r2(w)}" height="${r2(h)}"${op} transform="matrix(${m.map((v) => Math.round(v * 10000) / 10000).join(' ')})"/>`
    );
  }
  toString() {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}">\n${this.parts.join('\n')}\n</svg>\n`;
  }
}
