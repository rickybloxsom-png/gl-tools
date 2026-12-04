// 3D model readers shared by the tools (Data Form, Point Cloud).
// Both return { positions, indices, colors }: flat xyz arrays, triangle indices (may be empty for
// a points-only file) and per-vertex colours 0…1 (or null when the file has none).

export function parseOBJ(text) {
  const v = [], col = [], idx = [];
  let hasColor = false;
  for (const line of text.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') {
      v.push(+p[1], +p[2], +p[3]);
      // Vertex colours, as written by most scanners and point-cloud tools: v x y z r g b
      if (p.length >= 7) {
        let r = +p[4], g = +p[5], b = +p[6];
        if (r > 1 || g > 1 || b > 1) { r /= 255; g /= 255; b /= 255; }
        col.push(r, g, b);
        hasColor = true;
      } else col.push(1, 1, 1);
    } else if (p[0] === 'f') {
      const ids = p.slice(1).map((s) => { const n = parseInt(s.split('/')[0], 10); return n < 0 ? v.length / 3 + n : n - 1; });
      for (let k = 1; k < ids.length - 1; k++) idx.push(ids[0], ids[k], ids[k + 1]);
    }
  }
  return { positions: v, indices: idx, colors: hasColor ? col : null };
}

export function parseGLB(buf) {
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
    const norm = a.normalized ? { 5123: 65535, 5121: 255 }[a.componentType] || 1 : 1;
    const out = new Array(a.count * n);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) {
      const o = off + i * stride + k * T.BYTES_PER_ELEMENT;
      out[i * n + k] = (T === Float32Array ? dv.getFloat32(o, true) : T === Uint32Array ? dv.getUint32(o, true) : T === Uint16Array ? dv.getUint16(o, true) : dv.getUint8(o)) / norm;
    }
    return { data: out, n };
  };
  const positions = [], indices = [], colors = [];
  let hasColor = false;
  for (const mesh of json.meshes || []) for (const prim of mesh.primitives) {
    if (prim.mode != null && prim.mode !== 4 && prim.mode !== 0) continue; // triangles or points
    const base = positions.length / 3;
    const pos = read(prim.attributes.POSITION).data;
    positions.push(...pos);
    const count = pos.length / 3;
    if (prim.attributes.COLOR_0 != null) {
      const { data, n } = read(prim.attributes.COLOR_0);
      for (let i = 0; i < count; i++) colors.push(data[i * n], data[i * n + 1], data[i * n + 2]);
      hasColor = true;
    } else {
      // A plain material colour, if there is one.
      const mat = prim.material != null ? json.materials?.[prim.material] : null;
      const c = mat?.pbrMetallicRoughness?.baseColorFactor;
      if (c) hasColor = true;
      for (let i = 0; i < count; i++) colors.push(c ? c[0] : 1, c ? c[1] : 1, c ? c[2] : 1);
    }
    if (prim.mode === 0) continue; // a point primitive has no triangles
    const ind = prim.indices != null ? read(prim.indices).data : Array.from({ length: count }, (_, i) => i);
    for (const i of ind) indices.push(base + i);
  }
  return { positions, indices, colors: hasColor ? colors : null };
}

/** Reads an OBJ or GLB file's bytes. */
export function parseModel(buffer, name = '') {
  const glb = /\.glb$/i.test(name) || (buffer.byteLength >= 4 && new Uint32Array(buffer.slice(0, 4))[0] === 0x46546c67);
  return glb ? parseGLB(buffer) : parseOBJ(new TextDecoder().decode(buffer));
}
