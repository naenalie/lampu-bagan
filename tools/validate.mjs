// Runs the physics checks and the power-saving benchmark, writes docs/validation.json.
// Usage: node tools/validate.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { simulateLamp, at, beerLambertPoint, refractedDirect } from '../js/transport.js';
import { encode, decode } from '../js/kernels.js';
import { LightModel, evaluate, ringLayout } from '../js/field.js';
import { crossEntropySearch } from '../js/optimize.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const optics = JSON.parse(readFileSync(join(ROOT, 'data/optics.json'), 'utf8'));
const meta = JSON.parse(readFileSync(join(ROOT, 'data/kernels/meta.json'), 'utf8'));
const id1 = (x) => x.toFixed(1).replace('.', ',');
const pct = (x) => Math.round(x * 1000) / 10;
const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

function cellAverage(f, r0, r1, z0, z1, n = 10) {
  let s = 0, w = 0;
  for (let i = 0; i < n; i++) {
    const r = r0 + ((i + 0.5) * (r1 - r0)) / n;
    for (let j = 0; j < n; j++) { const z = z0 + ((j + 0.5) * (z1 - z0)) / n; s += f(r, z) * r; w += r; }
  }
  return s / w;
}
function mapError(res, f) {
  const { nr, nz, R, Z } = res.grid, dr = R / nr, dz = Z / nz;
  const errs = [];
  for (let zi = 0; zi < nz; zi++)
    for (let ri = 0; ri < nr; ri++) {
      const ref = cellAverage(f, ri * dr, (ri + 1) * dr, zi * dz, (zi + 1) * dz);
      if (ref > 0) errs.push(at(res, ri, zi, 0) / ref - 1);
    }
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  const rms = Math.sqrt(errs.reduce((a, b) => a + b * b, 0) / errs.length);
  return { mean, rms, cells: errs.length };
}

const checks = [];
const grid = { R: 10, Z: 10, nr: 20, nz: 20, z0: 0 };

// 1. Beer-Lambert, submerged lamp, no scattering
{
  const res = simulateLamp({ a: [0.1], b: [0], height: -5, surface: false, photons: 400000, grid, seed: 1 });
  const e = mapError(res, (r, z) => beerLambertPoint(Math.hypot(r, z - 5), 0.1));
  checks.push({ id: 'beer-lambert', name: 'Submerged lamp, no scattering, vs Beer-Lambert (400 cells)', mean_pct: pct(e.mean), rms_pct: pct(e.rms),
    name_id: 'Lampu celup tanpa hamburan vs rumus Beer-Lambert (400 sel)', result_id: `rata-rata ${id1(e.mean * 100)}%, sebaran ${id1(e.rms * 100)}%` });
}
// 2. lamp in air, refraction + Fresnel
{
  const res = simulateLamp({ a: [0.15], b: [0], height: 2, photons: 400000, grid, seed: 2 });
  const e = mapError(res, (r, z) => refractedDirect(r, z, 2, 0.15, 'iso'));
  checks.push({ id: 'refraction', name: 'Lamp 2 m above water, no scattering, vs Snell + Fresnel + Beer-Lambert', mean_pct: pct(e.mean), rms_pct: pct(e.rms),
    name_id: 'Lampu 2 m di atas air tanpa hamburan vs Snell + Fresnel + Beer-Lambert', result_id: `rata-rata ${id1(e.mean * 100)}%, sebaran ${id1(e.rms * 100)}%` });
}
// 3. energy conservation
{
  const g2 = { R: 9, Z: 18, nr: 45, nz: 90, z0: 0 };
  const a = [1.0], b = [2.0];
  const res = simulateLamp({ a, b, height: -9, surface: false, photons: 80000, grid: g2, seed: 3 });
  let abs = 0;
  for (let zi = 0; zi < g2.nz; zi++) for (let ri = 0; ri < g2.nr; ri++)
    abs += a[0] * at(res, ri, zi, 0) * Math.PI * (g2.R / g2.nr) ** 2 * (2 * ri + 1) * (g2.Z / g2.nz);
  checks.push({ id: 'energy', name: 'Absorbed / emitted power in a closed volume (a=1, b=2)', value: Math.round(abs * 10000) / 10000,
    name_id: 'Energi terserap dibagi energi dipancarkan (harus 1)', result_id: abs.toFixed(4).replace('.', ',') });
}
// 4. kernel storage precision
{
  const v = Float64Array.from({ length: 5000 }, (_, i) => 10 ** (-12 + (13 * i) / 5000));
  const d = decode(encode(v));
  let mx = 0;
  for (let i = 0; i < v.length; i++) mx = Math.max(mx, Math.abs(d[i] / v[i] - 1));
  checks.push({ id: 'encoding', name: 'Largest error of 16-bit log storage', max_pct: pct(mx),
    name_id: 'Galat terbesar penyimpanan 16 bit', result_id: `${(mx * 100).toFixed(3).replace('.', ',')}%` });
}

