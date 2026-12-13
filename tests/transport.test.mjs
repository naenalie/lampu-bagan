import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateLamp, at, beerLambertPoint, refractedDirect, fresnel, sampleHG, makeRng, N_WATER } from '../js/transport.js';
import { relErr } from './helpers.mjs';

// Average of a function over a cylindrical cell (annulus x depth slab), by quadrature.
function cellAverage(f, r0, r1, z0, z1, n = 24) {
  let s = 0, wsum = 0;
  for (let i = 0; i < n; i++) {
    const r = r0 + ((i + 0.5) * (r1 - r0)) / n;
    for (let j = 0; j < n; j++) {
      const z = z0 + ((j + 0.5) * (z1 - z0)) / n;
      s += f(r, z) * r;
      wsum += r;
    }
  }
  return s / wsum;
}

test('Fresnel reflectance at normal incidence, air to sea water', () => {
  const R = fresnel(1, 1, N_WATER);
  assert.ok(Math.abs(R - ((N_WATER - 1) / (N_WATER + 1)) ** 2) < 1e-12);
  assert.equal(fresnel(0.2, N_WATER, 1), 1); // total internal reflection from below
});

test('Henyey-Greenstein sampling has mean cosine g', () => {
  const rand = makeRng(3);
  let s = 0;
  const n = 200000;
  for (let i = 0; i < n; i++) s += sampleHG(0.924, rand());
  assert.ok(Math.abs(s / n - 0.924) < 0.003);
});

test('submerged lamp without scattering matches Beer-Lambert (cell averaged)', () => {
  const c = 0.1, depth = 5;
  const grid = { R: 10, Z: 10, nr: 20, nz: 20, z0: 0 };
  const res = simulateLamp({ a: [c], b: [0], height: -depth, surface: false, photons: 300000, grid, seed: 11 });
  const dr = grid.R / grid.nr, dz = grid.Z / grid.nz;
  const cells = [[4, 2], [8, 10], [12, 4], [6, 16], [16, 16]];
  for (const [ri, zi] of cells) {
    const ref = cellAverage((r, z) => beerLambertPoint(Math.hypot(r, z - depth), c), ri * dr, (ri + 1) * dr, zi * dz, (zi + 1) * dz);
    const got = at(res, ri, zi, 0);
    assert.ok(relErr(got, ref) < 0.04, `cell ${ri},${zi}: ${got} vs ${ref}`);
  }
  // whole map: no bias, small spread (this caught an aliasing bug in the sub-step tally)
  let sum = 0, sq = 0, n = 0;
  for (let zi = 0; zi < grid.nz; zi++)
    for (let ri = 0; ri < grid.nr; ri++) {
      const ref = cellAverage((r, z) => beerLambertPoint(Math.hypot(r, z - depth), c), ri * dr, (ri + 1) * dr, zi * dz, (zi + 1) * dz, 10);
      const e = at(res, ri, zi, 0) / ref - 1;
      sum += e; sq += e * e; n++;
    }
  assert.ok(Math.abs(sum / n) < 0.005, `mean error ${sum / n}`);
  assert.ok(Math.sqrt(sq / n) < 0.03, `rms error ${Math.sqrt(sq / n)}`);
});

test('lamp in air without scattering matches refraction + Fresnel + Beer-Lambert', () => {
  const c = 0.15, h = 2;
  const grid = { R: 10, Z: 10, nr: 20, nz: 20, z0: 0 };
  const res = simulateLamp({ a: [c], b: [0], height: h, pattern: 'iso', photons: 300000, grid, seed: 5 });
  const dr = 0.5, dz = 0.5;
  for (const [ri, zi] of [[1, 2], [4, 6], [8, 10], [12, 14], [6, 18]]) {
    const ref = cellAverage((r, z) => refractedDirect(r, z, h, c, 'iso'), ri * dr, (ri + 1) * dr, zi * dz, (zi + 1) * dz, 12);
    const got = at(res, ri, zi, 0);
    assert.ok(relErr(got, ref) < 0.05, `cell ${ri},${zi}: ${got} vs ${ref}`);
  }
});

test('energy is conserved: absorbed power equals emitted power', () => {
  const a = [1.0, 0.6], b = [2.0, 1.0];
  const grid = { R: 9, Z: 18, nr: 45, nz: 90, z0: 0 };
  const res = simulateLamp({ a, b, height: -9, surface: false, photons: 40000, grid, seed: 2 });
  const { nr, nz } = grid, dr = grid.R / nr, dz = grid.Z / nz;
  for (let i = 0; i < 2; i++) {
    let absorbed = 0;
    for (let zi = 0; zi < nz; zi++)
      for (let ri = 0; ri < nr; ri++)
        absorbed += a[i] * at(res, ri, zi, i) * Math.PI * dr * dr * (2 * ri + 1) * dz;
    assert.ok(Math.abs(absorbed - 1) < 0.02, `band ${i}: absorbed ${absorbed}`);
  }
});

test('shared paths with likelihood weights give the same field as a separate run', () => {
  const grid = { R: 10, Z: 10, nr: 10, nz: 10, z0: 0 };
  const shared = simulateLamp({ a: [0.05, 0.3, 0.6], b: [0.2, 0.6, 1.2], height: 2, photons: 150000, grid, seed: 9 });
  const alone = simulateLamp({ a: [0.05], b: [0.2], height: 2, photons: 150000, grid, seed: 21 });
  // compare depth profiles summed over r (less noise than single cells)
  for (const zi of [1, 4, 8]) {
    let s = 0, t = 0;
    for (let ri = 0; ri < 6; ri++) { s += at(shared, ri, zi, 0); t += at(alone, ri, zi, 0); }
    assert.ok(relErr(s, t) < 0.04, `depth cell ${zi}: ${s} vs ${t}`);
  }
});
