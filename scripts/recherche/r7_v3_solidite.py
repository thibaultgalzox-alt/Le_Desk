"""Solidité de S3 et S9 (docs/inities-v3-regles.md), regardée APRÈS coup : explique le verdict, ne le change pas.
  python3 scripts/recherche/r7_v3_solidite.py DOSSIER_DONNEES"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import inities_v3 as V, mesure_commune as mc, numpy as np, math, bisect
M, A, ces = V.charge()
S, S8, bar, cl = V.signaux(M, A, ces); P = V.prepare(M)
mo = np.array([p["mois"] for p in P]); cach = mo >= V.COUPE
liq = lambda s: (lambda p, k: M["DV20"][k, p["f"]] >= math.log10(s))
def dit(nom, r):
    B, Q = r[1], r[0]
    print(f"{nom:34s} B expl {1200*B[~cach].mean():6.2f} t {V.t_(B[~cach]):5.2f} | cachée {1200*B[cach].mean():6.2f} t {V.t_(B[cach]):5.2f} tNW {mc.nw_t(list(B[cach]),3):5.2f} | A cachée {1200*Q[cach].mean():6.2f} | n {r[2][cach].mean():.0f}")
r3 = V.panier(P, V.actifs(S["S3"], 252, liq(2e7))); dit("S3", r3)
print("par an B :", {y: round(100 * float(r3[1][[m[:4] == y for m in mo]].sum()), 1) for y in sorted({m[:4] for m in mo})})
# routiniers : dans l'étude d'origine, ils n'apportent rien
rout = [(M["ti"][a["t"]], a["i"]) for a in A if a["t"] in M["ti"] and "i" in a and a["rel"] != "T" and cl.get((a["qui"], a["t"], int(a["dep"][:4]))) == "R"]
tous = [(M["ti"][a["t"]], a["i"]) for a in A if "i" in a and a["rel"] != "T"]
nc = [(M["ti"][a["t"]], a["i"]) for a in A if "i" in a and a["rel"] != "T" and (a["qui"], a["t"], int(a["dep"][:4])) not in cl]
dit("routiniers, mêmes règles", V.panier(P, V.actifs(rout, 252, liq(2e7))))
dit("non classables, mêmes règles", V.panier(P, V.actifs(nc, 252, liq(2e7))))
dit("tous dirigeants, mêmes règles", V.panier(P, V.actifs(tous, 252, liq(2e7))))
for H in (63, 126, 252, 504):
    for l in (5e6, 2e7, 1e8):
        dit(f"voisin garde {H} liquidité {l/1e6:.0f} M$", V.panier(P, V.actifs(S["S3"], H, liq(l))))
# concentration : sans les 5 et 10 titres qui apportent le plus
act = V.actifs(S["S3"], 252, liq(2e7)); ap = {}
for p in P:
    if p["mois"] < V.COUPE: continue
    m = [k for k in act(p) if p["ok"][k]]
    for k in m: ap[k] = ap.get(k, 0) + (p["r"][k] - p["comp"][k]) / max(5, len(m))
top = sorted(ap, key=lambda k: -ap[k])
print("titres", len(ap), "principaux", [(M["tickers"][k], round(100 * ap[k], 1)) for k in top[:10]], "somme", round(100 * sum(ap.values()), 1))
for n in (5, 10):
    x = set(top[:n]); dit(f"S3 sans les {n} meilleurs titres", V.panier(P, lambda p: [k for k in act(p) if k not in x]))
# références de même période
an = cach.sum() / 12; g = lambda r: 100 * (np.prod(1 + r) ** (1 / an) - 1)
for t in ("QQQ", "SPY", "RSP", "IWM"): print(t, round(g(np.array([p["r"][M["ti"][t]] for p in P])[cach]), 1), end="  ")
print("S3 net", round(g(r3[3][cach]), 1), "univers comparable brut", round(g(np.array([np.mean([p["comp"][k] for k in act(p) if p["ok"][k]]) for p in P])[cach]), 1))
# S9 : quand le baromètre s'est-il allumé ?
e = V.toutes(M, P, S, S8, bar)["S9"]
print("S9 mois à exposition 2 :", [(m, round(100 * p["qqq"], 1)) for m, p, z in zip(mo, P, e[2]) if z == 2])
for y in ("2020",): 
    k = cach & np.array([m[:4] != y for m in mo]); print("S9 cachée sans", y, round(1200 * e[0][k].mean(), 2), "t", round(V.t_(e[0][k]), 2))
