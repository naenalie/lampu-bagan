"""Build data/optics.json from the published source tables.

Usage:
  python3 tools/build_data.py <Dstl_MIOP_analysis_v3.xlsx> <ip_jerlov.csv> <CIE_xyz_1931_2deg.csv>

Sources (see README, "Data"):
  * Williamson & Hollins (2022), Appl. Opt. 61, 9951, doi:10.1364/AO.470464.
    Spreadsheet 20221121-Dstl_MIOP_analysis_v3.xlsx, figshare doi:10.6084/m9.figshare.20290782 v3
    (c) Crown copyright 2022, Dstl, Open Government Licence v3.0.
    Sheet "a,b JIB-5C": absorption a and scattering b, 1 nm, Jerlov IB, II, III, 1C, 3C, 5C.
  * Jerlov (1976) Kd table, 1 nm transcription ip_jerlov.csv from the same figshare dataset.
  * CIE 1931 2 degree colour matching functions (y-bar = photopic V(lambda)), CIE (2019),
    doi:10.25039/CIE.DS.xvudnb9b, CC BY-SA 4.0.

The script averages each quantity over 20 nm bands from 400 to 700 nm and keeps
V(lambda) at 5 nm for lamp spectra.
"""
import csv, json, sys
import openpyxl

xlsx, kd_csv, cie_csv = sys.argv[1:4]
TYPES = ["IB", "II", "III", "1C", "3C", "5C"]
EDGES = list(range(400, 701, 20))
CENTERS = [(EDGES[i] + EDGES[i + 1]) / 2 for i in range(len(EDGES) - 1)]

wb = openpyxl.load_workbook(xlsx, data_only=True, read_only=True)
ws = wb["a,b JIB-5C"]
a = {t: {} for t in TYPES}
b = {t: {} for t in TYPES}
for row in ws.iter_rows(min_row=6, values_only=True):
    w = row[1]
    if not isinstance(w, (int, float)):
        continue
    for i, t in enumerate(TYPES):
        if row[2 + i] is not None:
            a[t][int(w)] = float(row[2 + i])
        if row[8 + i] is not None:
            b[t][int(w)] = float(row[8 + i])

kd = {t: {} for t in TYPES}
col = {"IB": "c_IB", "II": "d_II", "III": "e_III", "1C": "f_1C", "3C": "g_3C", "5C": "h_5C"}
with open(kd_csv, newline="") as f:
    for r in csv.DictReader(f):
        if not r["Wavelength"].strip():
            continue
        w = int(float(r["Wavelength"]))
        for t in TYPES:
            v = r[col[t]].strip()
            if v:
                kd[t][w] = float(v)

vbar = {}
with open(cie_csv, newline="") as f:
    for r in csv.reader(f):
        vbar[int(float(r[0]))] = float(r[2])


def band_mean(table, lo, hi):
    vals = [table[w] for w in range(lo, hi + 1) if w in table]
    # trapezoid on 1 nm samples, inclusive edges
    if len(vals) < 2:
        raise ValueError("gap in table %d-%d" % (lo, hi))
    s = sum((vals[i] + vals[i + 1]) / 2 for i in range(len(vals) - 1))
    return s / (len(vals) - 1)


out = {
    "bands": {"edges_nm": EDGES, "centers_nm": CENTERS},
    "types": TYPES,
    "a": {t: [round(band_mean(a[t], EDGES[i], EDGES[i + 1]), 6) for i in range(len(CENTERS))] for t in TYPES},
    "b": {t: [round(band_mean(b[t], EDGES[i], EDGES[i + 1]), 6) for i in range(len(CENTERS))] for t in TYPES},
    "kd_jerlov1976": {t: [round(band_mean(kd[t], EDGES[i], EDGES[i + 1]), 6) for i in range(len(CENTERS))] for t in TYPES},
    "check_points": {
        # raw 1 nm values at a few wavelengths, to test against the printed Table 7
        "a": {t: {w: a[t][w] for w in (400, 500, 600, 700)} for t in TYPES},
        "b": {t: {w: b[t][w] for w in (400, 500, 600, 700)} for t in TYPES},
    },
    "vlambda_5nm": {"start_nm": 380, "step_nm": 5, "values": [vbar[w] for w in range(380, 781, 5)]},
    "sources": [
        "Williamson & Hollins (2022) Appl. Opt. 61:9951, doi:10.1364/AO.470464; data figshare doi:10.6084/m9.figshare.20290782 v3, (c) Crown copyright 2022 Dstl, Open Government Licence v3.0",
        "Jerlov (1976) Marine Optics, Kd table as transcribed in the same figshare dataset",
        "CIE (2019) CIE 1931 colour-matching functions, doi:10.25039/CIE.DS.xvudnb9b, CC BY-SA 4.0 (y-bar used as V(lambda))",
    ],
}
json.dump(out, sys.stdout, indent=1)
