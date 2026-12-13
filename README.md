# Lampu Bagan

**Live:** https://naenalie.github.io/lampu-bagan/ (interface in Bahasa Indonesia)

Lampu Bagan shows how the light of the lamps on a *bagan apung* (floating lift-net fishing platform) spreads under water, and looks for a cheaper lamp setup that lights the same water over the net. It runs entirely in the browser: pick a water type, place lamps, and read a plan view, a side view and the volume of water whose brightness falls in the range you choose.

![Plan and side view of four lamps over a 12 m net in coastal water](docs/screenshot.png)

## Background

Light fishing is the core of the bagan fishery in Indonesia: lamps hung over the net at night draw anchovy, squid and small pelagics into the lit water, then the net is lifted. Lamps are also the fishery's main running cost, through the diesel generator. The question a fisherman or an extension worker asks is practical: *with these lamps, in this water, how much of the water over my net is actually lit, and could fewer watts do the same?*

Today that question is answered by trial, by lux-meter campaigns, or by commercial optical software. There is no open tool where you can change the lamps and see the underwater light change.

## Related work and how this differs

| Work | What it does | Difference |
|---|---|---|
| Hua, Qiao, Li, Zhu, Wang (2025), *South China Fisheries Science* 21(5):166–173 | LED fishing lamps for Pacific saury simulated in TracePro; usable water defined as the volume between the 100 lx and 200 lx surfaces, checked in a tank | Commercial ray tracer, one vessel, no published code. Lampu Bagan reuses the idea of a usable lux band as a volume, but with open code, Jerlov water types and many lamp types |
| Li, Hua, Zhu (2025), *PLoS ONE* 20(8):e0328676, doi:10.1371/journal.pone.0328676 | MATLAB model of LED bead layouts for fishing lamps | Illuminance on a plane in air only, nothing under water |
| Wang et al. (2022), *Optics Express*, doi:10.1364/oe.464449 | Broad-spectrum model of artificial light transmission in case-1 sea water for fishing lamps | No code stated; case-1 water only, no lamp placement or power search |
| Meilaka (2003), IPB thesis; ITS thesis (2016) on LED vs metal halide for bagan | Physical experiments with lux meters in ponds and at sea | Measurements, not a model you can reuse |
| lolkain/depth-of-light (GitHub) | Sunlight versus depth | Sunlight, not lamps |

This project's contribution is an open, tested implementation of the 2024–2025 line of work (usable lux volume under fishing lamps), extended with spectral Monte Carlo transport in six Jerlov water types, lamps above or under the surface, and a search for the lowest-power setup.

## Method

```mermaid
flowchart LR
  A[Dstl IOP table<br/>a and b per wavelength,<br/>Jerlov IB to 5C] --> B[tools/build_data.py<br/>15 bands of 20 nm]
  C[CIE 1931 y-bar<br/>as V of lambda] --> B
  B --> D[data/optics.json]
  D --> E[tools/build_kernels.mjs<br/>Monte Carlo, 1M paths<br/>per water type and mount]
  E --> F[data/kernels/*.bin<br/>W/m² per W, per band,<br/>r-z grid, 16-bit log]
  F --> G[js/field.js<br/>lamp spectrum x kernel x V<br/>sum over lamps = lux]
  H[js/lamps.js<br/>lamp spectra and efficacy] --> G
  G --> I[Page: plan view, side view,<br/>volumes, kWh, diesel]
  G --> J[js/optimize.js in a Web Worker<br/>cross-entropy search]
  J --> I
```

**Water optics.** Absorption *a(λ)* and scattering *b(λ)* for Jerlov types IB, II, III, 1C, 3C and 5C come from Williamson & Hollins (2022), averaged over 15 bands of 20 nm between 400 and 700 nm. Scattering uses the Henyey-Greenstein phase function with *g* = 0.924 (Petzold average).

**Transport** (`js/transport.js`). Photon paths start at the lamp. A lamp in the air is refracted at a flat surface (Snell, *n* = 1.34) and loses the Fresnel reflection; a submerged lamp's upward light is partly reflected back by the surface. Light is tallied with a track-length estimator on a cylindrical grid (40 m radius, 30 m deep, 0.5 m cells). All 15 bands share one set of paths: free paths are sampled with a reference scattering coefficient and each band carries a likelihood-ratio weight, so one simulation gives every band without bias.

