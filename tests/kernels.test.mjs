import test from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode, kernelSize, MOUNTS, KERNEL_GRID } from '../js/kernels.js';
import { kernelFile, optics } from './helpers.mjs';

test('log encoding keeps values to 0.1 percent and keeps zeros', () => {
  const v = new Float64Array([0, 1e-13, 3.3e-9, 0.0042, 1.7, 55]);
  const back = decode(encode(v));
  assert.equal(back[0], 0);
  for (let i = 1; i < v.length; i++) assert.ok(Math.abs(back[i] - v[i]) / v[i] < 1e-3, `${v[i]} -> ${back[i]}`);
});

test('kernel files have one block per mount and fall off with depth', () => {
  const nb = optics.bands.centers_nm.length;
  for (const t of optics.types) {
    const u = kernelFile(t);
    assert.ok(u, `missing kernel ${t}`);
    assert.equal(u.length, kernelSize(nb) * MOUNTS.length);
    const k = decode(u);
    // mount u2-hood, axis cell, green band: monotonic decrease from 2 m to 25 m
    const mi = MOUNTS.findIndex((m) => m.id === 'u2-hood');
    const band = optics.bands.centers_nm.indexOf(510);
    const val = (zi) => k[mi * kernelSize(nb) + (zi * KERNEL_GRID.nr + 0) * nb + band];
    let prev = Infinity;
    for (let zi = 4; zi < 50; zi += 4) {
      assert.ok(val(zi) < prev, `${t} z cell ${zi}`);
      prev = val(zi);
    }
  }
});

test('clearer water carries light deeper', () => {
  const nb = optics.bands.centers_nm.length;
  const mi = MOUNTS.findIndex((m) => m.id === 'u2-hood');
  const band = optics.bands.centers_nm.indexOf(490);
  const deep = (t) => decode(kernelFile(t))[mi * kernelSize(nb) + (40 * KERNEL_GRID.nr) * nb + band];
  assert.ok(deep('IB') > deep('III'));
  assert.ok(deep('III') > deep('3C'));
  assert.ok(deep('3C') > deep('5C'));
});
