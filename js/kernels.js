// Kernel set and the compact file format shared by the build tool and the page.
//
// A kernel is the fluence rate (W/m^2) per watt of optical power for one lamp
// mounting in one water type, on an (r, z) grid, one layer per wavelength band.
// Files store log10 of the value as Uint16 so a whole water type fits in about 1 MB.

export const KERNEL_GRID = { R: 40, Z: 30, nr: 80, nz: 60, z0: 0 };

export const MOUNTS = [
  { id: 'u1-bare', label: '1 m di atas air, tanpa tudung', height: 1, pattern: 'iso' },
  { id: 'u1-hood', label: '1 m di atas air, pakai tudung', height: 1, pattern: 'hood' },
  { id: 'u2-bare', label: '2 m di atas air, tanpa tudung', height: 2, pattern: 'iso' },
  { id: 'u2-hood', label: '2 m di atas air, pakai tudung', height: 2, pattern: 'hood' },
  { id: 'u3-bare', label: '3 m di atas air, tanpa tudung', height: 3, pattern: 'iso' },
  { id: 'u3-hood', label: '3 m di atas air, pakai tudung', height: 3, pattern: 'hood' },
  { id: 'c2', label: 'Lampu celup, 2 m di bawah air', height: -2, pattern: 'iso' },
];

const LOG_MIN = -14, LOG_MAX = 2, Q = 65535;

export function encode(phi) {
  const out = new Uint16Array(phi.length);
  for (let i = 0; i < phi.length; i++) {
    const v = phi[i];
    if (!(v > 0)) { out[i] = 0; continue; }
    const l = Math.max(LOG_MIN, Math.min(LOG_MAX, Math.log10(v)));
    out[i] = 1 + Math.round(((l - LOG_MIN) / (LOG_MAX - LOG_MIN)) * (Q - 1));
  }
  return out;
}

export function decode(u16) {
  const out = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const q = u16[i];
    out[i] = q === 0 ? 0 : 10 ** (LOG_MIN + ((q - 1) / (Q - 1)) * (LOG_MAX - LOG_MIN));
  }
  return out;
}

// One water-type file: [mount][z][r][band] Uint16, mounts in MOUNTS order.
export function kernelSize(nb) {
  return KERNEL_GRID.nr * KERNEL_GRID.nz * nb;
}
