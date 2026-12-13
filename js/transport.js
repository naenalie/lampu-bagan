// Monte Carlo transport of lamp light in sea water.
//
// Coordinates: z is depth, positive downward, the sea surface is z = 0 and
// air is z < 0. A lamp sits on the axis (x = y = 0). Every result is the
// fluence rate (scalar irradiance, W/m^2) per watt of optical power the lamp
// emits, tallied on a cylindrical (r, z) grid, one array per wavelength band.
//
// All bands share one set of photon paths. Free paths are sampled with a
// reference scattering coefficient bRef; each band carries its own weight,
// corrected with the likelihood ratio of its real coefficients:
//   along a flight of length t   w *= exp(-(a + b - bRef) t)
//   at a scattering event        w *= b / bRef
// This is unbiased for every band and costs one path for all of them.

export const N_WATER = 1.34;

export function makeRng(seed = 1) {
  // mulberry32
  let s = seed >>> 0;
  return function rand() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Unpolarised Fresnel reflectance going from index n1 into n2.
export function fresnel(cosI, n1, n2) {
  const sinI2 = Math.max(0, 1 - cosI * cosI);
  const sinT2 = (n1 / n2) ** 2 * sinI2;
  if (sinT2 >= 1) return 1;
  const cosT = Math.sqrt(1 - sinT2);
  const rs = (n1 * cosI - n2 * cosT) / (n1 * cosI + n2 * cosT);
  const rp = (n1 * cosT - n2 * cosI) / (n1 * cosT + n2 * cosI);
  return 0.5 * (rs * rs + rp * rp);
}

// Henyey-Greenstein: cosine of the scattering angle.
export function sampleHG(g, u) {
  if (Math.abs(g) < 1e-6) return 2 * u - 1;
  const s = (1 - g * g) / (1 - g + 2 * g * u);
  return Math.max(-1, Math.min(1, (1 + g * g - s * s) / (2 * g)));
}

function rotate(dir, cosT, phi) {
  const [ux, uy, uz] = dir;
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const cp = Math.cos(phi), sp = Math.sin(phi);
  if (Math.abs(uz) > 0.99999) {
    const sgn = uz > 0 ? 1 : -1;
    return [sinT * cp, sinT * sp, sgn * cosT];
  }
  const den = Math.sqrt(1 - uz * uz);
  return [
    sinT * (ux * uz * cp - uy * sp) / den + ux * cosT,
    sinT * (uy * uz * cp + ux * sp) / den + uy * cosT,
    -sinT * cp * den + uz * cosT,
  ];
}


function advance(w, k, t, nb) {
  if (t <= 0) return;
  for (let i = 0; i < nb; i++) w[i] *= Math.exp(-k[i] * t);
}

// Distance along dir until the point leaves r < rmax or zmin < z < zmax.
function exitDistance(x, y, z, dir, rmax, zmin, zmax) {
  let t = Infinity;
  if (dir[2] > 1e-12) t = Math.min(t, (zmax - z) / dir[2]);
  else if (dir[2] < -1e-12) t = Math.min(t, (zmin - z) / dir[2]);
  if (rmax < Infinity) {
    const A = dir[0] * dir[0] + dir[1] * dir[1];
    if (A > 1e-12) {
      const B = 2 * (x * dir[0] + y * dir[1]);
      const C = x * x + y * y - rmax * rmax;
      const disc = B * B - 4 * A * C;
      if (disc >= 0) t = Math.min(t, (-B + Math.sqrt(disc)) / (2 * A));
      else t = 0;
    }
  }
  return Math.max(0, t);
}

// [tIn, tOut] of the flight [0, s] inside the box |x|,|y| < R, z0 < z < z1.
function clipBox(x, y, z, dir, s, R, z0, z1) {
  let ta = 0, tb = s;
  const lo = [-R, -R, z0], hi = [R, R, z1], o = [x, y, z];
  for (let ax = 0; ax < 3; ax++) {
    const d = dir[ax];
    if (Math.abs(d) < 1e-12) {
      if (o[ax] < lo[ax] || o[ax] > hi[ax]) return [0, 0];
    } else {
      let t1 = (lo[ax] - o[ax]) / d, t2 = (hi[ax] - o[ax]) / d;
      if (t1 > t2) { const q = t1; t1 = t2; t2 = q; }
      if (t1 > ta) ta = t1;
      if (t2 < tb) tb = t2;
      if (ta >= tb) return [0, 0];
    }
  }
  return [ta, tb];
}

// Net downward plane irradiance: weight of every crossing of each plane.
function tallyPlanes(z, dir, s, planes, ed, w, k, nb) {
  const zEnd = z + dir[2] * s;
  for (let j = 0; j < planes.length; j++) {
    const pz = planes[j];
    const down = z < pz && zEnd >= pz, up = z >= pz && zEnd < pz;
    if (!down && !up) continue;
    const t = (pz - z) / dir[2];
    const sgn = down ? 1 : -1;
    for (let i = 0; i < nb; i++) ed[j * nb + i] += sgn * w[i] * Math.exp(-k[i] * t);
  }
}

/**
 * Simulate one lamp.
 * opts:
 *   a, b        arrays of absorption and scattering (1/m), one per band
 *   g           HG asymmetry (default 0.924, Petzold average)
 *   height      lamp height above the surface (m); use a negative value for a lamp under water at depth -height
 *   pattern     'iso' (bare bulb, light in all directions) or 'hood' (reflector: Lambertian, all light downward)
 *   surface     false to remove the sea surface (infinite medium, for tests)
 *   photons     number of photon paths
 *   grid        { R, Z, nr, nz, z0 } tally grid; z0 is the depth of the grid top (default 0)
 *   seed
 *   planes      optional array of depths: also tally net downward plane irradiance crossing each depth
 * returns { phi: Float64Array(nb*nr*nz) (W/m^2 per W), grid, ed (per plane, per band, if planes) }
 */
export function simulateLamp(opts) {
  const a = Float64Array.from(opts.a);
  const b = Float64Array.from(opts.b);
  const nb = a.length;
  const g = opts.g ?? 0.924;
  const height = opts.height ?? 1;
  const pattern = opts.pattern ?? 'iso';
  const surface = opts.surface ?? true;
  const N = opts.photons ?? 100000;
  const grid = { R: 40, Z: 30, nr: 80, nz: 60, z0: 0, ...(opts.grid || {}) };
  const rand = makeRng(opts.seed ?? 12345);
  const planes = opts.planes || null;
  const planeWave = opts.planeWave || false; // normal-incidence infinite beam, for Kd

  // Reference scattering: the median band keeps likelihood ratios near 1.
  const sorted = Array.from(b).sort((p, q) => p - q);
  const bRef = opts.bRef ?? sorted[Math.floor(nb / 2)];
  const k = new Float64Array(nb); // weight decay rate along a flight
  const ratio = new Float64Array(nb); // weight factor at a scattering event
  for (let i = 0; i < nb; i++) {
    k[i] = a[i] + b[i] - bRef;
    ratio[i] = bRef > 0 ? b[i] / bRef : 0;
  }

  const { R, Z, nr, nz, z0 } = grid;
  const dr = R / nr, dz = Z / nz;
  const phi = new Float64Array(nb * nr * nz);
  const ed = planes ? new Float64Array(planes.length * nb) : null;
  const STEP = Math.min(dr, dz) * 0.5;
  const expStep = new Float64Array(nb);
  for (let i = 0; i < nb; i++) expStep[i] = Math.exp(-k[i] * STEP);
  const RMAX = opts.rmax ?? Math.max(R * 2, 80);
  const ZMAX = z0 + Math.max(Z * 2, 80);
  const ZMIN = surface ? -1e-9 : z0 - 80;
  const w = new Float64Array(nb);
  const wEnd = new Float64Array(nb);

  for (let p = 0; p < N; p++) {
    let x = 0, y = 0, z, dir;
    let w0 = 1;
    if (planeWave) {
      z = 0; dir = [0, 0, 1];
      if (surface) w0 *= 1 - fresnel(1, 1, N_WATER);
    } else if (height >= 0) {
      // lamp in air
      let cz;
      if (pattern === 'hood') cz = Math.sqrt(rand());
      else { cz = rand(); w0 *= 0.5; } // lower half of an isotropic bulb
      const ph = 2 * Math.PI * rand();
      const sz = Math.sqrt(1 - cz * cz);
      let dx = sz * Math.cos(ph), dy = sz * Math.sin(ph);
      if (!surface) { x = 0; y = 0; z = -height; dir = [dx, dy, cz]; }
      else {
        if (cz < 1e-9) continue;
        const t = height / cz;
        x = dx * t; y = dy * t; z = 0;
        w0 *= 1 - fresnel(cz, 1, N_WATER);
        const tx = dx / N_WATER, ty = dy / N_WATER;
        dir = [tx, ty, Math.sqrt(Math.max(0, 1 - tx * tx - ty * ty))];
      }
    } else {
      z = -height;
      const cz = 2 * rand() - 1, ph = 2 * Math.PI * rand();
      const sz = Math.sqrt(1 - cz * cz);
      dir = [sz * Math.cos(ph), sz * Math.sin(ph), cz];
    }
    for (let i = 0; i < nb; i++) w[i] = w0;
    let alive = true;
    let guard = 0;
    while (alive && guard++ < 100000) {
      let s = bRef > 0 ? -Math.log(1 - rand()) / bRef : 1e9;
      let hitSurface = false;
      if (surface && dir[2] < 0 && z + s * dir[2] < 0) {
        s = -z / dir[2];
        hitSurface = true;
      }
      // never fly past the outer bounds of the simulated sea
      const tOut = exitDistance(x, y, z, dir, planeWave ? Infinity : RMAX, ZMIN, ZMAX);
      let leaving = false;
      if (s >= tOut) { s = tOut; leaving = true; hitSurface = false; }
      // part of the flight inside the tally box gets sub-step tallies
      const [ta, tb] = clipBox(x, y, z, dir, s, R, z0, z0 + Z);
      if (ed) tallyPlanes(z, dir, s, planes, ed, w, k, nb);
      if (tb > ta) {
        advance(w, k, ta, nb);
        let t = ta;
        // random phase for the first sub-step: without it every photon from the
        // lamp splits its path at the same distances and the cell tallies alias
        let first = STEP * (1 - rand());
        while (t < tb - 1e-12) {
          const h = Math.min(first || STEP, tb - t);
          first = 0;
          const tm = t + 0.5 * h;
          const xm = x + dir[0] * tm, ym = y + dir[1] * tm, zm = z + dir[2] * tm;
          const rm = Math.sqrt(xm * xm + ym * ym);
          const full = h === STEP; // precomputed decay for full sub-steps
          for (let i = 0; i < nb; i++) wEnd[i] = w[i] * (full ? expStep[i] : Math.exp(-k[i] * h));
          const zi = Math.floor((zm - z0) / dz), ri = Math.floor(rm / dr);
          if (zi >= 0 && zi < nz && ri < nr) {
            const base = (zi * nr + ri) * nb;
            for (let i = 0; i < nb; i++) {
              const ki = k[i];
              phi[base + i] += Math.abs(ki) * h > 1e-9 ? (w[i] - wEnd[i]) / ki : w[i] * h;
            }
          }
          for (let i = 0; i < nb; i++) w[i] = wEnd[i];
          t += h;
        }
        advance(w, k, s - tb, nb);
      } else {
        advance(w, k, s, nb);
      }
      x += dir[0] * s; y += dir[1] * s; z += dir[2] * s;
      if (leaving) break;
      if (hitSurface) {
        const cosI = -dir[2];
        const Rf = fresnel(cosI, N_WATER, 1);
        for (let i = 0; i < nb; i++) w[i] *= Rf;
        dir = [dir[0], dir[1], -dir[2]];
        z = 0;
      } else {
        for (let i = 0; i < nb; i++) w[i] *= ratio[i];
        const ct = sampleHG(g, rand());
        dir = rotate(dir, ct, 2 * Math.PI * rand());
      }
      // Russian roulette on the largest band weight
      let wmax = 0;
      for (let i = 0; i < nb; i++) if (w[i] > wmax) wmax = w[i];
      if (wmax < 1e-4) {
        if (rand() < 0.1) for (let i = 0; i < nb; i++) w[i] *= 10;
        else alive = false;
      }
    }
  }

  // normalise: track length per volume per photon = fluence rate per watt
  for (let zi = 0; zi < nz; zi++) {
    for (let ri = 0; ri < nr; ri++) {
      const vol = Math.PI * (((ri + 1) * dr) ** 2 - (ri * dr) ** 2) * dz;
      const base = (zi * nr + ri) * nb;
      for (let i = 0; i < nb; i++) phi[base + i] /= vol * N;
    }
  }
  if (ed) for (let i = 0; i < ed.length; i++) ed[i] /= N; // plane wave: per unit incident irradiance
  return { phi, grid: { R, Z, nr, nz, z0, nb }, ed, bRef };
}

// Index helper: value of band i at cell (ri, zi).
export function at(res, ri, zi, i) {
  const { nr, nb } = res.grid;
  return res.phi[(zi * nr + ri) * nb + i];
}

// ---------- analytic references (no scattering) ----------

// Isotropic point source of 1 W in an infinite absorbing medium.
export function beerLambertPoint(rr, c) {
  return Math.exp(-c * rr) / (4 * Math.PI * rr * rr);
}

// Lamp in air at height h above a flat surface, 1 W, non-scattering water with
// attenuation c. Returns the direct fluence rate at horizontal distance r, depth z.
// Radiant intensity: 'iso' P/(4 pi), 'hood' P cos(theta)/pi.
export function refractedDirect(r, z, h, c, pattern = 'iso') {
  const n = N_WATER;
  const rOf = (ti) => {
    const st = Math.sin(ti) / n;
    return h * Math.tan(ti) + z * st / Math.sqrt(1 - st * st);
  };
  // solve rOf(ti) = r by bisection on [0, pi/2)
  let lo = 0, hi = Math.PI / 2 - 1e-9;
  for (let it = 0; it < 200; it++) {
    const mid = 0.5 * (lo + hi);
    if (rOf(mid) < r) lo = mid; else hi = mid;
  }
  const ti = 0.5 * (lo + hi);
  const st = Math.sin(ti) / n, ct = Math.sqrt(1 - st * st);
  const eps = 1e-6;
  const drdt = (rOf(ti + eps) - rOf(Math.max(0, ti - eps))) / (ti + eps - Math.max(0, ti - eps));
  const I = pattern === 'hood' ? Math.cos(ti) / Math.PI : 1 / (4 * Math.PI);
  const T = 1 - fresnel(Math.cos(ti), 1, n);
  const L = z / ct;
  if (r < 1e-9) {
    // on axis: r ~ (h + z/n) * ti
    const m = h + z / n;
    return I * T * Math.exp(-c * L) / (m * m);
  }
  return I * T * Math.exp(-c * L) * Math.sin(ti) / (r * drdt * ct);
}