**Kernels.** One simulation per water type and mounting (1, 2 or 3 m above the water, bare or with a reflector hood, or a lamp 2 m under water), 1,000,000 paths each, 42 in total, 6.6 minutes on 4 cores. They are stored as 16-bit log values (1 MB per water type).

**Lamps** (`js/lamps.js`). Each lamp type is a spectrum shape plus a luminous efficacy or radiant efficiency. The field of a setup is the sum of the shifted kernels of its lamps, converted to scalar illuminance (lux): the light a fish receives from all directions. A full evaluation (0.5 m grid, 4 lamps, 600,000 points) takes about 100 ms.

**Search** (`js/optimize.js`). The cross-entropy method (Rubinstein 1999; de Boer et al. 2005) keeps a probability distribution over lamp type, count, wattage, mounting and ring radius, samples 60 setups per round, keeps the best 10 and moves the distribution toward them, for 25 rounds. A setup qualifies only if the water over the net that falls in the chosen lux range is at least as large **and** reaches at least as deep as with the current lamps. The depth condition is needed: an exponentially fading light keeps a good layer of roughly constant thickness at any power, so without it a weak lamp would "win" by lighting only the top of the net. Among qualifying setups the lowest power wins, with a small penalty for light spilled outside the net.

## Evaluation

All numbers come from `node tools/validate.mjs` and are stored in [`docs/validation.json`](docs/validation.json).

**Physics checks**

| Check | Result |
|---|---|
| Submerged lamp, no scattering, vs Beer-Lambert (400 cells, cell-averaged) | mean error 0.0%, RMS 1.0% |
| Lamp 2 m above water, no scattering, vs Snell + Fresnel + Beer-Lambert | mean error 0.3%, RMS 1.1% |
| Absorbed / emitted power in a closed volume | 1.0000 |
| Largest error of the 16-bit log storage | 0.028% |
| IOP table read from the spreadsheet vs the printed Table 7 | within 0.5% |

The Beer-Lambert test found a real bug during development: every path started its sub-steps at the lamp, so the cell tallies aliased with spheres around the lamp and individual cells were off by up to 13%. Randomising the phase of the first sub-step brought the error down to the 1% RMS above, and the kernels were rebuilt.

**Diffuse attenuation Kd vs Jerlov (1976).** A sunlight-like beam at normal incidence, Kd from 1 to 10 m, all 15 bands:

| Water | Median difference | Largest difference |
|---|---|---|
| IB | 6.6% | 28.9% |
| II | 8.0% | 20.0% |
| III | 12.1% | 23.2% |
| 1C | 7.5% | 51.5% |
| 3C | 11.3% | 56.4% |
| 5C | 17.2% | 39.4% |

The model attenuates less than Jerlov's table, most in the violet-blue of coastal water (3C at 410 nm: 0.30 vs 0.68 m⁻¹). Part of this is the beam geometry (Jerlov's Kd is for sun and sky, a longer slanted path), part is the IOP model itself. For the green-yellow light that dominates lux the agreement is within about 10–20%.

**Power-saving search.** Net 12 × 12 m, 15 m deep, target range 10–200 lx. Each search took about 4 seconds and 300–400 evaluations:

| Current setup | Water | Current | Found | Saving | Water in range (m³) | Deepest (m) |
|---|---|---|---|---|---|---|
| 4 × 300 W halogen, 3 m, bare | 3C | 1200 W | 3 × 30 W metal halide, 1 m, hood | 92.5% | 664 → 743 | 6 → 8 |
| 8 × 150 W metal halide, 2 m, bare | 3C | 1200 W | 4 × 50 W green LED, 1 m, hood | 83.3% | 1368 → 1464 | 11 → 12 |
| 6 × 200 W mercury, 2 m, bare | 1C | 1200 W | 1 × 150 W green LED, 2 m, hood | 87.5% | 1450 → 1584 | 11 → 13 |
| 4 × 100 W white LED, 2 m, hood | 5C | 400 W | 1 × 300 W white LED, 1 m, hood | 25.0% | 1240 → 1264 | 11 → 11 |

