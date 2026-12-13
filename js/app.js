import { LightModel, evaluate, topSlice, sideSlice, ringLayout } from './field.js';
import { LAMPS, lampById } from './lamps.js';
import { MOUNTS, KERNEL_GRID } from './kernels.js';
import { WATTS, COUNTS } from './optimize.js';

const WATER = {
  IB: 'Laut lepas sangat jernih (tipe IB)',
  II: 'Laut lepas jernih (tipe II)',
  III: 'Laut lepas agak keruh (tipe III)',
  '1C': 'Pesisir jernih (tipe 1C)',
  '3C': 'Pesisir sedang (tipe 3C)',
  '5C': 'Pesisir keruh (tipe 5C)',
};
const WATER_HINT = {
  IB: 'Air biru jernih, cahaya masuk paling dalam.',
  II: 'Air biru, sedikit plankton.',
  III: 'Air biru kehijauan, plankton lebih banyak.',
  '1C': 'Pesisir yang cukup jernih.',
  '3C': 'Pesisir biasa: hijau, banyak partikel. Kebanyakan bagan apung ada di perairan seperti ini.',
  '5C': 'Pesisir keruh dekat muara atau setelah hujan.',
};

const VIEW = 20; // half width of the plan view (m)
const LOG_LO = -1, LOG_HI = 4; // colour scale 0.1 to 10 000 lux
const RAMP = ['#071019', '#0d2533', '#16404f', '#235f66', '#3f7f72', '#71a07a', '#b3c487', '#e6dfa3', '#fbf6dc'];

const $ = (id) => document.getElementById(id);
const fmt = (v, d = 0) => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

const state = {
  water: '3C',
  lamps: ringLayout(4, 3).map(([x, y]) => ({ x, y, model: 'led-putih', watt: 100, mount: 'u2-hood' })),
  net: { size: 12, depth: 15 },
  range: { min: 10, max: 200 },
  hours: 10,
  fuel: 0.4,
  depth: 5,
};
let saved = null;
let optics, model;
const kernelCache = {};

function cfg(extra = {}) {
  return { water: state.water, lamps: state.lamps, net: state.net, range: state.range, extent: 25, step: 0.5, zmax: 30, ...extra };
}

async function loadKernel(type) {
  if (kernelCache[type]) return;
  $('status').textContent = 'Memuat data perairan ' + type + '…';
  const buf = await (await fetch(`data/kernels/${type}.bin?v=2`)).arrayBuffer();
  model.addKernelFile(type, new Uint16Array(buf));
  kernelCache[type] = true;
}

