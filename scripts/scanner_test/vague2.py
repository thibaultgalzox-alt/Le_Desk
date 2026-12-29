#!/usr/bin/env python3
"""Deuxième vague (REGLES.md). python3 vague2.py DONNEES ETOILES_DONNEES etude | finale V1,V3   (après calcul.py, partie D)"""
import bisect, glob
from calcul import *
import polars as pl


def comptes(E, dates, tick, D, T):
    soc = json.load(open(os.path.join(D, "societes.json"))); it = {t: i for i, t in enumerate(tick)}
    lig = {int(c): it[v[0]] for c, v in soc.items() if v[0] in it}
    p = pl.read_parquet(E + "/depots.parquet").with_columns(pl.col("cik").cast(pl.Int32)).filter(pl.col("cik").is_in(list(lig)))
    sic = {c: s for c, s in p.sort("filed").group_by("cik", maintain_order=True).agg(pl.col("sic").drop_nulls().last()).iter_rows()}
    S = np.array([""] * len(tick), dtype=object)
    for c, s in sic.items():
        S[lig[c]] = (s or "")[:2] if s and len(s) == 4 else ""
    jl = [int(d.replace("-", "")) for d in dates]
    depot = np.zeros((len(tick), T), bool)
    for c, f in p.filter(pl.col("form").str.starts_with("10-")).select("cik", "filed").iter_rows():
        k = bisect.bisect_left(jl, int(f))
        if k < T:
            depot[lig[c], k] = True
    V = []
    for f in sorted(glob.glob(E + "/valeurs_*.parquet")):
        x = pl.read_parquet(f).with_columns(pl.col("tag").cast(pl.String))
        V.append(x.filter((pl.col("form") == "10-Q") & (pl.col("qtrs") == 1) & pl.col("tag").is_in(["EarningsPerShareDiluted", "EarningsPerShareBasic", "EarningsPerShareBasicAndDiluted"])
                          & pl.col("cik").is_in(list(lig))).select("cik", "filed", "period", "tag", "ddate", "value"))
    V = pl.concat(V).with_columns((pl.col("tag") != "EarningsPerShareDiluted").alias("o")).sort("o")
    par = {}
    for c, f, per, tag, dd, v, o in V.iter_rows():
        e = par.setdefault((c, f), {}); 
        e.setdefault("per", per)
        if abs(dd - per) <= 7 and "a" not in e: e["a"] = v
        elif 9980 <= per - dd <= 10020 and "b" not in e: e["b"] = v
    sue = np.full((len(tick), T), np.nan, F); hist = {}
    for (c, f) in sorted(par, key=lambda k: k[1]):
        e = par[(c, f)]
        if "a" not in e or "b" not in e: continue
        x = e["a"] - e["b"]; h = hist.setdefault(c, []); k = bisect.bisect_left(jl, f)
        if len(h) >= 4 and k < T:
            sd = np.std(h[-8:]); 
            if sd > 0: sue[lig[c], k:k + 3] = x / max(sd, .01)
        h.append(x)
    return S, depot, sue


def main():
    D, E, mode = sys.argv[1:4]; ouvrir = sys.argv[4].split(",") if len(sys.argv) > 4 else []
    fin = "2019-12-31" if mode == "etude" else "2099"
    dates, tick, rc, ro, dv, i0 = charger(D, fin); A = preparer(dates, rc, ro, dv, i0); T = len(dates)
    a, b = ("2012-01-01", "2019-12-31") if mode == "etude" else ("2020-01-01", "2099")
    jours = [k for k, d in enumerate(dates) if a <= d <= b]
    f, U = A["f"], A["U"]; r5 = f["r5"]
    SIC, depot, sue = comptes(E, dates, tick, D, T)
    print("surprises", int(np.isfinite(sue[U]).sum()), "secteurs", (SIC != "").sum(), "dépôts", depot.sum(), flush=True)
    RD = rang(np.load(os.path.join(CACHE, f"danger-{mode}.npy")), U)
    S = {"V1": sue, "V2": np.where((r5 - r5[0] > 0) & (RD < .8), sue, np.nan)}
    vo = np.full(U.shape, np.nan)
    for s in set(SIC) - {""}:
        i = np.where(SIC == s)[0]; x = np.where(U[i] & np.isfinite(r5[i]), r5[i], np.nan); n = np.isfinite(x).sum(0); t = np.nansum(x, 0)
        v = (t - np.nan_to_num(x)) / np.maximum(n - 1, 1); vo[i] = np.where(np.isfinite(x) & (n >= 6), v, np.nan)
    rec = glisse(cs(depot.astype(F)), 10) > 0
    S["V3"] = np.where(~rec, -(r5 - vo), np.nan)
    S["V4"] = np.where(np.abs(r5) < .5 * f["v60"] * np.sqrt(5), vo, np.nan)
    S["V5"] = None
    out = {}
    for e in S:
        if mode != "etude" and e not in ouvrir: continue
        if e == "V5":
            scores(A, ro); rk = np.where(U, -f["dv20"], np.inf).argsort(0).argsort(0)
            U0 = A["U"]; A["U"] = U0 & (rk < 300); S[e] = modele_gains(A, RD); A["U"] = U0 & (rk < 100)
        x = mesurer(A, S[e], 10, e == "V5", jours); out[e] = resume(*x, 10, dates)
        print(e, json.dumps(out[e], ensure_ascii=False), flush=True)
    open(os.path.join(ICI, f"resultat-{mode}V.json"), "w").write(json.dumps(out, ensure_ascii=False, indent=1))


main()
