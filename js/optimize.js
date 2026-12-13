// Search for the cheapest lamp setup that still lights the water over the net.
//
// Method: the cross-entropy method (Rubinstein 1999; de Boer et al. 2005),
// a stochastic optimiser that keeps a probability distribution over setups,
// samples a population, keeps the best fraction (the elite) and moves the
// distribution toward it. It handles the mixed choices here (lamp type,
// count, wattage, mounting: categorical; spread: continuous) without
// gradients, and every evaluation is a full light-field computation.
//
// Goal: the smallest total electrical power whose "good" volume over the net
// (lux inside the chosen range) is at least the target and whose good light
// reaches at least as deep. The depth condition matters: the good layer of an
// exponentially fading light keeps about the same thickness whatever the power,
// so without it a weak lamp would win by lighting only the top of the net.
// Ties go to setups that spill less light outside the net.

import { LAMPS } from './lamps.js';
import { MOUNTS } from './kernels.js';
import { evaluate, ringLayout } from './field.js';
import { makeRng } from './transport.js';

export const WATTS = [10, 20, 30, 50, 80, 100, 150, 200, 300, 400, 500];
export const COUNTS = [1, 2, 3, 4, 5, 6, 8];

function pick(p, u) {
  let c = 0;
  for (let i = 0; i < p.length; i++) { c += p[i]; if (u < c) return i; }
  return p.length - 1;
}

export function setupToConfig(base, s) {
  const pos = ringLayout(COUNTS[s.count], s.spread);
  return {
    ...base,
    lamps: pos.map(([x, y]) => ({ x, y, model: LAMPS[s.model].id, watt: WATTS[s.watt], mount: MOUNTS[s.mount].id })),
  };
}

// target: { vIn (m^3), deepest (m) } or a plain volume
export function normTarget(target) {
  return typeof target === 'number' ? { vIn: target, deepest: 0 } : { vIn: target.vIn ?? 0, deepest: target.deepest ?? 0 };
}
export function meets(r, target) {
  const t = normTarget(target);
  return r.vIn >= t.vIn && r.deepest >= t.deepest;
}
export function score(r, target) {
  const t = normTarget(target);
  const short = t.vIn > 0 ? Math.max(0, t.vIn - r.vIn) / t.vIn : 0;
  const shallow = t.deepest > 0 ? Math.max(0, t.deepest - r.deepest) / t.deepest : 0;
  return r.watt * (1 + 0.15 * (1 - r.focus)) + 20000 * (short + shallow);
}

/**
 * base: config without lamps (water, net, range, extent, step, zmax)
 * target: { vIn, deepest } that the setup must reach (or a plain vIn in m^3)
 * opts: { iters, pop, elite, seed, models (allowed lamp indexes), mounts (allowed mount indexes), onProgress }
 */
export function crossEntropySearch(model, base, target, opts = {}) {
  const iters = opts.iters ?? 25, pop = opts.pop ?? 60, nEl = opts.elite ?? 10;
  const alpha = 0.7;
  const rand = makeRng(opts.seed ?? 7);
  const allowM = opts.models ?? LAMPS.map((_, i) => i);
  const allowMt = opts.mounts ?? MOUNTS.map((_, i) => i);
  const uni = (n, allow) => Array.from({ length: n }, (_, i) => (allow.includes(i) ? 1 / allow.length : 0));
  let pModel = uni(LAMPS.length, allowM);
  let pMount = uni(MOUNTS.length, allowMt);
  let pCount = uni(COUNTS.length, COUNTS.map((_, i) => i));
  let pWatt = uni(WATTS.length, WATTS.map((_, i) => i));
  const half = base.net.size / 2;
  let mu = half * 0.6, sigma = half * 0.5;
  let best = null;
  const seen = new Map();
  const evalSetup = (s) => {
    if (COUNTS[s.count] === 1) s.spread = 0; // one lamp sits in the middle whatever the spread
    const key = `${s.model},${s.count},${s.watt},${s.mount},${s.spread.toFixed(1)}`;
    if (seen.has(key)) return seen.get(key);
    const r = evaluate(model, setupToConfig(base, s));
    const out = { s, r, score: score(r, target) };
    seen.set(key, out);
    return out;
  };
  const history = [];
  for (let it = 0; it < iters; it++) {
    const popu = [];
    for (let j = 0; j < pop; j++) {
      // Box-Muller for the spread
      const g = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
      const s = {
        model: pick(pModel, rand()), count: pick(pCount, rand()), watt: pick(pWatt, rand()),
        mount: pick(pMount, rand()), spread: Math.max(0, Math.min(half * 1.2, mu + sigma * g)),
      };
      s.spread = Math.round(s.spread * 2) / 2;
      popu.push(evalSetup(s));
    }
    if (best) popu.push(best);
    popu.sort((p, q) => p.score - q.score);
    const el = popu.slice(0, nEl);
    if (!best || el[0].score < best.score) best = el[0];
    const freq = (n, f) => {
      const c = new Array(n).fill(0);
      for (const e of el) c[f(e.s)] += 1 / el.length;
      return c;
    };
    const mix = (p, c) => p.map((v, i) => alpha * c[i] + (1 - alpha) * v);
    pModel = mix(pModel, freq(LAMPS.length, (s) => s.model));
    pMount = mix(pMount, freq(MOUNTS.length, (s) => s.mount));
    pCount = mix(pCount, freq(COUNTS.length, (s) => s.count));
    pWatt = mix(pWatt, freq(WATTS.length, (s) => s.watt));
    const m = el.reduce((a, e) => a + e.s.spread, 0) / el.length;
    const v = el.reduce((a, e) => a + (e.s.spread - m) ** 2, 0) / el.length;
    mu = alpha * m + (1 - alpha) * mu;
    sigma = Math.max(0.25, alpha * Math.sqrt(v) + (1 - alpha) * sigma);
    history.push({ it, bestScore: best.score, bestWatt: best.r.watt, bestVIn: best.r.vIn, evals: seen.size });
    if (opts.onProgress) opts.onProgress({ it: it + 1, iters, best, evals: seen.size });
  }
  // best qualifying setup per (lamp, count, watt, mount): the list shows real alternatives
  const byKind = new Map();
  for (const e of seen.values()) {
    if (!meets(e.r, target)) continue;
    const k = `${e.s.model},${e.s.count},${e.s.watt},${e.s.mount}`;
    const cur = byKind.get(k);
    if (!cur || e.score < cur.score) byKind.set(k, e);
  }
  const top = [...byKind.values()].sort((p, q) => p.score - q.score);
  return { best, top: top.slice(0, 5), history, evals: seen.size };
}