// ---------- colour ----------
const rampRGB = RAMP.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
function colour(lux) {
  if (!(lux > 0)) return rampRGB[0];
  let t = (Math.log10(lux) - LOG_LO) / (LOG_HI - LOG_LO);
  t = Math.max(0, Math.min(0.9999, t));
  const f = t * (rampRGB.length - 1), i = Math.floor(f), u = f - i;
  const a = rampRGB[i], b = rampRGB[i + 1];
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

function paint(canvas, data, nx, ny) {
  const off = document.createElement('canvas');
  off.width = nx; off.height = ny;
  const ctx = off.getContext('2d');
  const img = ctx.createImageData(nx, ny);
  const { min, max } = state.range;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v = data[j * nx + i];
      let c = colour(v);
      // contour of the wanted range: pixel where a neighbour is on the other side
      const r = i + 1 < nx ? data[j * nx + i + 1] : v;
      const d = j + 1 < ny ? data[(j + 1) * nx + i] : v;
      const cross = (t) => (v >= t) !== (r >= t) || (v >= t) !== (d >= t);
      if (cross(min) || cross(max)) c = [217, 165, 33];
      const p = (j * nx + i) * 4;
      img.data[p] = c[0]; img.data[p + 1] = c[1]; img.data[p + 2] = c[2]; img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = true;
  g.drawImage(off, 0, 0, canvas.width, canvas.height);
}

function drawTop() {
  const c = $('top'), g = c.getContext('2d');
  const n = 280;
  const data = topSlice(model, cfg({ extent: VIEW }), state.depth, n);
  paint(c, data, n, n);
  const s = c.width / (2 * VIEW);
  const px = (x) => (x + VIEW) * s, py = (y) => (y + VIEW) * s;
  // metre grid every 5 m
  g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 1;
  for (let m = -VIEW + 5; m < VIEW; m += 5) {
    g.beginPath(); g.moveTo(px(m), 0); g.lineTo(px(m), c.height); g.stroke();
    g.beginPath(); g.moveTo(0, py(m)); g.lineTo(c.width, py(m)); g.stroke();
  }
  // net
  const h = state.net.size / 2;
  g.strokeStyle = state.depth <= state.net.depth ? '#ffffff' : 'rgba(255,255,255,0.35)';
  g.setLineDash(state.depth <= state.net.depth ? [] : [6, 5]);
  g.lineWidth = 1.5;
  g.strokeRect(px(-h), py(-h), 2 * h * s, 2 * h * s);
  g.setLineDash([]);
  // lamps
  state.lamps.forEach((l, i) => {
    g.beginPath(); g.arc(px(l.x), py(l.y), 9, 0, 2 * Math.PI);
    g.fillStyle = '#f3f0e8'; g.fill();
    g.lineWidth = 2; g.strokeStyle = '#1d2a33'; g.stroke();
    g.fillStyle = '#1d2a33'; g.font = '12px "IBM Plex Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(i + 1), px(l.x), py(l.y) + 0.5);
  });
  // scale bar
  g.fillStyle = 'rgba(255,255,255,0.75)'; g.font = '12px "IBM Plex Mono", monospace'; g.textAlign = 'left';
  g.fillRect(12, c.height - 18, 5 * s, 2);
  g.fillText('5 m', 12, c.height - 28);
}

function drawSide() {
  const c = $('side'), g = c.getContext('2d');
  const nx = 280, nz = 200;
  const data = sideSlice(model, cfg({ extent: VIEW }), 0, nx, nz);
  paint(c, data, nx, nz);
  const sx = c.width / (2 * VIEW), sz = c.height / KERNEL_GRID.Z;
  const h = state.net.size / 2;
  g.strokeStyle = '#ffffff'; g.lineWidth = 1.5;
  g.strokeRect((VIEW - h) * sx, 0, 2 * h * sx, state.net.depth * sz);
  g.strokeStyle = 'rgba(255,255,255,0.5)'; g.setLineDash([3, 4]);
  g.beginPath(); g.moveTo(0, state.depth * sz); g.lineTo(c.width, state.depth * sz); g.stroke();
  g.setLineDash([]);
  g.fillStyle = 'rgba(255,255,255,0.75)'; g.font = '12px "IBM Plex Mono", monospace'; g.textAlign = 'left';
  for (let z = 5; z < KERNEL_GRID.Z; z += 5) g.fillText(z + ' m', 6, z * sz - 3);
  // lamps near the slice
  for (const l of state.lamps) {
    if (Math.abs(l.y) > 1.5) continue;
    g.fillStyle = '#d9a521';
    g.fillRect((l.x + VIEW) * sx - 4, 0, 8, 4);
  }
}

function drawLegend() {
  const ticks = [];
  for (let e = LOG_LO; e <= LOG_HI; e++) ticks.push(`<span>${fmt(10 ** e, e < 0 ? 1 : 0)}</span>`);
  const stops = RAMP.map((c, i) => `${c} ${((i / (RAMP.length - 1)) * 100).toFixed(1)}%`).join(',');
  $('legend').innerHTML = `<div class="bar" style="background:linear-gradient(90deg,${stops})"></div><div class="ticks">${ticks.join('')}</div><div>lux (skala log)</div>`;
}

// ---------- numbers ----------
function summarise(r) {
  const kwh = (r.watt / 1000) * state.hours;
  return { ...r, kwh, liters: kwh * state.fuel };
}

function renderStats(r) {
  const rows = [
    ['Air di atas jaring yang terangnya pas', (x) => `${fmt(x.vIn)} m³`, 'vIn', true],
    ['Bagian dari isi jaring', (x) => `${fmt((100 * x.vIn) / x.netVol)}%`, null],
    ['Terlalu terang di atas jaring', (x) => `${fmt(x.vBrightIn)} m³`, 'vBrightIn'],
    ['Terang pas tapi di luar jaring', (x) => `${fmt(x.vOut)} m³`, 'vOut'],
    ['Terang pas paling dalam', (x) => `${fmt(x.deepest, 1)} m`, 'deepest'],
    ['Daya listrik', (x) => `${fmt(x.watt)} W`, 'watt'],
    ['Air terang pas per 100 W', (x) => `${fmt(x.perHundredW)} m³`, 'perHundredW', true],
    ['Listrik per malam', (x) => `${fmt(x.kwh, 1)} kWh`, 'kwh'],
    ['Perkiraan solar per malam', (x) => `${fmt(x.liters, 1)} L`, 'liters'],
  ];
  const head = saved ? '<thead><tr><th></th><td>Pembanding</td><td>Sekarang</td></tr></thead>' : '';
  $('stats').innerHTML = head + '<tbody>' + rows.map(([label, f, key, k]) => {
    let diff = '';
    if (saved && key && saved[key] !== 0) {
      const p = ((r[key] - saved[key]) / Math.abs(saved[key])) * 100;
      diff = `<span class="diff">${p >= 0 ? '+' : ''}${fmt(p)}%</span>`;
    }
    const a = saved ? `<td>${f(saved)}</td>` : '';
    return `<tr class="${k ? 'key' : ''}"><th>${label}</th>${a}<td>${f(r)}${diff}</td></tr>`;
  }).join('') + '</tbody>';
}

let last = null;
function compute() {
  const t0 = performance.now();
  last = summarise(evaluate(model, cfg()));
  renderStats(last);
  drawTop();
  drawSide();
  $('depthLabel').textContent = fmt(state.depth, 1) + ' m';
  $('status').textContent = `Dihitung dalam ${fmt(performance.now() - t0)} ms di peramban Anda.`;
}
let timer = null;
const schedule = () => { clearTimeout(timer); timer = setTimeout(compute, 60); };

// ---------- lamp list ----------
function lampRow(l, i) {
  const opt = (list, val) => list.map((o) => `<option value="${o.id}" ${o.id === val ? 'selected' : ''}>${o.label}</option>`).join('');
  return `<div class="lamp" data-i="${i}">
    <span class="no">${i + 1}</span>
    <select data-k="model" aria-label="Jenis lampu ${i + 1}">${opt(LAMPS, l.model)}</select>
    <input data-k="watt" type="number" min="1" max="2000" step="1" value="${l.watt}" aria-label="Watt lampu ${i + 1}" title="watt">
    <select data-k="mount" class="mount" aria-label="Cara pasang lampu ${i + 1}">${opt(MOUNTS, l.mount)}</select>
    <span class="pos">x <input data-k="x" type="number" step="0.5" value="${l.x}" aria-label="x lampu ${i + 1}"> y <input data-k="y" type="number" step="0.5" value="${l.y}" aria-label="y lampu ${i + 1}"></span>
    <button type="button" class="del" data-del="${i}" ${state.lamps.length < 2 ? 'disabled' : ''}>Hapus</button>
  </div>`;
}
function renderLamps() {
  $('lampList').innerHTML = state.lamps.map(lampRow).join('');
}
$('lampList').addEventListener('input', (e) => {
  const row = e.target.closest('.lamp'); if (!row) return;
  const l = state.lamps[+row.dataset.i], k = e.target.dataset.k;
  if (!k) return;
  l[k] = k === 'model' || k === 'mount' ? e.target.value : Number(e.target.value) || 0;
  if (k === 'watt') l.watt = Math.max(1, l.watt);
  schedule();
});
$('lampList').addEventListener('click', (e) => {
  const d = e.target.dataset.del;
  if (d === undefined) return;
  state.lamps.splice(+d, 1); renderLamps(); schedule();
});
$('addLamp').addEventListener('click', () => {
  const l = state.lamps[state.lamps.length - 1] || { model: 'led-putih', watt: 100, mount: 'u2-hood' };
  state.lamps.push({ ...l, x: 0, y: 0 }); renderLamps(); schedule();
});
document.querySelector('.presets').addEventListener('click', (e) => {
  const p = e.target.dataset.preset; if (!p) return;
  const tpl = state.lamps[0] || { model: 'led-putih', watt: 100, mount: 'u2-hood' };
  const pos = p === 'one' ? ringLayout(1, 0) : p === 'four' ? ringLayout(4, state.net.size / 4) : ringLayout(8, state.net.size / 3);
  state.lamps = pos.map(([x, y]) => ({ x, y, model: tpl.model, watt: tpl.watt, mount: tpl.mount }));
  renderLamps(); schedule();
});

// drag lamps on the plan view
(function drag() {
  const c = $('top');
  let idx = -1;
  const toM = (ev) => {
    const r = c.getBoundingClientRect();
    return [((ev.clientX - r.left) / r.width) * 2 * VIEW - VIEW, ((ev.clientY - r.top) / r.height) * 2 * VIEW - VIEW];
  };
  c.addEventListener('pointerdown', (ev) => {
    const [x, y] = toM(ev);
    let best = 1.5;
    idx = -1;
    state.lamps.forEach((l, i) => { const d = Math.hypot(l.x - x, l.y - y); if (d < best) { best = d; idx = i; } });
    if (idx >= 0) c.setPointerCapture(ev.pointerId);
  });
  c.addEventListener('pointermove', (ev) => {
    if (idx < 0) return;
    const [x, y] = toM(ev);
    state.lamps[idx].x = Math.round(Math.max(-VIEW, Math.min(VIEW, x)) * 2) / 2;
    state.lamps[idx].y = Math.round(Math.max(-VIEW, Math.min(VIEW, y)) * 2) / 2;
    drawTop();
  });
  const end = () => { if (idx >= 0) { idx = -1; renderLamps(); schedule(); } };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
})();

// ---------- other inputs ----------
function bindNumber(id, set) {
  $(id).addEventListener('input', (e) => { const v = Number(e.target.value); if (v > 0) { set(v); schedule(); } });
}
bindNumber('netSize', (v) => (state.net.size = v));
bindNumber('netDepth', (v) => (state.net.depth = v));
bindNumber('luxMin', (v) => (state.range.min = v));
bindNumber('luxMax', (v) => (state.range.max = v));
bindNumber('hours', (v) => (state.hours = v));
bindNumber('fuel', (v) => (state.fuel = v));
$('depth').addEventListener('input', (e) => { state.depth = Number(e.target.value); $('depthLabel').textContent = fmt(state.depth, 1) + ' m'; drawTop(); drawSide(); });
$('water').addEventListener('change', async (e) => {
  state.water = e.target.value;
  $('waterHint').textContent = WATER_HINT[state.water];
  await loadKernel(state.water);
  compute();
});
$('saveA').addEventListener('click', () => { saved = last; $('clearA').hidden = false; renderStats(last); });
$('clearA').addEventListener('click', () => { saved = null; $('clearA').hidden = true; renderStats(last); });

// ---------- search ----------
function renderAllow() {
  $('allowLamps').innerHTML = LAMPS.map((l, i) => `<label><input type="checkbox" value="${i}" checked> ${l.label}</label>`).join('');
  $('allowMounts').innerHTML = MOUNTS.map((m, i) => `<label><input type="checkbox" value="${i}" checked> ${m.label}</label>`).join('');
}
const checked = (id) => [...$(id).querySelectorAll('input:checked')].map((x) => +x.value);

let worker = null;
$('runSearch').addEventListener('click', () => {
  const models = checked('allowLamps'), mounts = checked('allowMounts');
  if (!models.length || !mounts.length) { $('searchStatus').textContent = 'Pilih paling sedikit satu jenis lampu dan satu cara pasang.'; return; }
  if (worker) worker.terminate();
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const base = { water: state.water, net: { ...state.net }, range: { ...state.range }, extent: 25, step: 1, zmax: 30 };
  const current = { ...base, lamps: state.lamps.map((l) => ({ ...l })) };
  $('runSearch').disabled = true;
  $('searchResult').innerHTML = '';
  $('searchStatus').textContent = 'Memulai…';
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') {
      $('searchStatus').textContent = `Putaran ${data.it} dari ${data.iters}, ${fmt(data.evals)} setelan sudah dicoba. Terbaik sejauh ini ${fmt(data.bestWatt)} W.`;
    } else if (data.type === 'done') {
      $('runSearch').disabled = false;
      $('searchStatus').textContent = `Selesai: ${fmt(data.evals)} setelan dicoba dalam ${fmt(data.seconds, 1)} detik.`;
      renderSearch(data);
    } else if (data.type === 'error') {
      $('runSearch').disabled = false;
      $('searchStatus').textContent = 'Gagal: ' + data.message;
    }
  };
  worker.postMessage({ cmd: 'search', base, current, models, mounts });
});