Most of the saving comes from two things the physics makes plain: a hood sends the light that a bare bulb throws sideways and upward into the water, and bare bulbs over a 12 m net light more water *outside* the net (vOut) than inside it. These figures are model results in lux, not measured fuel savings.

**Tests.** `npm test` runs 22 tests (optics table, Beer-Lambert map, refraction, energy conservation, unbiased spectral weighting, HG sampling, encoding, kernel monotonicity, superposition, lamp spectra, search). CI runs them on every push.

## Limitations

- Lux follows the human eye. Fish eyes have other spectral sensitivities (many small pelagics peak in the blue-green), so the lux range is an approximation, and the search's preference for green LEDs partly reflects the lux weighting. The default range of 10–200 lx is an assumption; set it for your target species (Hua et al. used 100–200 lx for saury).
- The sea surface is flat; waves spread the light a little more.
- Lamp efficacies are typical values (see below), not a specific manufacturer's data. Shadows from the platform and the net are ignored. Light outside 400–700 nm is not traced.
- Coastal water attenuates blue light less in the model than in Jerlov's table (see above).

## What is not tested

- No comparison yet with underwater lux measurements from a real bagan.
- The page was checked in desktop Chrome and a narrow window; it has not been tried on a low-end phone, where a full evaluation may take noticeably longer than 100 ms.

## Lamp assumptions

| Lamp | Model |
|---|---|
| White LED | 110 lm/W; blue peak at 452 nm plus phosphor band around 565 nm |
| Blue LED | 40% of electrical power as light, peak 460 nm |
| Green LED | 22% of electrical power as light, peak 525 nm |
| Metal halide | 85 lm/W; line spectrum plus continuum |
| Mercury | 45 lm/W; mercury lines |
| Halogen / incandescent | 18 lm/W; black body at 2900 K |

## Run it

```bash
npm test                         # 22 tests
node tools/validate.mjs          # physics checks, Kd table, benchmark -> docs/validation.json
node tools/build_kernels.mjs 1000000   # rebuild kernels (about 7 minutes on 4 cores)
python3 -m http.server           # then open http://localhost:8000
```

To rebuild `data/optics.json`, download the Dstl workbook and Jerlov table from figshare (doi:10.6084/m9.figshare.20290782, workbook md5 718d1abfa69ca2242daa43cb625f1176) and the CIE 1931 table, then run `python3 tools/build_data.py <dstl.xlsx> <ip_jerlov.csv> <CIE_xyz_1931_2deg.csv> > data/optics.json`.

## Data and references

- Williamson, C. A., & Hollins, R. C. (2022). Measured IOPs of Jerlov water types. *Applied Optics* 61, 9951. doi:10.1364/AO.470464. Data: figshare doi:10.6084/m9.figshare.20290782, © Crown copyright 2022 Dstl, Open Government Licence v3.0.
- Jerlov, N. G. (1976). *Marine Optics*. Elsevier (Kd table, as transcribed in the dataset above).
- CIE (2019). CIE 1931 colour-matching functions, 2° observer. doi:10.25039/CIE.DS.xvudnb9b, CC BY-SA 4.0 (ȳ used as V(λ); the derived values in `data/optics.json` keep that licence).
- Mobley, C. D. (1994). *Light and Water*. Academic Press (Petzold phase function, g = 0.924).
- Henyey, L. G., & Greenstein, J. L. (1941). *Astrophysical Journal* 93, 70–83.
- Rubinstein, R. Y. (1999). The cross-entropy method for combinatorial and continuous optimization. *Methodology and Computing in Applied Probability* 1, 127–190.
- de Boer, P.-T., Kroese, D. P., Mannor, S., & Rubinstein, R. Y. (2005). A tutorial on the cross-entropy method. *Annals of Operations Research* 134, 19–67.
- Hua, Qiao, Li, Zhu, Wang (2025); Li, Hua, Zhu (2025); Wang et al. (2022): see Related work.

## License

Code: MIT. Data in `data/optics.json`: see the licences above.