// 5. Kd vs Jerlov (1976), sunlight-like plane wave at normal incidence
const kd = [];
for (const t of optics.types) {
  const res = simulateLamp({ a: optics.a[t], b: optics.b[t], planeWave: true, planes: [1, 10], photons: 60000, seed: 40, grid: { R: 1, Z: 1, nr: 1, nz: 1, z0: 0 } });
  const nb = optics.a[t].length;
  const bands = [], errs = [];
  for (let i = 0; i < nb; i++) {
    const k = Math.log(res.ed[i] / res.ed[nb + i]) / 9;
    const ref = optics.kd_jerlov1976[t][i];
    bands.push({ nm: optics.bands.centers_nm[i], mc: Math.round(k * 10000) / 10000, jerlov: ref });
    errs.push(Math.abs(k / ref - 1));
  }
  kd.push({ type: t, median_abs_pct: pct(median(errs)), max_abs_pct: pct(Math.max(...errs)), bands });
}

// 6. power-saving benchmark
const model = new LightModel(optics);
for (const t of optics.types) {
  const buf = readFileSync(join(ROOT, 'data/kernels', `${t}.bin`));
  model.addKernelFile(t, new Uint16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2));
}
const SCEN = [
  { id: 'halogen-3c', water: '3C', n: 4, ring: 3, model: 'halogen', watt: 300, mount: 'u3-bare', note_id: '4 halogen 300 W, 3 m, tanpa tudung, pesisir sedang' },
  { id: 'mh-3c', water: '3C', n: 8, ring: 4, model: 'metal-halida', watt: 150, mount: 'u2-bare', note_id: '8 metal halida 150 W, 2 m, tanpa tudung, pesisir sedang' },
  { id: 'merkuri-1c', water: '1C', n: 6, ring: 4, model: 'merkuri', watt: 200, mount: 'u2-bare', note_id: '6 merkuri 200 W, 2 m, tanpa tudung, pesisir jernih' },
  { id: 'led-5c', water: '5C', n: 4, ring: 3, model: 'led-putih', watt: 100, mount: 'u2-hood', note_id: '4 LED putih 100 W, 2 m, pakai tudung, pesisir keruh' },
];
const scenarios = [];
for (const sc of SCEN) {
  const base = { water: sc.water, net: { size: 12, depth: 15 }, range: { min: 10, max: 200 }, extent: 25, step: 1, zmax: 30 };
  const current = { ...base, lamps: ringLayout(sc.n, sc.ring).map(([x, y]) => ({ x, y, model: sc.model, watt: sc.watt, mount: sc.mount })) };
  const r0 = evaluate(model, current);
  const t0 = performance.now();
  const out = crossEntropySearch(model, base, { vIn: r0.vIn, deepest: r0.deepest }, {});
  const sec = (performance.now() - t0) / 1000;
  const b = out.top[0];
  scenarios.push({
    id: sc.id, note_id: sc.note_id, water: sc.water,
    before: { watt: r0.watt, vIn: r0.vIn, vOut: r0.vOut, deepest: r0.deepest, focus: Math.round(r0.focus * 1000) / 1000 },
    after: b ? { watt: b.r.watt, vIn: b.r.vIn, vOut: b.r.vOut, deepest: b.r.deepest, focus: Math.round(b.r.focus * 1000) / 1000, setup: b.s } : null,
    saving_pct: b ? pct(1 - b.r.watt / r0.watt) : 0,
    evals: out.evals, seconds: Math.round(sec * 10) / 10,
  });
  console.log(sc.id, r0.watt, '->', b && b.r.watt, 'W', r0.vIn, b && b.r.vIn, r0.deepest, b && b.r.deepest, b && JSON.stringify(b.s), out.evals, 'evals', sec.toFixed(1), 's');
}

// 7. speed of one full evaluation in the page (0.5 m grid, 4 lamps)
const cfg = { water: '3C', net: { size: 12, depth: 15 }, range: { min: 10, max: 200 }, extent: 25, step: 0.5, zmax: 30,
  lamps: ringLayout(4, 3).map(([x, y]) => ({ x, y, model: 'led-putih', watt: 100, mount: 'u2-hood' })) };
evaluate(model, cfg);
let t0 = performance.now();
for (let i = 0; i < 5; i++) evaluate(model, cfg);
const evalMs = (performance.now() - t0) / 5;

const out = {
  generated: new Date().toISOString().slice(0, 10),
  node: process.version,
  kernels: meta,
  checks, kd, scenarios,
  timing: { evaluate_ms_4_lamps_0_5m: Math.round(evalMs) },
};
writeFileSync(join(ROOT, 'docs/validation.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ checks: checks.map((c) => [c.id, c.result_id]), kd: kd.map((k) => [k.type, k.median_abs_pct, k.max_abs_pct]), evalMs }, null, 0));
