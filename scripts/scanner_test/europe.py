#!/usr/bin/env python3
"""Test du risque de chute sur les titres européens (REGLES.md, dernière partie). GitHub Actions : python3 scripts/scanner_test/europe.py"""
import bisect, json, math, os, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
ICI = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(ICI))
import danger as D


def nettoyer(d, a):
    garde = [True] * len(a)
    for i in range(1, len(a) - 1):
        g, x, r = a[i - 1], a[i], a[i + 1]
        if abs(r / g - 1) < .05 and ((x > 1.2 * g and x > 1.2 * r) or (x < .8 * g and x < .8 * r)):
            garde[i] = False
    return [r for r, k in zip(d, garde) if k], [x for x, k in zip(a, garde) if k], garde.count(False)


def auc(z, p):
    from scipy.stats import rankdata
    n1 = int(z.sum()); n0 = len(z) - n1
    return None if not n1 or not n0 else float((rankdata(p)[z].sum() - n1 * (n1 + 1) / 2) / (n1 * n0))


def main():
    T = open(os.path.join(ICI, "univers_eu.txt")).read().split()
    coef = {int(a): v["vol"] for a, v in json.load(open(os.path.join(ICI, "resultat-danger-finale.json")))["coef"].items()}
    with ThreadPoolExecutor(12) as ex:
        C = dict(zip(T, ex.map(lambda t: D.telecharger(t, "10y"), T)))
    print("reçus", sum(bool(c) for c in C.values()), "sur", len(T), D.ERR, flush=True)
    J, P, Y, TI, sup = [], [], [], [], 0
    for k, t in enumerate(T):
        c = C[t]
        if not c or len(c["d"]) < 80:
            continue
        d, a, n = nettoyer(c["d"], c["adj"]); sup += n
        a = np.array(a); l = np.concatenate([[0], np.diff(np.log(a))]); s2 = np.concatenate([[0], np.cumsum(l ** 2)])
        m = np.concatenate([[0], np.cumsum([r[4] * (r[5] or 0) for r in d])]) * D.USD.get(c["dev"] or "", .1)
        for i in range(61, len(a) - 10):
            j = d[i][0]
            if j < "2020-01-01" or (m[i + 1] - m[i - 19]) / 20 < D.LIQ_MIN:
                continue
            v = math.sqrt((s2[i + 1] - s2[i - 59]) / 60)
            if v < .001:
                continue
            w, b = coef[int(j[:4])]
            J.append(j); P.append(1 / (1 + math.exp(-(w * (math.log(v) + 3.7) + b)))); Y.append(a[i + 1:i + 11].min() / a[i] - 1); TI.append(k)
    J, P, Y, TI = np.array(J), np.array(P), np.array(Y), np.array(TI); Z = Y <= -.10; G = Y <= -.20; an = np.array([x[:4] for x in J])
    out = {"titres": len(set(TI)), "cas": len(P), "du": min(J), "au": max(J), "clotures_ecartees": sup, "base": round(Z.mean() * 100, 2), "auc": round(auc(Z, P), 4), "ans": {}}
    haut = np.zeros(len(P), bool); aj = {}
    o = np.argsort(J, kind="stable"); b = np.flatnonzero(np.r_[True, J[o][1:] != J[o][:-1], True])
    for x, y in zip(b[:-1], b[1:]):
        i = o[x:y]
        if len(i) < 50:
            haut[i] = False; continue
        haut[i] = P[i] >= np.quantile(P[i], .8)
        if Z[i].sum() >= 3:
            q = auc(Z[i], P[i])
            if q is not None: aj.setdefault(J[i[0]][:4], []).append(q)
    pc = lambda x: round(float(x.mean()) * 100, 1) if len(x) else None
    for a in sorted(set(an)):
        s = an == a
        out["ans"][a] = {"cas": int(s.sum()), "auc": round(auc(Z[s], P[s]), 3), "auc_du_jour": round(float(np.mean(aj[a])), 3), "jours": len(aj[a]), "dangereux": pc(Z[s & haut]), "autres": pc(Z[s & ~haut])}
    out["dangereux"], out["autres"] = pc(Z[haut]), pc(Z[~haut]); out["graves"] = [pc(G[haut]), pc(G[~haut])]
    q = np.searchsorted(np.quantile(P, np.arange(.1, 1, .1)), P)
    out["dixiemes"] = [[pc(P[q == k]), pc(Z[q == k])] for k in range(10)]
    N = np.array([D.niveau(p) for p in P])
    out["niveaux"] = [{"n": k, "cas": int((N == k).sum()), "titres": len(set(TI[N == k])), "annonce": pc(P[N == k]), "chute10": pc(Z[N == k]), "chute20": pc(G[N == k])} for k in range(1, 6)]
    bs = {}
    for k, t in enumerate(T):
        s = TI == k; x = t.split(".")[-1]
        if s.any(): bs.setdefault(x, []).append(s)
    out["bourses"] = {x: [int(np.any(L, 0).sum()), pc(Z[np.any(L, 0) & haut]), pc(Z[np.any(L, 0) & ~haut])] for x, L in bs.items()}
    ok = [out["auc"] >= .70, all(v["auc_du_jour"] >= .65 for v in out["ans"].values()), all(v["dangereux"] >= 2 * v["autres"] for v in out["ans"].values())]
    out["decision"] = {"criteres": ok, "garder": all(ok)}
    print("EUROPE " + json.dumps(out, ensure_ascii=False, default=float), flush=True)


main()
