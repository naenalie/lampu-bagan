import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const optics = JSON.parse(readFileSync(join(ROOT, 'data/optics.json'), 'utf8'));

export function kernelFile(type) {
  const p = join(ROOT, 'data/kernels', `${type}.bin`);
  if (!existsSync(p)) return null;
  const buf = readFileSync(p);
  return new Uint16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
}

export const relErr = (x, ref) => Math.abs(x - ref) / Math.abs(ref);
