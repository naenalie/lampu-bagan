// Precompute the lamp kernels for every water type and mounting.
// Usage: node tools/build_kernels.mjs [photons=300000] [types=IB,II,III,1C,3C,5C]
// Writes data/kernels/<type>.bin and data/kernels/meta.json.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulateLamp } from '../js/transport.js';
import { MOUNTS, KERNEL_GRID, encode, kernelSize } from '../js/kernels.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

if (isMainThread) {
  const photons = Number(process.argv[2] || 300000);
  const optics = JSON.parse(fs.readFileSync(path.join(root, 'data/optics.json'), 'utf8'));
  const types = (process.argv[3] || optics.types.join(',')).split(',');
  const nb = optics.bands.centers_nm.length;
  const jobs = [];
  for (const t of types) MOUNTS.forEach((m, mi) => jobs.push({ t, mi }));
  const results = {};
  const workers = Math.min(os.cpus().length, jobs.length);
  const t0 = Date.now();
  let next = 0, done = 0;
  await new Promise((resolve, reject) => {
    for (let w = 0; w < workers; w++) {
      const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { optics, photons } });
      const feed = () => {
        if (next >= jobs.length) { wk.terminate(); return; }
        wk.postMessage(jobs[next++]);
      };
      wk.on('message', (m) => {
        results[`${m.t}/${m.mi}`] = m.enc;
        done++;
        process.stderr.write(`\r${done}/${jobs.length} kernels, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
        if (done === jobs.length) resolve();
        feed();
      });
      wk.on('error', reject);
      feed();
    }
  });
  process.stderr.write('\n');
  fs.mkdirSync(path.join(root, 'data/kernels'), { recursive: true });
  const size = kernelSize(nb);
  for (const t of types) {
    const all = new Uint16Array(size * MOUNTS.length);
    MOUNTS.forEach((m, mi) => all.set(results[`${t}/${mi}`], mi * size));
    fs.writeFileSync(path.join(root, `data/kernels/${t}.bin`), Buffer.from(all.buffer));
  }
  const meta = {
    grid: KERNEL_GRID, bands: nb, mounts: MOUNTS.map((m) => m.id), photons, g: 0.924,
    built: new Date().toISOString().slice(0, 10), seconds: Math.round((Date.now() - t0) / 1000),
  };
  fs.writeFileSync(path.join(root, 'data/kernels/meta.json'), JSON.stringify(meta, null, 1));
  console.log(JSON.stringify(meta));
} else {
  const { optics, photons } = workerData;
  parentPort.on('message', ({ t, mi }) => {
    const m = MOUNTS[mi];
    const seed = 1000 + optics.types.indexOf(t) * 31 + mi;
    const res = simulateLamp({
      a: optics.a[t], b: optics.b[t], height: m.height, pattern: m.pattern,
      photons, grid: KERNEL_GRID, seed,
    });
    const enc = encode(res.phi);
    parentPort.postMessage({ t, mi, enc }, [enc.buffer]);
  });
}
