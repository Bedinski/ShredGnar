import { clamp } from './math.js';

// Signed distance shapes and the mesher that turns them into characters.
export const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
export const cone = (a, b, r1, r2) => {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], L = bx * bx + by * by + bz * bz;
  return (x, y, z) => {
    const px = x - a[0], py = y - a[1], pz = z - a[2], t = clamp((px * bx + py * by + pz * bz) / L);
    return len3(px - bx * t, py - by * t, pz - bz * t) - (r1 + (r2 - r1) * t);
  };
};
export const ell = (c, r) => {
  const m = Math.min(...r);
  return (x, y, z) => {
    const k = len3((x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]);
    return (k - 1) * m;
  };
};
export const smin = (k, ...f) => (x, y, z) => {
  let d = f[0](x, y, z);
  for (let i = 1; i < f.length; i++) {
    const e = f[i](x, y, z), h = Math.max(k - Math.abs(d - e), 0) / k;
    d = Math.min(d, e) - h * h * k * 0.25;
  }
  return d;
};
export const mirror = (f) => (x, y, z) => f(Math.abs(x), y, z);
export const flat = (f, c, s) => (x, y, z) => f(x, y, (z - c) / s + c) * Math.min(1, s);

/** Mesh the zero level of f. `e` is the step used for normals. A field that moves no faster than distance, give or take
 *  `slack`, can skip every block the surface is too far away to touch. */
export function surfaceNets(f, lo, hi, cell, { e = 0.004, slack = 0 } = {}) {
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1, ny = Math.ceil((hi[1] - lo[1]) / cell) + 1, nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
  const v = new Float32Array(nx * ny * nz), id = new Int32Array(nx * ny * nz).fill(-1), at = (i, j, k) => i + nx * (j + ny * k);
  const Q = slack ? 4 : Math.max(nx, ny, nz), far = cell * 2.6 + slack;
  for (let c = 0; c < nz; c += Q) for (let b = 0; b < ny; b += Q) for (let a = 0; a < nx; a += Q) {
    const d = slack ? f(lo[0] + (a + 1.5) * cell, lo[1] + (b + 1.5) * cell, lo[2] + (c + 1.5) * cell) : 0, skip = slack && Math.abs(d) > far;
    for (let k = c; k < Math.min(nz, c + Q); k++) for (let j = b; j < Math.min(ny, b + Q); j++) for (let i = a; i < Math.min(nx, a + Q); i++) v[at(i, j, k)] = skip ? d : f(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
  }
  const pos = [], nor = [], idx = [];
  const E = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]];
  const c = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let q = 0; q < 8; q++) { c[q] = v[at(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]; if (c[q] < 0) mask |= 1 << q; }
    if (mask === 0 || mask === 255) continue;
    let x = 0, y = 0, z = 0, n = 0;
    for (const [a, b] of E) if (((mask >> a) & 1) !== ((mask >> b) & 1)) {
      const t = c[a] / (c[a] - c[b]);
      x += (a & 1) + t * ((b & 1) - (a & 1)); y += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1)); z += (a >> 2) + t * ((b >> 2) - (a >> 2)); n++;
    }
    const px = lo[0] + (i + x / n) * cell, py = lo[1] + (j + y / n) * cell, pz = lo[2] + (k + z / n) * cell;
    const gx = f(px + e, py, pz) - f(px - e, py, pz), gy = f(px, py + e, pz) - f(px, py - e, pz), gz = f(px, py, pz + e) - f(px, py, pz - e), gl = len3(gx, gy, gz) || 1;
    id[at(i, j, k)] = pos.length / 3;
    pos.push(px, py, pz); nor.push(gx / gl, gy / gl, gz / gl);
  }
  const quad = (a, b, c2, d, flip) => { if (a < 0 || b < 0 || c2 < 0 || d < 0) return; if (flip) idx.push(a, c2, b, a, d, c2); else idx.push(a, b, c2, a, c2, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = v[at(i, j, k)] < 0;
    if (s !== v[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
    if (s !== v[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i - 1, j, k)], s);
    if (s !== v[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
  }
  return { pos, nor, idx };
}