let found = [];
function describe(s) {
  return {
    lamp: LAMPS[s.model].label,
    count: `${COUNTS[s.count]} × ${WATTS[s.watt]} W`,
    mount: MOUNTS[s.mount].label,
    spread: COUNTS[s.count] === 1 ? 'di tengah' : `${fmt(s.spread, 1)} m dari tengah`,
  };
}
function renderSearch(d) {
  found = d.top;
  if (!found.length) {
    $('searchResult').innerHTML = '<p class="saving">Tidak ada setelan yang lebih hemat dengan pilihan lampu dan cara pasang ini.</p>';
    return;
  }
  const b = d.baseline;
  const best = found[0].r;
  const save = b.watt - best.watt;
  const lines = found.map((e, i) => {
    const t = describe(e.s);
    return `<tr><td>${t.lamp}</td><td class="num">${t.count}</td><td>${t.mount}</td><td>${t.spread}</td><td class="num">${fmt(e.r.watt)} W</td><td class="num">${fmt(e.r.vIn)} m³</td><td class="num">${fmt(e.r.deepest)} m</td><td class="num">${fmt(e.r.focus * 100)}%</td><td><button type="button" class="ghost" data-use="${i}">Pakai</button></td></tr>`;
  }).join('');
  $('searchResult').innerHTML = `
    <p class="saving">${save > 0
      ? `Setelan terbaik memakai <b>${fmt(best.watt)} W</b>, lebih hemat <b>${fmt(save)} W (${fmt((100 * save) / b.watt)}%)</b> dari setelan sekarang, atau sekitar ${fmt((save / 1000) * state.hours * state.fuel, 1)} liter solar per malam.`
      : 'Setelan sekarang sudah termasuk yang paling hemat untuk volume terang ini.'}</p>
    <table class="results">
      <thead><tr><th>Lampu</th><th>Jumlah</th><th>Cara pasang</th><th>Letak</th><th>Daya</th><th>Air terang pas di atas jaring</th><th>Paling dalam</th><th>Fokus ke jaring</th><th></th></tr></thead>
      <tbody>
        <tr class="base"><td>Setelan sekarang</td><td class="num">${state.lamps.length} lampu</td><td></td><td></td><td class="num">${fmt(b.watt)} W</td><td class="num">${fmt(b.vIn)} m³</td><td class="num">${fmt(b.deepest)} m</td><td class="num">${fmt(b.focus * 100)}%</td><td></td></tr>
        ${lines}
      </tbody>
    </table>
    <p class="hint">Volume di tabel ini dihitung dengan kisi 1 m supaya pencarian cepat, jadi angkanya bisa sedikit beda dari panel Hasil (kisi 0,5 m). "Fokus ke jaring" = bagian air terang pas yang ada di atas jaring.</p>`;
}
$('searchResult').addEventListener('click', (e) => {
  const i = e.target.dataset.use; if (i === undefined) return;
  const s = found[+i].s;
  state.lamps = ringLayout(COUNTS[s.count], s.spread).map(([x, y]) => ({ x, y, model: LAMPS[s.model].id, watt: WATTS[s.watt], mount: MOUNTS[s.mount].id }));
  renderLamps(); compute();
  $('top').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

// ---------- validation table ----------
async function renderValidation() {
  try {
    const v = await (await fetch('docs/validation.json?v=2')).json();
    const rows = v.checks.map((c) => `<tr><td>${c.name_id}</td><td class="num">${c.result_id}</td></tr>`).join('');
    const kd = v.kd.map((k) => `<tr><td>${WATER[k.type]}</td><td class="num">${fmt(k.median_abs_pct, 1)}%</td><td class="num">${fmt(k.max_abs_pct, 1)}%</td></tr>`).join('');
    $('validation').innerHTML = `<table class="vtable"><thead><tr><th>Uji</th><th>Hasil</th></tr></thead><tbody>${rows}</tbody></table>
      <p>Koefisien pelemahan cahaya matahari (Kd) dari simulasi dibandingkan dengan tabel Jerlov (1976), 1 sampai 10 m, 15 pita warna:</p>
      <table class="vtable"><thead><tr><th>Perairan</th><th>Beda median</th><th>Beda terbesar</th></tr></thead><tbody>${kd}</tbody></table>`;
  } catch {
    $('validation').textContent = 'Hasil uji belum tersedia.';
  }
}

// ---------- start ----------
async function main() {
  $('water').innerHTML = Object.entries(WATER).map(([k, v]) => `<option value="${k}" ${k === state.water ? 'selected' : ''}>${v}</option>`).join('');
  $('waterHint').textContent = WATER_HINT[state.water];
  renderLamps(); renderAllow(); drawLegend();
  optics = await (await fetch('data/optics.json?v=2')).json();
  model = new LightModel(optics);
  await loadKernel(state.water);
  compute();
  renderValidation();
}
main().catch((e) => { $('status').textContent = 'Gagal memuat: ' + e.message; });

export { lampById };
