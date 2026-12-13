import test from 'node:test';
import assert from 'node:assert/strict';
import { LightModel, evaluate, topSlice, sampleKernel, ringLayout } from '../js/field.js';
import { optics, kernelFile } from './helpers.mjs';

const model = new LightModel(optics);
model.addKernelFile('3C', kernelFile('3C'));

const one = (x, y, watt = 100) => ({ x, y, model: 'led-putih', watt, mount: 'u2-hood' });

test('the field of two lamps is the sum of their fields', () => {
  const base = { water: '3C', net: { size: 12, depth: 15 }, range: { min: 10, max: 200 }, extent: 10 };
  const a = topSlice(model, { ...base, lamps: [one(-3, 0)] }, 4, 40);
  const b = topSlice(model, { ...base, lamps: [one(3, 1)] }, 4, 40);
  const ab = topSlice(model, { ...base, lamps: [one(-3, 0), one(3, 1)] }, 4, 40);
  for (let i = 0; i < ab.length; i += 37) assert.ok(Math.abs(ab[i] - (a[i] + b[i])) <= 1e-4 * ab[i]);
});

test('lux scales linearly with lamp watts', () => {
  const k1 = model.lampLux('3C', 'led-putih', 100, 'u2-hood');
  const k2 = model.lampLux('3C', 'led-putih', 300, 'u2-hood');
  for (const i of [5, 500, 3000]) assert.ok(Math.abs(k2[i] / k1[i] - 3) < 1e-5);
});

test('a 100 W white LED 2 m above water gives plausible lux below it', () => {
  // Free-space estimate at 1 m depth: 11000 lm, hood intensity 11000/pi cd at ~2.75 m -> ~ 460 lx
  // plane illuminance; scalar illuminance with scattering is the same order.
  const k = model.lampLux('3C', 'led-putih', 100, 'u2-hood');
  const e1 = sampleKernel(k, 0, 1);
  assert.ok(e1 > 150 && e1 < 1500, `lux at 1 m: ${e1}`);
});

test('volumes add up to the net volume and more watts light more water', () => {
  const cfg = (w) => ({ water: '3C', lamps: ringLayout(4, 3).map(([x, y]) => one(x, y, w)), net: { size: 12, depth: 15 }, range: { min: 10, max: 200 }, extent: 20, step: 1 });
  const r = evaluate(model, cfg(50));
  assert.ok(Math.abs(r.vIn + r.vBrightIn + r.vDarkIn - r.netVol) < 1e-6);
  const r2 = evaluate(model, cfg(100));
  assert.ok(r2.deepest >= r.deepest);
  assert.equal(r2.watt, 400);
});
