import test from 'node:test';
import assert from 'node:assert/strict';
import { LAMPS, lampBands, vlambda1nm } from '../js/lamps.js';
import { optics } from './helpers.mjs';

const V = vlambda1nm(optics);

test('lamps rated by efficacy give efficacy x watt lumens', () => {
  for (const l of LAMPS.filter((x) => x.efficacy)) {
    const r = lampBands(l, 100, optics, V);
    assert.ok(Math.abs(r.lumens - l.efficacy * 100) < 1e-6, l.id);
  }
});

test('band powers never exceed the optical power and scale with watts', () => {
  for (const l of LAMPS) {
    const a = lampBands(l, 50, optics, V), b = lampBands(l, 200, optics, V);
    const sa = a.P.reduce((s, v) => s + v, 0), sb = b.P.reduce((s, v) => s + v, 0);
    assert.ok(sa <= a.opticalW * 1.000001 && sa > 0.3 * a.opticalW, l.id);
    assert.ok(Math.abs(sb / sa - 4) < 1e-9, l.id);
    assert.ok(a.L.every((x) => x >= 0 && x <= 683), l.id);
  }
});

test('a blue LED puts most of its light in the blue bands', () => {
  const r = lampBands('led-biru', 100, optics, V);
  const c = optics.bands.centers_nm;
  const blue = r.P.filter((_, i) => c[i] < 500).reduce((s, v) => s + v, 0);
  assert.ok(blue / r.P.reduce((s, v) => s + v, 0) > 0.8);
});
