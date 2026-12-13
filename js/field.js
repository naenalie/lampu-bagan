// Light field of a whole bagan: superposition of single-lamp kernels.
//
// Light transport is linear, so the field of several lamps is the sum of the
// fields of each lamp. Each lamp's kernel is shifted to its (x, y) position.
// The result is scalar illuminance in lux (the light a fish receives from all
// directions, weighted with the photopic curve V(lambda)).

import { KERNEL_GRID, MOUNTS, decode, kernelSize } from './kernels.js';
import { lampBands, vlambda1nm } from './lamps.js';

export class LightModel {
  constructor(optics) {
    this.optics = optics;
    this.nb = optics.bands.centers_nm.length;
    this.V = vlambda1nm(optics);
    this.kernels = {}; // type -> Float32Array (all mounts)
    this.cache = new Map();
  }

  addKernelFile(type, u16) {
    this.kernels[type] = decode(u16);
  }

  // Lux per cell for one lamp (model, watt, mount) in one water type.
  lampLux(type, model, watt, mountId) {
    const key = `${type}|${model}|${watt}|${mountId}`;
    let k = this.cache.get(key);
    if (k) return k;
    const mi = MOUNTS.findIndex((m) => m.id === mountId);
    if (mi < 0) throw new Error('unknown mount ' + mountId);
    const all = this.kernels[type];
    if (!all) throw new Error('kernel not loaded: ' + type);
    const { P, L } = lampBands(model, watt, this.optics, this.V);
    const { nr, nz } = KERNEL_GRID;
    const nb = this.nb, off = mi * kernelSize(nb);
    k = new Float32Array(nr * nz);
    for (let c = 0; c < nr * nz; c++) {
      let s = 0;
      const base = off + c * nb;
      for (let i = 0; i < nb; i++) s += all[base + i] * P[i] * L[i];
      k[c] = s;
    }
    if (this.cache.size > 400) this.cache.clear();
    this.cache.set(key, k);
    return k;
  }
}

// Bilinear lookup on cell centres; zero beyond the kernel radius.
export function sampleKernel(k, r, z) {
  const { R, Z, nr, nz } = KERNEL_GRID;
  const dr = R / nr, dz = Z / nz;
  if (r >= R || z >= Z || z < 0) return 0;
  let fr = r / dr - 0.5, fz = z / dz - 0.5;
  if (fr < 0) fr = 0;
  if (fz < 0) fz = 0;
  let ri = Math.floor(fr), zi = Math.floor(fz);
  if (ri >= nr - 1) { ri = nr - 2; fr = nr - 1; }
  if (zi >= nz - 1) { zi = nz - 2; fz = nz - 1; }
  const tr = fr - ri, tz = fz - zi;
  const a = k[zi * nr + ri], b = k[zi * nr + ri + 1];
  const c = k[(zi + 1) * nr + ri], d = k[(zi + 1) * nr + ri + 1];
  return (a * (1 - tr) + b * tr) * (1 - tz) + (c * (1 - tr) + d * tr) * tz;
}

function prepared(model, cfg) {
  return cfg.lamps.map((l) => ({ x: l.x, y: l.y, k: model.lampLux(cfg.water, l.model, l.watt, l.mount) }));
}

export function luxAt(lamps, x, y, z) {
  let s = 0;
  for (const l of lamps) s += sampleKernel(l.k, Math.hypot(x - l.x, y - l.y), z);
  return s;
}

/**
 * Volumes and totals for one configuration.
 * cfg: { water, lamps: [{x, y, model, watt, mount}], net: {size, depth},
 *        range: {min, max} (lux), extent (half width, m), step (m), zmax (m) }
 */
export function evaluate(model, cfg) {
  const lamps = prepared(model, cfg);
  const step = cfg.step ?? 0.5;
  const ext = cfg.extent ?? 30;
  const zmax = Math.min(cfg.zmax ?? 30, KERNEL_GRID.Z);
  const half = cfg.net.size / 2;
  const { min, max } = cfg.range;
  const dv = step * step * step;
  let vIn = 0, vOut = 0, vBrightIn = 0, vDarkIn = 0, deepest = 0;
  const n = Math.round((2 * ext) / step);
  const nzz = Math.round(zmax / step);
  for (let iz = 0; iz < nzz; iz++) {
    const z = (iz + 0.5) * step;
    for (let iy = 0; iy < n; iy++) {
      const y = -ext + (iy + 0.5) * step;
      for (let ix = 0; ix < n; ix++) {
        const x = -ext + (ix + 0.5) * step;
        const e = luxAt(lamps, x, y, z);
        const inside = Math.abs(x) <= half && Math.abs(y) <= half && z <= cfg.net.depth;
        const good = e >= min && e <= max;
        if (inside) {
          if (good) { vIn += dv; if (z > deepest) deepest = z; }
          else if (e > max) vBrightIn += dv;
          else vDarkIn += dv;
        } else if (good) vOut += dv;
      }
    }
  }
  const watt = cfg.lamps.reduce((s, l) => s + l.watt, 0);
  const netVol = cfg.net.size * cfg.net.size * Math.min(cfg.net.depth, zmax);
  return {
    vIn, vOut, vBrightIn, vDarkIn, watt, netVol,
    focus: vIn + vOut > 0 ? vIn / (vIn + vOut) : 0,
    perHundredW: watt > 0 ? (vIn / watt) * 100 : 0,
    deepest: vIn > 0 ? deepest + step / 2 : 0,
  };
}

// Horizontal slice (top view) at depth z: Float32Array n*n, row-major y then x.
export function topSlice(model, cfg, z, n = 160) {
  const lamps = prepared(model, cfg);
  const ext = cfg.extent ?? 30;
  const out = new Float32Array(n * n);
  for (let iy = 0; iy < n; iy++) {
    const y = -ext + ((iy + 0.5) * 2 * ext) / n;
    for (let ix = 0; ix < n; ix++) {
      const x = -ext + ((ix + 0.5) * 2 * ext) / n;
      out[iy * n + ix] = luxAt(lamps, x, y, z);
    }
  }
  return out;
}

// Vertical slice through y = y0: Float32Array nx*nzz, row-major z then x.
export function sideSlice(model, cfg, y0 = 0, nx = 200, nzz = 100) {
  const lamps = prepared(model, cfg);
  const ext = cfg.extent ?? 30;
  const zmax = Math.min(cfg.zmax ?? 30, KERNEL_GRID.Z);
  const out = new Float32Array(nx * nzz);
  for (let iz = 0; iz < nzz; iz++) {
    const z = ((iz + 0.5) * zmax) / nzz;
    for (let ix = 0; ix < nx; ix++) {
      const x = -ext + ((ix + 0.5) * 2 * ext) / nx;
      out[iz * nx + ix] = luxAt(lamps, x, y0, z);
    }
  }
  return out;
}

// Lamp positions for a layout of n lamps on a ring of radius s around the centre.
export function ringLayout(n, s) {
  if (n === 1) return [[0, 0]];
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = Math.PI / 4 + (2 * Math.PI * i) / n;
    pts.push([+(s * Math.cos(t)).toFixed(2), +(s * Math.sin(t)).toFixed(2)]);
  }
  return pts;
}
