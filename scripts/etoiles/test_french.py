#!/usr/bin/env python3
"""Test A de REGLES.md : 60 ans de portefeuilles Ken French, sans biais de survivance.  python3 test_french.py DOSSIER_CSV SORTIE.json"""
import json, os, sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from mesure_commune import REF, nw_t

# critère : (fichier, colonnes de la bonne extrémité, du milieu, de la mauvaise, rotation par an), sur 5 tranches
C = {"valeur": ("25_Portfolios_5x5", [5], [3], [1], 0.6), "rentabilite": ("25_Portfolios_ME_OP_5x5", [5], [3], [1], 0.6),
     "investissement": ("25_Portfolios_ME_INV_5x5", [1], [3], [5], 0.6), "emissions": ("25_Portfolios_ME_NI_5x5", [1], [5], [7], 0.6),
     "accruals": ("25_Portfolios_ME_AC_5x5", [1], [3], [5], 0.6), "risque": ("25_Portfolios_ME_VAR_5x5", [1], [3], [5], 3.0),
     "dynamique": ("25_Portfolios_ME_Prior_12_2", [5], [3], [1], 3.0)}


def lire(p, titre=None):
    out, ok = {}, titre is None
    for l in open(p, encoding="latin-1"):
        if titre and titre in l:
            ok = True; continue
        c = [x.strip() for x in l.split(",")]
        if ok and len(c) > 3 and c[0].isdigit() and len(c[0]) == 6:
            out[int(c[0])] = [float(x) / 100 if float(x) > -99 else np.nan for x in c[1:]]
        elif ok and out:
            break
    return out


d, sortie = sys.argv[1:3]
F = lire(os.path.join(d, "F-F_Research_Data_Factors.csv")); T = {k: lire(os.path.join(d, v[0] + ".csv"), "Average Value Weighted Returns -- Monthly") for k, v in C.items()}
mois = sorted(m for m in F if m >= 196307 and all(m in t for t in T.values())); mk = np.array([F[m][0] + F[m][3] for m in mois])
S = {}
for e, j in ((5, 1), (3, 2), (1, 3)):
    L = []
    for k, v in C.items():
        n = len(T[k][mois[0]]) // 5
        L.append(np.array([np.nanmean([T[k][m][n * s + c - 1] for s in (3, 4) for c in v[j]]) for m in mois]) - REF * v[4] / 12)
    S[e] = L
an = lambda x: 100 * (np.prod(1 + x) ** (12 / len(x)) - 1)
res = {"debut": mois[0], "fin": mois[-1]}
for p, a, b in (("dev", 196307, 199312), ("final", 199401, 999999), ("depuis2012", 201201, 999999)):
    s = np.array([a <= m <= b for m in mois]); o = {"marche": an(mk[s])}
    for e, L in S.items():
        x = np.nanmean(L, 0)[s]; o[f"e{e}"] = {"net": an(x), "t": nw_t(x - mk[s], 6)}
    o["criteres_5"] = {k: [round(an(L[s]), 1), round(nw_t((L - mk)[s], 6), 1)] for k, L in zip(C, S[5])}
    res[p] = o
json.dump(res, open(sortie, "w"), indent=1); print(json.dumps(res, indent=1))
