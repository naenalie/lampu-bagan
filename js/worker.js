import { LightModel, evaluate } from './field.js';
import { crossEntropySearch } from './optimize.js';

let model = null;

self.onmessage = async ({ data }) => {
  if (data.cmd !== 'search') return;
  try {
    const t0 = performance.now();
    if (!model) {
      const optics = await (await fetch(new URL('../data/optics.json?v=2', import.meta.url))).json();
      model = new LightModel(optics);
    }
    const type = data.base.water;
    if (!model.kernels[type]) {
      const buf = await (await fetch(new URL(`../data/kernels/${type}.bin?v=2`, import.meta.url))).arrayBuffer();
      model.addKernelFile(type, new Uint16Array(buf));
    }
    const baseline = evaluate(model, data.current);
    const out = crossEntropySearch(model, data.base, { vIn: baseline.vIn, deepest: baseline.deepest }, {
      models: data.models, mounts: data.mounts,
      onProgress: (p) => self.postMessage({ type: 'progress', it: p.it, iters: p.iters, evals: p.evals, bestWatt: p.best.r.watt }),
    });
    self.postMessage({
      type: 'done', baseline, evals: out.evals, seconds: (performance.now() - t0) / 1000,
      top: out.top.map((e) => ({ s: e.s, r: e.r })),
    });
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e.message || e) });
  }
};
