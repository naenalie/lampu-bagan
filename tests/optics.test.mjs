import test from 'node:test';
import assert from 'node:assert/strict';
import { optics, relErr } from './helpers.mjs';

// Values printed in Williamson & Hollins (2022), Table 7 (IB, II, III, 1C, 3C, 5C).
const TABLE7 = {
  a: {
    400: [0.0448, 0.0745, 0.13, 0.186, 0.236, 0.469],
    500: [0.0398, 0.0529, 0.0835, 0.104, 0.144, 0.199],
    600: [0.227, 0.231, 0.241, 0.248, 0.268, 0.285],
    700: [0.573, 0.575, 0.581, 0.585, 0.598, 0.614],
  },
  b: {
    400: [0.144, 0.209, 0.324, 0.474, 0.713, 1.32],
    500: [0.128, 0.185, 0.297, 0.44, 0.664, 1.23],
    600: [0.118, 0.17, 0.278, 0.416, 0.627, 1.16],
    700: [0.111, 0.159, 0.264, 0.396, 0.599, 1.11],
  },
};
const TYPES = ['IB', 'II', 'III', '1C', '3C', '5C'];

test('IOP table read from the spreadsheet matches the printed table', () => {
  for (const coef of ['a', 'b'])
    for (const [wl, row] of Object.entries(TABLE7[coef]))
      TYPES.forEach((t, i) => {
        const got = optics.check_points[coef][t][wl];
        assert.ok(relErr(got, row[i]) < 0.005, `${coef} ${t} ${wl}: ${got} vs ${row[i]}`);
      });
});

test('15 bands of 20 nm from 400 to 700 nm, all coefficients positive', () => {
  assert.equal(optics.bands.centers_nm.length, 15);
  for (const t of TYPES) {
    assert.equal(optics.a[t].length, 15);
    assert.ok(optics.a[t].every((v) => v > 0) && optics.b[t].every((v) => v > 0));
  }
});

test('water types get murkier from IB to 5C (scattering at 500 nm)', () => {
  const i = optics.bands.centers_nm.indexOf(510);
  for (let k = 1; k < TYPES.length; k++) assert.ok(optics.b[TYPES[k]][i] > optics.b[TYPES[k - 1]][i]);
});

test('V(lambda) peaks near 555 nm with value 1', () => {
  const { start_nm, step_nm, values } = optics.vlambda_5nm;
  const m = values.indexOf(Math.max(...values));
  assert.equal(start_nm + m * step_nm, 555);
  assert.ok(Math.abs(values[m] - 1) < 1e-3);
});
