import test from 'node:test';
import assert from 'node:assert/strict';
import { LightModel, evaluate, ringLayout } from '../js/field.js';
import { crossEntropySearch } from '../js/optimize.js';
import { optics, kernelFile } from './helpers.mjs';

const model = new LightModel(optics);
model.addKernelFile('3C', kernelFile('3C'));

test('the search finds a setup with no more watts that lights at least as much water as deep', () => {
  const base = { water: '3C', net: { size: 12, depth: 15 }, range: { min: 10, max: 200 }, extent: 20, step: 1, zmax: 30 };
  const current = { ...base, lamps: ringLayout(4, 3).map(([x, y]) => ({ x, y, model: 'halogen', watt: 300, mount: 'u3-bare' })) };
  const r0 = evaluate(model, current);
  const out = crossEntropySearch(model, base, { vIn: r0.vIn, deepest: r0.deepest }, { iters: 12, pop: 40, seed: 3 });
  assert.ok(out.top.length > 0);
  const best = out.top[0].r;
  assert.ok(best.vIn >= r0.vIn);
  assert.ok(best.deepest >= r0.deepest);
  assert.ok(best.watt < r0.watt, `${best.watt} W vs ${r0.watt} W`);
});

test('the search is reproducible for a fixed seed', () => {
  const base = { water: '3C', net: { size: 10, depth: 12 }, range: { min: 10, max: 200 }, extent: 15, step: 1, zmax: 20 };
  const a = crossEntropySearch(model, base, 300, { iters: 5, pop: 20, seed: 4 });
  const b = crossEntropySearch(model, base, 300, { iters: 5, pop: 20, seed: 4 });
  assert.deepEqual(a.best.s, b.best.s);
});
