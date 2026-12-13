// Lamp catalogue: spectral shape and how much light each electrical watt gives.
//
// The numbers are typical values for lamps sold for light fishing, not
// measurements of a particular product. They are assumptions and are listed in
// the README; change them here if you have a datasheet.
//   efficacy  luminous efficacy in lumen per electrical watt (white-ish lamps)
//   radiant   optical watts per electrical watt (coloured LEDs, where lumens mislead)

const gauss = (l, c, fwhm) => Math.exp(-4 * Math.LN2 * ((l - c) / fwhm) ** 2);
const planck = (l, T) => {
  const lm = l * 1e-9;
  return 1 / (lm ** 5 * (Math.exp(1.4388e-2 / (lm * T)) - 1));
};

export const LAMPS = [
  {
    id: 'led-putih', label: 'LED putih', efficacy: 110,
    shape: (l) => 0.55 * gauss(l, 452, 22) + gauss(l, 565, 120),
  },
  {
    id: 'led-biru', label: 'LED biru (460 nm)', radiant: 0.40,
    shape: (l) => gauss(l, 460, 24),
  },
  {
    id: 'led-hijau', label: 'LED hijau (525 nm)', radiant: 0.22,
    shape: (l) => gauss(l, 525, 32),
  },
  {
    id: 'metal-halida', label: 'Metal halida', efficacy: 85,
    shape: (l) => 0.45 * gauss(l, 540, 220) + 0.35 * gauss(l, 436, 6) + 0.6 * gauss(l, 546, 6)
      + 0.4 * gauss(l, 578, 8) + 0.5 * gauss(l, 589, 10) + 0.25 * gauss(l, 410, 8) + 0.2 * gauss(l, 670, 12),
  },
  {
    id: 'merkuri', label: 'Lampu merkuri', efficacy: 45,
    shape: (l) => 0.08 * gauss(l, 560, 250) + 0.5 * gauss(l, 405, 5) + 0.9 * gauss(l, 436, 5)
      + gauss(l, 546, 5) + 0.7 * gauss(l, 578, 6),
  },
  {
    id: 'halogen', label: 'Halogen / bohlam pijar', efficacy: 18,
    shape: (l) => planck(l, 2900),
  },
];

export const lampById = (id) => LAMPS.find((x) => x.id === id);

// V(lambda) at 1 nm from the 5 nm table in optics.json.
export function vlambda1nm(optics) {
  const { start_nm, step_nm, values } = optics.vlambda_5nm;
  const v = {};
  for (let l = 380; l <= 780; l++) {
    const f = (l - start_nm) / step_nm, i = Math.floor(f), t = f - i;
    v[l] = i + 1 < values.length ? values[i] * (1 - t) + values[i + 1] * t : values[values.length - 1];
  }
  return v;
}

/**
 * Optical power per band and lumen per optical watt in each band, for one lamp.
 * returns { P: [W per band], L: [lm/W per band], opticalW, lumens }
 * Light outside 400-700 nm is not traced: below 400 nm the lamps emit little,
 * above 700 nm sea water absorbs most of it within a metre.
 */
export function lampBands(lampOrId, watt, optics, V = vlambda1nm(optics)) {
  const lamp = typeof lampOrId === 'string' ? lampById(lampOrId) : lampOrId;
  const S = {};
  let total = 0, lumShape = 0;
  for (let l = 380; l <= 780; l++) {
    S[l] = lamp.shape(l);
    total += S[l];
    lumShape += S[l] * V[l];
  }
  const lmPerOpticalW = (683 * lumShape) / total;
  const opticalW = lamp.efficacy ? (lamp.efficacy * watt) / lmPerOpticalW : lamp.radiant * watt;
  const edges = optics.bands.edges_nm;
  const P = [], L = [];
  for (let b = 0; b + 1 < edges.length; b++) {
    let s = 0, sv = 0;
    for (let l = edges[b]; l < edges[b + 1]; l++) { s += S[l]; sv += S[l] * V[l]; }
    P.push((opticalW * s) / total);
    L.push(s > 0 ? (683 * sv) / s : 0);
  }
  return { P, L, opticalW, lumens: opticalW * lmPerOpticalW, lmPerOpticalW };
}
